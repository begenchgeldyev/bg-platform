import { isIP } from 'node:net';
import { and, count, desc, eq, gte, lt, lte, sql } from 'drizzle-orm';
import type { Db } from '../db';
import { withAnalyticsTransaction } from '../db/analytics-transaction';
import { pruneExpiredDailyMetrics } from '../db/metrics';
import { visitDailyTotals, visits } from '../db/schema';

export type VisitInput = {
  ip: string | null;
  path: string;
  referrer: string | null;
  userAgent: string;
  language: 'en' | 'ru';
  browser: string;
  device: string;
};

export type VisitGeography = { country: string | null; city: string | null };

export type VisitsJournalFilter = {
  from?: string;
  to?: string;
  ip?: string;
  path?: string;
  page?: number;
};

type JournalRow = VisitInput & VisitGeography & { id: number; visitedAt: Date };
type Page<T> = { rows: T[]; total: number; page: number };
export type VisitsJournalPage = Page<JournalRow & { views: number }>;
export type VisitHistoryPage = Page<JournalRow>;

type TrafficCounts = { views: number; visitors: number };
type DailyTraffic = TrafficCounts & { date: string };
type RankedViews = { label: string; views: number };
type Breakdowns = {
  paths: RankedViews[];
  sources: RankedViews[];
  languages: RankedViews[];
  devices: RankedViews[];
};
type AudienceBreakdowns = Breakdowns & { countries: RankedViews[]; browsers: RankedViews[] };

export type VisitsOverview = AudienceBreakdowns & {
  today: TrafficCounts;
  last7Days: TrafficCounts;
  last30Days: TrafficCounts;
  onlineNow: number;
  daily: DailyTraffic[];
};

const DAY_MS = 86_400_000;
const ONLINE_WINDOW_MS = 5 * 60_000;
const RAW_RETENTION_DAYS = 30;
export const JOURNAL_PAGE_SIZE = 25;
const MAX_ROLLUP_BATCHES = 7;

function daysFrom(date: Date, days: number) {
  return new Date(date.getTime() + days * DAY_MS);
}

function utcDate(date: Date) {
  return date.toISOString().slice(0, 10);
}

function midnight(date: string) {
  return new Date(`${date}T00:00:00.000Z`);
}

function sourceLabel(referrer: string | null) {
  const url = referrer === null ? null : URL.parse(referrer);
  if (!url || (url.protocol !== 'https:' && url.protocol !== 'http:')) return 'Direct';
  if (isIP(url.hostname.replace(/^\[|\]$/g, ''))) return 'IP address';
  return url.origin;
}

function retainedVisits(now: Date) {
  return and(gte(visits.visitedAt, daysFrom(now, -RAW_RETENTION_DAYS)), lte(visits.visitedAt, now));
}

const journalFields = {
  id: visits.id,
  visitedAt: visits.visitedAt,
  ip: sql<string | null>`host(${visits.ip})`,
  path: visits.path,
  referrer: visits.referrer,
  userAgent: visits.userAgent,
  language: visits.language,
  browser: visits.browser,
  device: visits.device,
  country: visits.country,
  city: visits.city,
};

function journalPage(requested: number | undefined, total: number) {
  return Math.max(1, Math.min(requested ?? 1, Math.ceil(total / JOURNAL_PAGE_SIZE)));
}

function journalScope(filter: VisitsJournalFilter, now: Date) {
  return and(
    retainedVisits(now),
    filter.from === undefined ? undefined : gte(visits.visitedAt, midnight(filter.from)),
    filter.to === undefined ? undefined : lt(visits.visitedAt, daysFrom(midnight(filter.to), 1)),
    filter.ip === undefined ? undefined : eq(visits.ip, filter.ip),
    filter.path === undefined ? undefined : eq(visits.path, filter.path),
  );
}

function oldestDailyDate(now: Date) {
  return sql`(${utcDate(now)}::date - interval '12 months')::date`;
}

