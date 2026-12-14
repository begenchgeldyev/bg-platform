import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { SQL } from 'bun';
import { drizzle } from 'drizzle-orm/bun-sql';
import { migrate } from 'drizzle-orm/bun-sql/migrator';
import { MetricsRepository, PortfolioRepository, ProjectsRepository, type VisitInput, VisitsRepository } from '../index';

const databaseUrl = process.env.VISITS_TEST_DATABASE_URL;
const now = new Date('2026-03-31T12:00:00.000Z');

function disposableDatabaseUrl(value: string) {
  const url = new URL(value);
  if (
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    url.hostname !== '127.0.0.1' ||
    !url.port ||
    ['5432', '5433'].includes(url.port) ||
    !/^\/visits_test(?:_[a-z0-9]+)*$/.test(url.pathname) ||
    url.username !== url.pathname.slice(1) ||
    url.search ||
    url.hash
  ) {
    throw new Error('Visit SQL tests require a dedicated loopback visits_test database and matching role on a nonstandard port');
  }
  return value;
}

describe.skipIf(!databaseUrl)('VisitsRepository (disposable PostgreSQL)', () => {
  let client: SQL;
  let repository: VisitsRepository;
  let metrics: MetricsRepository;
  let projects: ProjectsRepository;
  const exampleVisit: VisitInput = {
    ip: '192.0.2.1',
    path: '/',
    referrer: null,
    userAgent: 'Example Browser',
    language: 'en',
    browser: 'Example',
    device: 'desktop',
  };

  beforeAll(async () => {
    client = new SQL(disposableDatabaseUrl(databaseUrl ?? ''));
    const [{ name, role }] = await client`SELECT current_database() AS name, current_user AS role`;
    if (name !== new URL(databaseUrl ?? '').pathname.slice(1) || role !== name) {
      throw new Error('Refusing to migrate or truncate outside the designated visits_test database');
    }
    const db = drizzle(client);
    await migrate(db, { migrationsFolder: `${import.meta.dir}/../drizzle/migrations` });
    repository = new VisitsRepository(db);
    metrics = new MetricsRepository(db);
    projects = new ProjectsRepository(db);
  });

  afterAll(async () => {
    await client?.close();
  });

  beforeEach(async () => {
    await client`TRUNCATE visit_daily_totals, visits, daily_metrics RESTART IDENTITY`;
  });

  async function visit(at: string, input: Partial<VisitInput> = {}) {
    const id = await repository.record({ ...exampleVisit, ...input });
    await client`UPDATE visits SET visited_at = ${at}::timestamptz WHERE id = ${id}`;
    return id;
  }

  async function rawIds() {
    const rows = await client`SELECT id FROM visits ORDER BY id`;
    return rows.map(({ id }: { id: number }) => id);
  }

  async function dailyCounts() {
    return client`SELECT date::text, views, visitors FROM visit_daily_totals ORDER BY date`;
  }

  async function withLockProbe(run: (probe: VisitsRepository, metricsProbe: MetricsRepository) => Promise<void>) {
    const probeClient = new SQL({ url: disposableDatabaseUrl(databaseUrl ?? ''), max: 1 });
    try {
      await probeClient`SET statement_timeout = '4s'`;
      const db = drizzle(probeClient);
      await run(new VisitsRepository(db), new MetricsRepository(db));
      const settings: { statement_timeout: string }[] = await probeClient`SHOW statement_timeout`;
      expect(settings).toEqual([{ statement_timeout: '4s' }]);
    } finally {
      await probeClient.close();
    }
  }

  test('cancels a blocked record without inserting it and can write after the lock is released', async () => {
    await withLockProbe(async (probe) => {
      await client.begin(async (locker) => {
        await locker`LOCK TABLE visits IN SHARE MODE`;
        await expect(probe.record(exampleVisit)).rejects.toMatchObject({ cause: { errno: '55P03' } });
        expect(await rawIds()).toEqual([]);
      });

      const id = await probe.record(exampleVisit);
      expect(await rawIds()).toEqual([id]);
    });
  });

  test('cancels a blocked canonical write and increments exactly once after retry', async () => {
    await withLockProbe(async (_probe, metricsProbe) => {
      await client.begin(async (locker) => {
        await locker`LOCK TABLE daily_metrics IN SHARE MODE`;
        await expect(metricsProbe.record('/resume.pdf')).rejects.toMatchObject({ cause: { errno: '55P03' } });
        expect(await metrics.list('2000-01-01', '2100-01-01')).toEqual([]);
      });

      await metricsProbe.record('/resume.pdf');
      expect(await metricsProbe.list('2000-01-01', '2100-01-01')).toEqual([
        { day: expect.any(String), path: '/resume.pdf', hits: 1, projectName: null },
      ]);
    });
  });

  test('adds concurrent anonymous increments to the observed UTC day only', async () => {
    const path = '/resume.pdf';
    await metrics.record(path, 500, '2026-12-31');
    await Promise.all([
      metrics.record(path, 125, '2026-12-31'),
      metrics.record(path, 75, '2026-12-31'),
      metrics.record(path, 8, '2027-01-01'),
    ]);
    expect(await metrics.list('2026-12-31', '2026-12-31')).toEqual([{ day: '2026-12-31', path, hits: 700, projectName: null }]);
    expect(await metrics.list('2027-01-01', '2027-01-01')).toEqual([{ day: '2027-01-01', path, hits: 8, projectName: null }]);
  });

  test('cancels a blocked canonical list and can read after the lock is released', async () => {
    const day = '2026-03-31';
    await client`INSERT INTO daily_metrics (day, path, hits) VALUES (${day}, '/', 4)`;

    await withLockProbe(async (_probe, metricsProbe) => {
      await client.begin(async (locker) => {
        await locker`LOCK TABLE daily_metrics IN ACCESS EXCLUSIVE MODE`;
        await expect(Promise.resolve(metricsProbe.list(day, day))).rejects.toMatchObject({ cause: { errno: '55P03' } });
      });

      expect(await metricsProbe.list(day, day)).toEqual([{ day, path: '/', hits: 4, projectName: null }]);
    });
  });

  test.each(['hidden', 'deleted'] as const)('counts a completed public Project response after the Project is %s', async (change) => {
    const project = await projects.create({
      name: 'Public Project fixture',
      description: null,
      content: null,
      image: null,
      githubUrl: null,
      liveUrl: null,
      isHidden: false,
      tags: [],
    });
    try {
      expect(await projects.findById(project.id)).toMatchObject({ isHidden: false });
      const queuedPath = `/projects/${project.id}`;

      if (change === 'hidden') {
        expect(await projects.updateById(project.id, { isHidden: true })).toMatchObject({ isHidden: true });
      } else {
        expect(await projects.deleteById(project.id)).toBe(true);
      }

      await metrics.record(queuedPath);
      expect(await metrics.list('2000-01-01', '2100-01-01')).toEqual([
        { day: expect.any(String), path: queuedPath, hits: 1, projectName: change === 'hidden' ? project.name : null },
      ]);
    } finally {
      await projects.deleteById(project.id);
    }
  });

  test('includes the public privacy page in anonymous traffic', async () => {
    await metrics.record('/privacy', 1, '2026-03-31');
    expect(await metrics.list('2026-03-31', '2026-03-31')).toEqual([{ day: '2026-03-31', path: '/privacy', hits: 1, projectName: null }]);
  });

  test('does not store unknown routes or noncanonical Project keys', async () => {
    for (const path of ['/admin', '/resume?x=1', '/projects/0', '/projects/01', '/projects/2147483648', '/projects/1/']) {
      await metrics.record(path);
    }
    expect(await metrics.list('2000-01-01', '2100-01-01')).toEqual([]);
  });

  test('records an address and server ingestion time, then enriches the same record', async () => {
    const input: VisitInput = {
      ...exampleVisit,
      ip: '2001:db8::1',
      referrer: 'https://example.test/from',
      language: 'ru',
    };
    const [before] = await client`SELECT clock_timestamp()::text AS time`;
    const id = await repository.record(input);
    const [after] = await client`SELECT clock_timestamp()::text AS time`;
    const readAt = new Date(new Date(after.time).getTime() + 1);

    expect((await repository.listJournal({ ip: '2001:db8::1' }, readAt)).rows[0]).toMatchObject({
      ...input,
      id,
      country: null,
      city: null,
    });

    await repository.setGeography(id, { country: 'Example Country', city: 'Example City' });
    const { rows } = await repository.listJournal({ ip: '2001:db8::1' }, readAt);
    expect(rows[0]).toMatchObject({ id, country: 'Example Country', city: 'Example City' });
    expect(rows[0]?.visitedAt).toBeInstanceOf(Date);
    expect(rows[0]?.visitedAt.getTime()).toBeGreaterThanOrEqual(new Date(before.time).getTime());
    expect(rows[0]?.visitedAt.getTime()).toBeLessThanOrEqual(new Date(after.time).getTime());
  });

  test('deduplicates IP and User-Agent across card windows but only within dates in the chart', async () => {
    await visit('2026-03-30T23:59:59.999Z');
    await visit('2026-03-31T00:00:00.000Z');
    await visit('2026-03-31T00:00:00.001Z');
    await visit('2026-03-31T00:01:00.000Z', { userAgent: 'Another Browser' });
    await visit('2026-03-31T00:02:00.000Z', { ip: null });

    expect(await repository.getOverview(now)).toMatchObject({
      today: { views: 4, visitors: 2 },
      last7Days: { views: 5, visitors: 2 },
      last30Days: { views: 5, visitors: 2 },
      daily: [
        { date: '2026-03-30', views: 1, visitors: 1 },
        { date: '2026-03-31', views: 4, visitors: 2 },
      ],
    });
  });

  test('uses UTC calendar windows, an inclusive rolling five minutes and an as-of ceiling', async () => {
    await visit('2026-03-24T23:59:59.999Z');
    await visit('2026-03-25T00:00:00.000Z');
    await visit('2026-03-31T11:54:59.999Z', { ip: '192.0.2.2' });
    await visit('2026-03-31T11:55:00.000Z');
    await visit('2026-03-31T11:59:59.000Z', { ip: '192.0.2.4' });
    await visit('2026-03-31T12:00:00.000Z', { ip: '192.0.2.4' });
    await visit('2026-03-31T12:00:00.000Z', { ip: null });
    await visit('2026-03-31T12:00:00.001Z', { ip: '192.0.2.3' });

    expect(await repository.getOverview(now)).toMatchObject({
      today: { views: 5, visitors: 3 },
      last7Days: { views: 6, visitors: 3 },
      last30Days: { views: 7, visitors: 3 },
      onlineNow: 2,
      daily: expect.arrayContaining([{ date: '2026-03-26', views: 0, visitors: 0 }]),
    });
  });

  test('excludes expired rows before maintenance and limits the board to 30 calendar dates', async () => {
    await visit('2026-03-01T11:59:59.999Z', { path: '/expired' });
    const cutoff = await visit('2026-03-01T12:00:00.000Z', { path: '/at-cutoff' });
    const inBoard = await visit('2026-03-02T00:00:00.000Z', { path: '/in-board' });
    const future = await visit('2026-03-31T12:00:00.001Z', { path: '/future' });

    const journal = await repository.listJournal({}, now);
    expect(journal.rows).toMatchObject([{ id: inBoard, views: 2 }]);
    const history = await repository.listHistory(inBoard, {}, now);
    expect(history.rows.map(({ id }) => id)).toEqual([inBoard, cutoff]);
    const later = new Date(now.getTime() + 1);
    expect((await repository.listJournal({}, later)).rows).toMatchObject([{ id: future, views: 2 }]);
    expect((await repository.listHistory(cutoff, {}, later)).total).toBe(0);
    expect((await repository.listHistory(inBoard, {}, later)).rows.map(({ id }) => id)).toEqual([inBoard]);
    const overview = await repository.getOverview(now);
    expect(overview.last30Days).toEqual({ views: 1, visitors: 1 });
    expect(overview.paths).toEqual([{ label: '/in-board', views: 1 }]);
    expect(overview.daily).toHaveLength(30);
    expect(overview.daily[0]).toEqual({ date: '2026-03-02', views: 1, visitors: 1 });
    expect(overview.daily.at(-1)).toEqual({ date: '2026-03-31', views: 0, visitors: 0 });
  });

  test('does not chart unmeasured zeroes, but retained daily totals establish prior collection', async () => {
    await visit('2026-03-01T11:59:59.999Z');
    expect((await repository.getOverview(now)).daily).toEqual([]);

    await repository.rollupAndPrune(now);

    const { daily } = await repository.getOverview(now);
    expect(daily).toHaveLength(30);
    expect(daily[0]).toEqual({ date: '2026-03-02', views: 0, visitors: 0 });
    expect(daily.every(({ views, visitors }) => views === 0 && visitors === 0)).toBe(true);
  });

  test('groups sources by origin and replaces IP-literal origins in both live and daily totals', async () => {
    const referrals: Partial<VisitInput>[] = [
      { referrer: 'https://name:password@EXAMPLE.test:443/campaign?id=secret#fragment' },
      { referrer: 'https://example.test/other', language: 'ru', device: 'mobile', path: '/resume' },
      { referrer: 'http://192.0.2.9:8080/a' },
      { referrer: 'https://[2001:db8::2]/b' },
      { referrer: 'https://example.test:8443/c' },
      { referrer: null },
    ];
    for (const referral of referrals) await visit('2026-03-15T00:00:00.000Z', referral);

    const { sources, paths, languages, devices } = await repository.getOverview(now);
    expect(sources).toEqual([
      { label: 'IP address', views: 2 },
      { label: 'https://example.test', views: 2 },
      { label: 'Direct', views: 1 },
      { label: 'https://example.test:8443', views: 1 },
    ]);
    expect(paths).toEqual([
      { label: '/', views: 5 },
      { label: '/resume', views: 1 },
    ]);
    expect(languages).toEqual([
      { label: 'en', views: 5 },
      { label: 'ru', views: 1 },
    ]);
    expect(devices).toEqual([
      { label: 'desktop', views: 5 },
      { label: 'mobile', views: 1 },
    ]);

    await repository.rollupAndPrune(new Date('2026-04-15T00:00:00Z'));
    const breakdowns = { sources, paths, languages, devices };
    const totals: { breakdowns: typeof breakdowns }[] = await client`SELECT breakdowns FROM visit_daily_totals`;
    expect(totals).toEqual([{ breakdowns }]);
  });

  test('ranks countries and browsers from current-window visits only', async () => {
    for (const [at, country, browser] of [
      ['2026-03-01T11:59:59.999Z', 'Expired', 'Expired'],
      ['2026-03-01T12:00:00.000Z', 'Outside board', 'Outside board'],
      ['2026-03-02T00:00:00.000Z', 'Zebra', 'Chrome'],
      ['2026-03-15T00:00:00.000Z', 'Brazil', 'Safari'],
      ['2026-03-15T00:00:00.001Z', ' Brazil ', 'Safari'],
      ['2026-03-31T12:00:00.000Z', 'Austria', 'Firefox'],
      ['2026-03-31T12:00:00.001Z', 'Future', 'Future'],
    ]) {
      const id = await visit(at, { browser });
      await repository.setGeography(id, { country, city: null });
    }

    const { countries, browsers } = await repository.getOverview(now);
    expect(countries).toEqual([
      { label: 'Brazil', views: 2 },
      { label: 'Austria', views: 1 },
      { label: 'Zebra', views: 1 },
    ]);
    expect(browsers).toEqual([
      { label: 'Safari', views: 2 },
      { label: 'Chrome', views: 1 },
      { label: 'Firefox', views: 1 },
    ]);
  });

  test('returns empty audience breakdowns without visits or known country and browser labels', async () => {
    expect(await repository.getOverview(now)).toMatchObject({ countries: [], browsers: [] });
    for (const country of [null, '', '  ', ' Unknown ', 'UNKNOWN']) {
      const id = await visit(now.toISOString(), { browser: '' });
      await repository.setGeography(id, { country, city: null });
    }

    expect(await repository.getOverview(now)).toMatchObject({
      last30Days: { views: 5, visitors: 1 },
      countries: [],
      browsers: [],
    });
  });

  test('filters exact address and path over inclusive journal dates before paginating and breaks ties by id', async () => {
    const first = await visit('2026-03-11T00:00:00.000Z', { path: '/project' });
    const ties: number[] = [];
    for (let index = 0; index < 25; index++) {
      ties.push(await visit('2026-03-12T23:59:59.999Z', { path: '/project', userAgent: `Agent ${index}` }));
    }
    await visit('2026-03-10T23:59:59.999Z', { path: '/project' });
    await visit('2026-03-13T00:00:00.000Z', { path: '/project' });
    await visit('2026-03-12T00:00:00.000Z', { path: '/project-other' });
    await visit('2026-03-12T00:00:00.000Z', { path: '/project', ip: '192.0.2.10' });

    const filter = { from: '2026-03-11', to: '2026-03-12', ip: '192.0.2.1', path: '/project' };
    const page1 = await repository.listJournal(filter, now);
    expect(page1).toMatchObject({ page: 1, total: 26 });
    expect(page1.rows.map(({ id }) => id)).toEqual(ties.toReversed());

    const last = await repository.listJournal({ ...filter, page: 99 }, now);
    expect(last).toMatchObject({ page: 2, total: 26 });
    expect(last.rows.map(({ id }) => id)).toEqual([first]);
    expect(await repository.listJournal({ ...filter, path: '/missing', page: 2 }, now)).toEqual({
      rows: [],
      total: 0,
      page: 1,
    });
  });

  test('filters across UTC dates and paths before grouping, selecting the newest visit and reading history', async () => {
    const ids = [];
    for (const [index, path] of ['/', '/resume', '/resume', '/', '/projects'].entries()) {
      ids.push(await visit(index < 2 ? '2026-03-30T23:59:59Z' : '2026-03-31T00:00:00Z', { path }));
    }
    const journal = await repository.listJournal({}, now);
    expect(journal).toMatchObject({ total: 1, rows: [{ id: ids[4], views: 5, path: '/projects' }] });
    expect((await repository.listJournal({ from: '2026-03-31' }, now)).rows[0].views).toBe(3);
    const filter = { path: '/resume' };
    expect((await repository.listJournal(filter, now)).rows).toMatchObject([{ id: ids[2], views: 2 }]);
    expect((await repository.listHistory(ids[2], filter, now)).rows.map((r) => r.id)).toEqual([ids[2], ids[1]]);
    expect((await repository.listHistory(ids[4], filter, now)).total).toBe(0);
    expect((await repository.listHistory(ids[4], { ip: '192.0.2.2' }, now)).total).toBe(0);
  });

  test('separates missing addresses, distinct addresses and different agents even at the same time', async () => {
    const at = now.toISOString();
    const first = await visit(at);
    const second = await visit(at, { userAgent: 'Another' });
    const third = await visit(at, { ip: '192.0.2.2' });
    const a = await visit(at, { ip: null });
    const b = await visit(at, { ip: null });
    const journal = await repository.listJournal({}, now);
    expect(journal.total).toBe(5);
    expect(journal.rows.map((r) => r.id)).toEqual([b, a, third, second, first]);
    for (const { id } of journal.rows) {
      expect((await repository.listHistory(id, {}, now)).rows.map((r) => r.id)).toEqual([id]);
    }
    expect((await repository.getOverview(now)).today.visitors).toBe(3);
  });

  test('pages 26 groups independently of a 40-view history', async () => {
    for (let i = 0; i < 25; i++) await visit(now.toISOString(), { userAgent: `Agent ${i}` });
    const ids = [];
    for (let i = 0; i < 40; i++) ids.push(await visit(now.toISOString()));
    const journal = await repository.listJournal({}, now);
    expect(journal.total).toBe(26);
    expect(journal.rows).toHaveLength(25);
    expect(journal.rows[0]).toMatchObject({ id: ids[39], views: 40 });
    expect((await repository.listJournal({ page: 2 }, now)).rows).toHaveLength(1);
    const first = await repository.listHistory(ids[39], {}, now);
    const last = await repository.listHistory(ids[39], { page: 3 }, now);
    expect(first).toMatchObject({ page: 1, total: 40 });
    expect(last).toMatchObject({ page: 2, total: 40 });
    expect([...first.rows, ...last.rows].map((r) => r.id)).toEqual(ids.toReversed());
  });

  test('finalizes the complete first expiry date once across simultaneous and later maintenance', async () => {
    await visit('2026-02-28T23:59:59.999Z');
    await visit('2026-03-01T11:59:59.999Z');
    const boundary = await visit('2026-03-01T12:00:00.000Z');
    const suffix = await visit('2026-03-01T23:59:59.999Z', { ip: null });
    const nextDay = await visit('2026-03-02T00:00:00.000Z');

    await Promise.all([repository.rollupAndPrune(now), repository.rollupAndPrune(now)]);
    const finalized = [
      { date: '2026-02-28', views: 1, visitors: 1 },
      { date: '2026-03-01', views: 3, visitors: 1 },
    ];
    expect(await dailyCounts()).toEqual(finalized);
    expect(await rawIds()).toEqual([boundary, suffix, nextDay]);

    await repository.rollupAndPrune(now);
    await repository.rollupAndPrune(new Date('2026-04-01T00:00:00.000Z'));
    expect(await dailyCounts()).toEqual(finalized);
    expect(await rawIds()).toEqual([nextDay]);
  });

  test('drains a dated backlog oldest first across capped maintenance runs', async () => {
    const dates = Array.from({ length: 17 }, (_, index) => `2026-02-${String(index + 1).padStart(2, '0')}`);
    const newestFirstIds: number[] = [];
    for (const date of dates.toReversed()) {
      newestFirstIds.push(await visit(`${date}T00:00:00.000Z`));
    }

    await repository.rollupAndPrune(now);
    expect(await dailyCounts()).toEqual(dates.slice(0, 7).map((date) => ({ date, views: 1, visitors: 1 })));
    expect(await rawIds()).toEqual(newestFirstIds.slice(0, 10));

    await repository.rollupAndPrune(now);
    expect(await dailyCounts()).toEqual(dates.slice(0, 14).map((date) => ({ date, views: 1, visitors: 1 })));
    expect(await rawIds()).toEqual(newestFirstIds.slice(0, 3));

    await repository.rollupAndPrune(now);
    expect(await dailyCounts()).toEqual(dates.map((date) => ({ date, views: 1, visitors: 1 })));
    expect(await rawIds()).toEqual([]);
  });

  test('keeps the first batch committed when the next date locks, then resumes without double counting', async () => {
    await visit('2026-02-28T23:59:59.999Z');
    const locked = await visit('2026-03-01T03:00:00.000Z');
    const retained = await visit('2026-03-01T15:00:00.000Z', { ip: null });
    const firstBatch = { date: '2026-02-28', views: 1, visitors: 1 };
    await client`INSERT INTO daily_metrics (day, path, hits) VALUES ('2025-03-30', '/resume.pdf', 12)`;

    await withLockProbe(async (probe) => {
      await client.begin(async (locker) => {
        await locker`SELECT id FROM visits WHERE id = ${locked} FOR UPDATE`;
        await expect(probe.rollupAndPrune(now)).rejects.toMatchObject({ cause: { errno: '55P03' } });
        expect(await rawIds()).toEqual([locked, retained]);
        expect(await dailyCounts()).toEqual([firstBatch]);
        expect(await metrics.list('2025-03-30', '2025-03-30')).toEqual([]);
      });

      await probe.rollupAndPrune(now);
      expect(await rawIds()).toEqual([retained]);
      expect(await dailyCounts()).toEqual([firstBatch, { date: '2026-03-01', views: 2, visitors: 1 }]);
    });
  });

  test('leaves neither deletions nor daily totals after interruption following aggregation', async () => {
    const expired = await visit('2026-03-01T03:00:00.000Z');
    const retained = await visit('2026-03-01T15:00:00.000Z');
    await client`
      CREATE FUNCTION visits_test_interrupt_pruning() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NOT EXISTS (SELECT FROM visit_daily_totals WHERE date = '2026-03-01' AND views = 2) THEN
          RAISE EXCEPTION 'expected complete daily rollup before deletion';
        END IF;
        RAISE EXCEPTION 'test interruption after daily rollup';
      END;
      $$
    `;
    try {
      await client`
        CREATE TRIGGER visits_test_interrupt_pruning BEFORE DELETE ON visits
        FOR EACH STATEMENT EXECUTE FUNCTION visits_test_interrupt_pruning()
      `;
      await expect(repository.rollupAndPrune(now)).rejects.toMatchObject({
        cause: { message: 'test interruption after daily rollup' },
      });
      expect(await dailyCounts()).toEqual([]);
      expect(await rawIds()).toEqual([expired, retained]);
    } finally {
      await client`DROP TRIGGER IF EXISTS visits_test_interrupt_pruning ON visits`;
      await client`DROP FUNCTION visits_test_interrupt_pruning()`;
    }

    await repository.rollupAndPrune(now);
    expect(await dailyCounts()).toEqual([{ date: '2026-03-01', views: 2, visitors: 1 }]);
    expect(await rawIds()).toEqual([retained]);
  });

  test('cancels maintenance waiting to prune daily totals, rolls back, and succeeds on retry', async () => {
    await visit('2025-03-30T00:00:00.000Z');
    await repository.rollupAndPrune(new Date('2025-05-01T00:00:00.000Z'));
    const expired = await visit('2026-03-01T03:00:00.000Z');
    const retained = await visit('2026-03-01T15:00:00.000Z');

    await withLockProbe(async (probe) => {
      await client.begin(async (locker) => {
        await locker`SELECT date FROM visit_daily_totals WHERE date = '2025-03-30' FOR UPDATE`;
        await expect(probe.rollupAndPrune(now)).rejects.toMatchObject({ cause: { errno: '55P03' } });
        expect(await rawIds()).toEqual([expired, retained]);
        expect(await dailyCounts()).toEqual([{ date: '2025-03-30', views: 1, visitors: 1 }]);
      });

      await probe.rollupAndPrune(now);
      expect(await rawIds()).toEqual([retained]);
      expect(await dailyCounts()).toEqual([{ date: '2026-03-01', views: 2, visitors: 1 }]);
    });
  });

  test('expires daily totals after 12 UTC calendar months with leap-day clamping', async () => {
    await visit('2023-02-27T23:00:00Z');
    await visit('2023-02-28T00:00:00Z');
    await repository.rollupAndPrune(new Date('2023-04-01T00:00:00.000Z'));
    expect(await dailyCounts()).toHaveLength(2);

    await repository.rollupAndPrune(new Date('2024-02-29T00:00:00.000Z'));
    expect(await dailyCounts()).toEqual([{ date: '2023-02-28', views: 1, visitors: 1 }]);

    await repository.rollupAndPrune(new Date('2024-03-01T00:00:00.000Z'));
    expect(await dailyCounts()).toEqual([]);
  });

  test('expires canonical page and PDF history strictly before the UTC cutoff without raw visits', async () => {
    await client`
      INSERT INTO daily_metrics (day, path, hits) VALUES
        ('2023-02-27', '/', 7),
        ('2023-02-27', '/resume.pdf', 13),
        ('2023-02-28', '/', 21),
        ('2023-02-28', '/resume.pdf', 34),
        ('2023-07-14', '/projects/123456', 3),
        ('2024-02-29', '/resume', 55)
    `;

    await repository.rollupAndPrune(new Date('2024-02-29T00:00:00.000Z'));

    const remaining = [
      { day: '2023-02-28', path: '/', hits: 21, projectName: null },
      { day: '2023-02-28', path: '/resume.pdf', hits: 34, projectName: null },
      { day: '2023-07-14', path: '/projects/123456', hits: 3, projectName: null },
      { day: '2024-02-29', path: '/resume', hits: 55, projectName: null },
    ];
    const history = () => metrics.list('2023-01-01', '2024-02-29');
    expect(await history()).toHaveLength(4);
    expect(await history()).toEqual(expect.arrayContaining(remaining));
    expect(await rawIds()).toEqual([]);
    expect(await dailyCounts()).toEqual([]);
    await repository.rollupAndPrune(new Date('2024-02-29T00:00:00.000Z'));
    expect(await history()).toHaveLength(4);
    expect(await history()).toEqual(expect.arrayContaining(remaining));
  });

  test('cancels a blocked canonical prune without partial deletion or undoing an unrelated visit rollup', async () => {
    await client`
      INSERT INTO daily_metrics (day, path, hits) VALUES
        ('2025-03-29', '/', 7), ('2025-03-30', '/resume.pdf', 13), ('2025-03-31', '/', 21)
    `;
    await visit('2026-03-01T03:00:00.000Z');

    await withLockProbe(async (probe) => {
      await client.begin(async (locker) => {
        await locker`SELECT day FROM daily_metrics WHERE day = '2025-03-30' FOR UPDATE`;
        await expect(probe.rollupAndPrune(now)).rejects.toMatchObject({ cause: { errno: '55P03' } });
        expect(await metrics.list('2025-03-01', '2025-03-31')).toHaveLength(3);
        expect(await rawIds()).toEqual([]);
        expect(await dailyCounts()).toEqual([{ date: '2026-03-01', views: 1, visitors: 1 }]);
      });

      await probe.rollupAndPrune(now);
      expect(await metrics.list('2025-03-01', '2025-03-31')).toEqual([{ day: '2025-03-31', path: '/', hits: 21, projectName: null }]);
    });
  });

  test('bounds each canonical prune and drains the remaining rows on the next run', async () => {
    await client`
      INSERT INTO daily_metrics (day, path, hits)
      SELECT DATE '2025-03-30', '/projects/' || id, 1 FROM generate_series(1, 1000) AS id
      UNION ALL SELECT DATE '2025-03-29', '/resume.pdf', 21
      UNION ALL SELECT DATE '2025-03-31', '/', 34
    `;

    await repository.rollupAndPrune(now);
    expect(await metrics.list('2025-03-01', '2025-03-29')).toEqual([]);
    expect(await metrics.list('2025-03-30', '2025-03-30')).toHaveLength(1);

    await repository.rollupAndPrune(now);
    expect(await metrics.list('2025-03-01', '2025-03-31')).toEqual([{ day: '2025-03-31', path: '/', hits: 34, projectName: null }]);
  });
});