const uniqueVisitors = sql`count(DISTINCT (ip, user_agent))`;

function viewsByDimension(dimension: keyof AudienceBreakdowns) {
  return sql`jsonb_agg(jsonb_build_object('label', label, 'views', views) ORDER BY views DESC, label COLLATE "C")
    FILTER (WHERE dimension = ${dimension})`;
}

function breakdownsByBucket(scope: 'audience' | 'rollup') {
  const includeAudience = scope === 'audience';
  const audienceColumns = includeAudience
    ? sql`, ('countries', CASE WHEN lower(btrim(country)) NOT IN ('', 'unknown') THEN btrim(country) END),
            ('browsers', NULLIF(btrim(browser), ''))`
    : sql``;
  const audienceFields = includeAudience
    ? sql`, 'countries', coalesce(${viewsByDimension('countries')}, '[]'::jsonb),
            'browsers', coalesce(${viewsByDimension('browsers')}, '[]'::jsonb)`
    : sql``;
  return sql`
    SELECT bucket, jsonb_build_object(
      'paths', ${viewsByDimension('paths')}, 'sources', ${viewsByDimension('sources')},
      'languages', ${viewsByDimension('languages')}, 'devices', ${viewsByDimension('devices')}${audienceFields}
    ) AS breakdowns
    FROM (
      SELECT bucket, dimension, label, count(*)::int AS views
      FROM scoped_visits
      CROSS JOIN LATERAL (VALUES ('paths', path), ('sources', source), ('languages', language), ('devices', device)${audienceColumns})
        AS dimensions(dimension, label)
      WHERE label IS NOT NULL
      GROUP BY bucket, dimension, label
    ) AS counts
    GROUP BY bucket
  `;
}

export class VisitsRepository {
  constructor(private readonly db: Db) {}

  async record({ ip, path, referrer, userAgent, language, browser, device }: VisitInput): Promise<number> {
    const [visit] = await withAnalyticsTransaction(this.db, (tx) =>
      tx
        .insert(visits)
        .values({ ip, path, referrer, source: sourceLabel(referrer), userAgent, language, browser, device })
        .returning({ id: visits.id }),
    );
    if (!visit) throw new Error('Inserting a visit returned no row');
    return visit.id;
  }

  async setGeography(id: number, { country, city }: VisitGeography): Promise<void> {
    await withAnalyticsTransaction(this.db, (tx) => tx.update(visits).set({ country, city }).where(eq(visits.id, id)));
  }

  async getOverview(now: Date): Promise<VisitsOverview> {
    const today = midnight(utcDate(now));
    const firstBoardDate = daysFrom(today, 1 - RAW_RETENTION_DAYS);
    const query = sql`
      WITH scoped_visits AS (
        SELECT 1 AS bucket, visited_at, (visited_at AT TIME ZONE 'UTC')::date AS date,
          ip, user_agent, path, source, language, device, country, browser
        FROM ${visits}
        WHERE ${retainedVisits(now)} AND ${gte(visits.visitedAt, firstBoardDate)}
      ), daily AS (
        SELECT date, count(*)::int AS views, (${uniqueVisitors} FILTER (WHERE ip IS NOT NULL))::int AS visitors
        FROM scoped_visits GROUP BY date
      ), breakdowns AS (${breakdownsByBucket('audience')})
      SELECT ${trafficSince(today)} AS "today",
        ${trafficSince(daysFrom(today, -6))} AS "last7Days",
        ${trafficSince(firstBoardDate)} AS "last30Days",
        (${uniqueVisitors} FILTER (WHERE ip IS NOT NULL
          AND visited_at >= ${new Date(now.getTime() - ONLINE_WINDOW_MS).toISOString()}::timestamptz))::int AS "onlineNow",
        (SELECT coalesce(jsonb_agg(jsonb_build_object('date', to_char(date, 'YYYY-MM-DD'),
          'views', views, 'visitors', visitors) ORDER BY date), '[]'::jsonb) FROM daily) AS daily,
        (SELECT breakdowns FROM breakdowns) AS breakdowns,
        (EXISTS (SELECT FROM ${visitDailyTotals}
          WHERE date >= ${oldestDailyDate(now)} AND date < ${utcDate(firstBoardDate)}::date)
        OR EXISTS (SELECT FROM ${visits} WHERE ${retainedVisits(now)}
          AND ${lt(visits.visitedAt, firstBoardDate)})) AS "priorEvidence"
      FROM scoped_visits
    `;
    const [overview] = await withAnalyticsTransaction(
      this.db,
      (tx) =>
        tx.execute<{
          today: TrafficCounts;
          last7Days: TrafficCounts;
          last30Days: TrafficCounts;
          onlineNow: number;
          daily: DailyTraffic[];
          priorEvidence: boolean;
          breakdowns: AudienceBreakdowns | null;
        }>(query),
      { accessMode: 'read only' },
    );
    if (!overview) throw new Error('Visit overview returned no row');

    const { daily, priorEvidence, breakdowns, ...counts } = overview;
    return {
      ...counts,
      ...(breakdowns ?? { paths: [], sources: [], languages: [], devices: [], countries: [], browsers: [] }),
      daily: chartDays(today, firstBoardDate, priorEvidence, daily),
    };
  }

  async listJournal(filter: VisitsJournalFilter, now: Date): Promise<VisitsJournalPage> {
    const where = journalScope(filter, now);
    const partition = sql`${visits.ip}, ${visits.userAgent}, CASE WHEN ${visits.ip} IS NULL THEN ${visits.id} END`;
    return withAnalyticsTransaction(
      this.db,
      async (tx) => {
        const [summary] = await tx
          .select({ total: sql<number>`count(DISTINCT (${partition}))::int` })
          .from(visits)
          .where(where);
        const total = summary.total;
        const page = journalPage(filter.page, total);
        if (!total) return { rows: [], total, page };

        const ranked = tx
          .select({
            id: visits.id,
            views: sql<number>`(count(*) OVER (PARTITION BY ${partition}))::int`.as('views'),
            position: sql<number>`row_number() OVER (PARTITION BY ${partition} ORDER BY ${visits.visitedAt} DESC, ${visits.id} DESC)`.as(
              'position',
            ),
          })
          .from(visits)
          .where(where)
          .as('ranked');

        const rows = await tx
          .select({ ...journalFields, views: ranked.views })
          .from(ranked)
          .innerJoin(visits, eq(visits.id, ranked.id))
          .where(eq(ranked.position, 1))
          .orderBy(desc(visits.visitedAt), desc(visits.id))
          .limit(JOURNAL_PAGE_SIZE)
          .offset((page - 1) * JOURNAL_PAGE_SIZE);
        return { rows, total, page };
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }

  async listHistory(visitId: number, filter: VisitsJournalFilter, now: Date): Promise<VisitHistoryPage> {
    const scope = journalScope(filter, now);
    return withAnalyticsTransaction(
      this.db,
      async (tx) => {
        const [visit] = await tx
          .select({ ip: visits.ip, userAgent: visits.userAgent, at: sql<string>`${visits.visitedAt}::text` })
          .from(visits)
          .where(and(scope, eq(visits.id, visitId)));
        if (!visit) return { rows: [], total: 0, page: 1 };

        const sameVisitor =
          visit.ip === null ? eq(visits.id, visitId) : and(eq(visits.ip, visit.ip), eq(visits.userAgent, visit.userAgent));
        // Anchor paging at the selected visit, preserving PostgreSQL's sub-millisecond precision.
        const where = and(scope, sameVisitor, sql`(${visits.visitedAt}, ${visits.id}) <= (${visit.at}::timestamptz, ${visitId})`);
        const [{ total }] = await tx.select({ total: count() }).from(visits).where(where);
        const page = journalPage(filter.page, total);
        const rows = await tx
          .select(journalFields)
          .from(visits)
          .where(where)
          .orderBy(desc(visits.visitedAt), desc(visits.id))
          .limit(JOURNAL_PAGE_SIZE)
          .offset((page - 1) * JOURNAL_PAGE_SIZE);
        return { rows, total, page };
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }

  async rollupAndPrune(now: Date): Promise<void> {
    const results = await Promise.allSettled([
      this.pruneVisitBatches(now),
      withAnalyticsTransaction(this.db, (tx) => pruneExpiredDailyMetrics(tx, oldestDailyDate(now))),
    ]);
    for (const result of results) {
      if (result.status === 'rejected') throw result.reason;
    }
  }

  private async pruneVisitBatches(now: Date): Promise<void> {
    const rawCutoff = daysFrom(now, -RAW_RETENTION_DAYS);
    for (let batch = 0; batch < MAX_ROLLUP_BATCHES; batch++) {
      if (!(await this.pruneOldestDate(rawCutoff, now))) break;
    }
  }

  private pruneOldestDate(rawCutoff: Date, now: Date): Promise<boolean> {
    return withAnalyticsTransaction(
      this.db,
      async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('bg.core.visits.rollup', 0))`);
        const [oldest] = await tx
          .select({ date: sql<string>`to_char(${visits.visitedAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD')` })
          .from(visits)
          .where(lt(visits.visitedAt, rawCutoff))
          .orderBy(sql`${visits.visitedAt} ASC NULLS FIRST`)
          .limit(1);

        if (oldest) {
          const start = midnight(oldest.date);
          const end = daysFrom(start, 1);
          const onOrAfterStart = gte(visits.visitedAt, start);

          await tx.execute(sql`
            WITH scoped_visits AS (
              SELECT ${oldest.date}::date AS bucket, ip, user_agent, path, source, language, device
              FROM ${visits}
              WHERE ${onOrAfterStart} AND ${lt(visits.visitedAt, end)}
                AND NOT EXISTS (SELECT FROM ${visitDailyTotals} WHERE ${eq(visitDailyTotals.date, oldest.date)})
            ), daily AS (
              SELECT bucket, count(*)::int AS views, (${uniqueVisitors} FILTER (WHERE ip IS NOT NULL))::int AS visitors
              FROM scoped_visits GROUP BY bucket
            ), breakdowns AS (${breakdownsByBucket('rollup')})
            INSERT INTO ${visitDailyTotals} (date, views, visitors, breakdowns)
            SELECT bucket, views, visitors, breakdowns FROM daily JOIN breakdowns USING (bucket)
            ON CONFLICT (date) DO NOTHING
          `);
          await tx.delete(visits).where(and(onOrAfterStart, lt(visits.visitedAt, rawCutoff < end ? rawCutoff : end)));
        }

        await tx.delete(visitDailyTotals).where(lt(visitDailyTotals.date, oldestDailyDate(now)));
        return oldest !== undefined;
      },
      { isolationLevel: 'read committed' },
    );
  }
}

function trafficSince(start: Date) {
  const inWindow = sql`visited_at >= ${start.toISOString()}::timestamptz`;
  return sql`jsonb_build_object(
    'views', count(*) FILTER (WHERE ${inWindow}),
    'visitors', ${uniqueVisitors} FILTER (WHERE ${inWindow} AND ip IS NOT NULL)
  )`;
}

function chartDays(today: Date, firstBoardDate: Date, priorEvidence: boolean, measured: DailyTraffic[]) {
  const firstEvidence = priorEvidence ? utcDate(firstBoardDate) : measured[0]?.date;
  if (!firstEvidence) return [];

  const byDate = new Map(measured.map((day) => [day.date, day]));
  const days: DailyTraffic[] = [];
  for (let day = midnight(firstEvidence); day <= today; day = daysFrom(day, 1)) {
    const date = utcDate(day);
    days.push(byDate.get(date) ?? { date, views: 0, visitors: 0 });
  }
  return days;
}