describe.skipIf(!databaseUrl)('Portfolio measurements', () => {
  test('Tomsk reports retain distinct profiles across closed days and purge text independently', async () => {
    const client = new SQL(disposableDatabaseUrl(databaseUrl ?? ''));
    try {
      const [{ name, role }] = await client`SELECT current_database() AS name,current_user AS role`;
      if (name !== new URL(databaseUrl ?? '').pathname.slice(1) || name !== role) throw Error('test DB only');
      const db = drizzle(client);
      await migrate(db, { migrationsFolder: `${import.meta.dir}/../drizzle/migrations` });
      await client`truncate portfolio_segments,portfolio_counters,portfolio_events,portfolio_days`;
      const start = Date.parse('2026-10-04T17:00:00Z');
      let t = start;
      const store = new PortfolioRepository(db, () => t);
      await store.activate(true);
      const profile = 'fake';
      const view = { profile, path: '/projects/1', kind: 'view' as const, id: 'one', at: t, source: 'github' };
      expect(await store.append(view)).toBe(true);
      expect(await store.append(view)).toBe(false);
      await store.record(view.path, 2, t);
      await store.append({ ...view, id: 'ask', kind: 'turn', question: 'private-marker', answer: 'yes' });
      await store.append({ ...view, id: 'request', kind: 'pdf', at: t + 100 });
      t += 86400000;
      await store.append({ ...view, id: 'two', at: t });
      const sample = { ...view, profile: 'overlap', kind: 'time' as const, id: 'boundary', ms: 30000, at: t + 20000 };
      t += 14 * 60000;
      expect(await store.append(sample)).toBe(true);
      t += 2 * 60000;
      expect(await store.append(sample)).toBe(false);
      const firstDay = { from: '2026-10-05', to: '2026-10-05' };
      const secondDay = { from: '2026-10-06', to: '2026-10-06' };
      const timeline = { report: 'timeline' as const, profile: sample.profile };
      expect(await store.read({ ...timeline, ...firstDay })).toMatchObject({ rows: [{ at: start + 86400000, ms: 10000 }] });
      expect(await store.read({ ...timeline, ...secondDay })).toMatchObject({ rows: [{ at: sample.at, ms: 20000 }] });
      const profiles = await store.read({ ...firstDay, report: 'profiles' });
      if (!('rows' in profiles)) throw Error('Missing profiles');
      const row = profiles.rows[0];
      if (!row || !('last' in row)) throw Error('Missing profile bounds');
      expect(row.profile).toBe(sample.profile);
      expect(new Date(row.first).getTime()).toBe(start + 86400000 - 10000);
      expect(new Date(row.last).getTime()).toBe(start + 86400000 - 1);
      expect(await store.read({ ...firstDay, report: 'summary' })).toMatchObject({
        coverage: { partial: false },
        observed: { activeMs: 10000 },
      });
      t += 86400000 + 40000;
      await store.rollupAndPrune(new Date(t));
      const query = { report: 'summary' as const, from: '2026-10-05', to: '2026-10-06' };
      const report = await store.read(query);
      expect(report).toMatchObject({ visitors: 2, views: 2, observed: { questions: 1, downloads: [{ label: 'github', count: 1 }] } });
      expect(JSON.stringify(report)).not.toContain('private-marker');
      const history = () => store.read({ ...query, report: 'timeline', profile });
      expect(JSON.stringify(await history())).toContain('private-marker');
      expect(await store.read({ ...query, report: 'turns' })).toMatchObject({
        rows: [{ kind: 'turn', question: 'private-marker', profile }],
      });
      t = start + 30 * 86400000 + 1000;
      expect(JSON.stringify(await history())).not.toContain('private-marker');
      await store.rollupAndPrune(new Date(t));
      expect(await store.read(query)).toMatchObject({
        visitors: null,
        daily: [{ totals: { visitors: 2, questions: 1 } }, { totals: { visitors: 2 } }],
      });
      expect(await client`select * from portfolio_events where data->>'question' is not null`).toHaveLength(0);
      expect(await store.read({ ...query, to: query.from })).toMatchObject({ visitors: 2 });
      t = Date.parse('2026-11-12T10:00:00Z');
      await store.activate(false, 'UTC');
      await store.record('/', 1, t);
      t += 7200000;
      await store.activate(true);
      await store.record('/', 2, t);
      t += 10800000;
      await store.activate(false, 'UTC');
      await store.record('/', 4, t);
      await store.record('/', 8, t - 1);
      const rollback = { ...query, from: '2026-11-12', to: '2026-11-12' };
      expect(await store.read(rollback)).toMatchObject({ visitors: null, views: 10, utc: [{ views: 1 }, { views: 4 }] });
      t = Date.parse('2026-11-12T17:14:00Z');
      const midnight = t - 14 * 60000;
      await store.activate(true);
      t = midnight + 86400000 + 14 * 60000;
      const late = { ...view, at: midnight + 86400000 - 1000, id: 'just-in-time' };
      expect(await store.append(late)).toBe(true);
      t += 120000;
      expect(await store.append({ ...late, id: 'late' })).toBe(false);
      const crossing = { ...view, kind: 'time' as const, page: 'p', id: 'crossing', at: midnight + 86400000 + 20000, ms: 30000 };
      expect(await store.append(crossing)).toBe(true);
      expect(await store.append(crossing)).toBe(false);
      expect(await store.read({ ...query, from: '2026-11-13', to: '2026-11-13' })).toMatchObject({ observed: { activeMs: 0 } });
      expect(await store.read({ ...query, from: '2026-11-14', to: '2026-11-14' })).toMatchObject({ observed: { activeMs: 20000 } });
      // Each maintenance pass closes at most seven retained buckets after the simulated outage.
      for (let pass = 0; pass < 6; pass++) await store.rollupAndPrune(new Date(t));
      expect(await store.read({ ...query, from: '2026-11-13', to: '2026-11-13' })).toMatchObject({
        daily: [{ partial: true, totals: { visitors: 1 } }],
      });
      t += 3 * 86400000;
      await new PortfolioRepository(db, () => t).activate(true);
      expect(await store.read({ ...query, from: '2026-11-15', to: '2026-11-15' })).toMatchObject({
        visitors: null,
        views: null,
        coverage: { partial: true },
      });
      await store.rollupAndPrune(new Date(t));
      const outage = await store.read({ ...query, report: 'daily', from: '2026-11-15', to: '2026-11-15' });
      expect(outage).toMatchObject({ rows: [{ partial: true }] });
      expect(JSON.stringify(outage)).not.toContain('"visitors":0');
      expect(JSON.stringify(outage)).not.toContain('"questions":0');
      const utcDay = Date.parse('2026-11-18T00:00:00Z');
      t = utcDay - 8 * 3600000;
      await store.activate(false, 'UTC');
      expect(await store.append({ ...crossing, id: 'disabled', at: t + 10000 })).toBe(true);
      expect(await store.read({ ...query, from: '2026-11-17', to: '2026-11-17' })).toMatchObject({ observed: { activeMs: 20000 } });
      await store.record('/', 4, t);
      t += 2 * 3600000;
      await store.record('/', 5, t);
      t = utcDay + 19 * 3600000;
      await store.record('/', 8, t);
      expect(await store.read({ ...query, from: '2026-11-18', to: '2026-11-18' })).toMatchObject({
        utc: [
          { day: '2026-11-17', start: utcDay - 8 * 3600000, end: utcDay, bucketViews: 9, views: null },
          { day: '2026-11-18', start: utcDay, end: t + 1, bucketViews: 8, views: null },
        ],
      });
    } finally {
      await client.close();
    }
  });
});
