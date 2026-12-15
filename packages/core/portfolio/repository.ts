import { and, asc, desc, eq, gte, lt, lte, sql } from 'drizzle-orm';
import { withAnalyticsTransaction } from '../db/analytics-transaction';
import type { Db } from '../db/db';
import {
  portfolioCounters as counters,
  portfolioDays as days,
  portfolioEvents as events,
  projects,
  portfolioSegments as segments,
} from '../db/schema';
import { type Activity, activitySummary, DAY, midnight, PERIOD, TOMSK, tomskDay } from './activity';

type Tx = Parameters<Parameters<typeof withAnalyticsTransaction>[1]>[0];
type Segment = typeof segments.$inferSelect;
const MAX_EVENTS = 100000;
const CLOSE = 15 * 60000;
const RETAIN = 30 * DAY;
export type PortfolioQuery = {
  report: 'summary' | 'profiles' | 'timeline' | 'turns' | 'daily';
  from: string;
  to: string;
  profile?: string;
  ip?: string;
  path?: string;
  page?: number;
};
function unpack(row: typeof events.$inferSelect): Activity {
  return {
    ...(row.data as Activity),
    id: row.id,
    profile: row.profile,
    path: row.path,
    at: row.at.getTime(),
    kind: row.kind as Activity['kind'],
  };
}
async function segmentAt(tx: Tx, at: number) {
  const [segment] = await tx
    .select()
    .from(segments)
    .where(lte(segments.starts, new Date(at)))
    .orderBy(desc(segments.starts))
    .limit(1);
  if (!segment) throw Error('Missing measurement segment');
  return segment;
}
function lock(tx: Tx) {
  return tx.execute(sql`select pg_advisory_xact_lock(hashtext('portfolio-analytics'))`);
}
async function markPartial(tx: Tx, segment: number, day: string) {
  await tx
    .insert(days)
    .values({ segment, day, partial: true })
    .onConflictDoUpdate({ target: [days.segment, days.day], set: { partial: true } });
}
// Time samples store their exclusive end. Point events have one timestamp.
const firstAt = sql`case when ${events.kind}='time' then ${events.at} - (${events.data}->>'ms')::int * interval '1 millisecond' else ${events.at} end`;
const lastAt = sql`case when ${events.kind}='time' then ${events.at} - interval '1 millisecond' else ${events.at} end`;
function partId(event: Activity, end: number) {
  return end === event.at ? event.id : `${event.id}:${end}`;
}
function bounds(from: number, to: number) {
  return and(gte(events.at, new Date(from)), lt(events.at, new Date(to)));
}
async function observations(tx: Tx, from: number, to: number) {
  const rows = await tx
    .select({
      id: events.id,
      profile: events.profile,
      kind: events.kind,
      path: events.path,
      at: events.at,
      data: sql`${events.data} - array['question','answer','ip','userAgent','referrer','conversation','city']::text[]`,
    })
    .from(events)
    .where(bounds(from, to))
    .orderBy(asc(events.at), asc(events.id))
    .limit(MAX_EVENTS + 1);
  return { truncated: rows.length > MAX_EVENTS, events: rows.slice(0, MAX_EVENTS).map(unpack) };
}
function cutoffDay(now: number) {
  const day = new Date(midnight(tomskDay(now)) + 7 * 3600000);
  const month = day.getUTCMonth();
  day.setUTCFullYear(day.getUTCFullYear() - 1);
  if (day.getUTCMonth() !== month) day.setUTCDate(0);
  return day.toISOString().slice(0, 10);
}
export class PortfolioRepository {
  constructor(
    private db: Db,
    private clock = Date.now,
  ) {}
  private async touch(tx: Tx, s: Segment, now: number) {
    const seen = (s.lastSeen ?? s.starts).getTime();
    if (now - seen > 120000) {
      const gaps = [];
      for (let t = Math.max(midnight(cutoffDay(now), s.zone), midnight(tomskDay(seen, s.zone), s.zone)); t < now; t += DAY) {
        gaps.push({ segment: s.id, day: tomskDay(t, s.zone), partial: true });
      }
      if (gaps.length)
        await tx
          .insert(days)
          .values(gaps)
          .onConflictDoUpdate({ target: [days.segment, days.day], set: { partial: true } });
    }
    await tx
      .update(segments)
      .set({ lastSeen: new Date(now) })
      .where(eq(segments.id, s.id));
  }
  async heartbeat(id: number) {
    await withAnalyticsTransaction(this.db, async (tx) => {
      await lock(tx);
      const [current] = await tx.select().from(segments).orderBy(desc(segments.starts)).limit(1);
      if (current?.id === id) await this.touch(tx, current, this.clock());
    });
  }
  async activate(profiles: boolean, zone = TOMSK) {
    return withAnalyticsTransaction(this.db, async (tx) => {
      await lock(tx);
      const [current] = await tx.select().from(segments).orderBy(desc(segments.starts)).limit(1);
      const now = this.clock();
      if (current) await this.touch(tx, current, now);
      if (current?.profiles === profiles && current.zone === zone) return current;
      const [row] = await tx
        .insert(segments)
        .values({ starts: new Date(now), lastSeen: new Date(now), zone, profiles })
        .returning();
      return row;
    });
  }
  async record(path: string, hits: number, observed: number) {
    return this.write(observed, async (tx, s, day) => {
      await tx
        .insert(counters)
        .values({ segment: s.id, day, path, hits })
        .onConflictDoUpdate({ target: [counters.segment, counters.day, counters.path], set: { hits: sql`${counters.hits} + ${hits}` } });
    });
  }
  async gap(at: number) {
    await this.write(at, (tx, s, day) => markPartial(tx, s.id, day));
  }
  private async write(at: number, run: (tx: Tx, s: Segment, day: string, end: number, ms?: number) => Promise<void>, event?: Activity) {
    const duration = event?.kind === 'time' ? event.ms : undefined;
    await withAnalyticsTransaction(this.db, async (tx) => {
      await lock(tx);
      const now = this.clock();
      let end = at;
      // An interval ending exactly at midnight belongs to the preceding bucket.
      do {
        const sample = duration ? end - 1 : end;
        const segment = await segmentAt(tx, sample);
        const day = tomskDay(sample, segment.zone);
        const midnightAt = midnight(day, segment.zone);
        const start = duration ? Math.max(midnightAt, segment.starts.getTime(), at - duration) : end;
        if (now >= midnightAt + DAY + CLOSE) {
          const [seen] = event
            ? await tx
                .select({ id: events.id })
                .from(events)
                .where(and(eq(events.profile, event.profile), eq(events.id, partId(event, end))))
                .limit(1)
            : [];
          if (!seen) await markPartial(tx, segment.id, day);
        } else await run(tx, segment, day, end, duration ? end - start : undefined);
        end = start;
      } while (duration && end > at - duration);
    });
  }

  async append(event: Activity) {
    const { id: _id, profile, at, kind, path, ...data } = event;
    let inserted = false;
    await this.write(
      at,
      async (tx, s, _day, end, ms) => {
        if (!s.profiles) return;
        if (kind === 'pdf') {
          const [recent] = await tx
            .select({ id: events.id })
            .from(events)
            .where(and(eq(events.profile, profile), bounds(at - PERIOD + 1, at + 1)))
            .limit(1);
          if (!recent) return;
        }
        const result = await tx
          .insert(events)
          .values({
            id: partId(event, end),
            profile,
            at: new Date(end),
            kind,
            path,
            data: sql`${JSON.stringify(ms ? { ...data, ms } : data)}::text::jsonb`,
          })
          .onConflictDoNothing()
          .returning({ id: events.id });
        inserted ||= Boolean(result.length);
      },
      event,
    );
    return inserted;
  }
  async enrich(profile: string, id: string, geo: { city: string | null; country: string | null }) {
    await this.db
      .update(events)
      .set({ data: sql`${events.data} || ${JSON.stringify(geo)}::text::jsonb` })
      .where(and(eq(events.profile, profile), eq(events.id, id), gte(events.at, new Date(this.clock() - RETAIN))));
  }
  async read(query: PortfolioQuery) {
    const now = this.clock();
    const from = midnight(query.from),
      to = Math.min(now + 1, midnight(query.to) + DAY);
    const cutoff = now - RETAIN;
    const offset = ((query.page ?? 1) - 1) * 25;
    return withAnalyticsTransaction(
      this.db,
      async (tx) => {
        const base = { version: 1, zone: TOMSK, asOf: now, from: query.from, to: query.to, report: query.report };
        const conditions = and(
          gte(events.at, new Date(Math.max(cutoff, from))),
          lte(events.at, new Date(to)),
          sql`${lastAt} >= ${new Date(Math.max(cutoff, from)).toISOString()}::timestamptz and ${firstAt} < ${new Date(to).toISOString()}::timestamptz`,
          query.profile ? eq(events.profile, query.profile) : undefined,
          query.report === 'turns' ? eq(events.kind, 'turn') : undefined,
          query.path ? eq(events.path, query.path) : undefined,
          query.ip ? sql`${events.data}->>'ip' = ${query.ip}` : undefined,
        );
        if (query.report === 'timeline' || query.report === 'turns') {
          if (query.report === 'timeline' && !query.profile) throw Error('Profile required');
          const rows = await tx.select().from(events).where(conditions).orderBy(firstAt, events.at, events.id).limit(26).offset(offset);
          return { ...base, expired: from < cutoff, more: rows.length > 25, rows: rows.slice(0, 25).map(unpack) };
        }
        if (query.report === 'profiles') {
          const rows = await tx
            .select({
              profile: events.profile,
              first: sql<string>`min(${firstAt})`,
              last: sql<string>`max(${lastAt})`,
              questions: sql<number>`count(*) filter(where kind='turn')::int`,
              views: sql<number>`count(*) filter(where kind='view')::int`,
              location: sql<string | null>`max(data->>'country')`,
              device: sql<string | null>`max(data->>'device')`,
            })
            .from(events)
            .where(conditions)
            .groupBy(events.profile)
            .orderBy(sql`max(${lastAt}) desc`, events.profile)
            .limit(26)
            .offset(offset);
          return { ...base, expired: from < cutoff, more: rows.length > 25, rows: rows.slice(0, 25) };
        }
        const all = await tx.select().from(segments).orderBy(segments.starts);
        const ranges = all
          .map((s, i) => ({ ...s, start: s.starts.getTime(), end: all[i + 1]?.starts.getTime() ?? now + 1 }))
          .filter((s) => s.end > from && s.start < to);
        const retainedFrom = query.from < cutoffDay(now) ? cutoffDay(now) : query.from;
        const counterFrom = tomskDay(Math.max(from, midnight(cutoffDay(now), 'UTC')), 'UTC');
        const stored = await tx
          .select()
          .from(days)
          .where(and(gte(days.day, counterFrom), lte(days.day, query.to)))
          .orderBy(days.day, days.segment);
        const history = stored
          .filter((d) => d.day >= retainedFrom && ranges.some((s) => s.id === d.segment && s.zone === TOMSK))
          // A late loss marker may also invalidate a previously finalized zero.
          .map((d) => (d.partial && (d.totals as { visitors?: number } | null)?.visitors === 0 ? { ...d, totals: {} } : d));
        const partial =
          query.from < retainedFrom ||
          from < (ranges[0]?.start ?? Infinity) ||
          ranges.some((s) => s.zone !== TOMSK) ||
          history.some((d) => d.partial);
        const enabled = ranges.length > 0 && ranges.every((s) => s.profiles);
        const coverage = {
          partial,
          enabled,
          expired: from < cutoff,
          segments: ranges.slice(-40),
          since: Math.max(from, cutoff, ranges.find((s) => s.profiles)?.start ?? now),
        };
        if (query.report === 'daily') {
          return { ...base, coverage, rows: history.slice(offset, offset + 25), more: history.length > offset + 25 };
        }
        const rows = await tx
          .select({ day: counters.day, path: counters.path, hits: counters.hits, segment: counters.segment, projectName: projects.name })
          .from(counters)
          .leftJoin(projects, sql`${counters.path}='/projects/' || ${projects.id}`)
          .where(and(gte(counters.day, counterFrom), lte(counters.day, query.to)))
          .orderBy(counters.day, counters.segment)
          .limit(20001);
        if (rows.length > 20000) throw Error('Narrow date range');
        const utc = ranges
          .filter((s) => s.zone === 'UTC')
          .flatMap((s) => {
            const buckets = [];
            for (let t = midnight(tomskDay(Math.max(from, s.start), 'UTC'), 'UTC'); t < Math.min(to, s.end); t += DAY) {
              const day = tomskDay(t, 'UTC'),
                start = Math.max(s.start, t),
                end = Math.min(s.end, t + DAY);
              const matches = rows.filter((r) => r.day === day && r.segment === s.id);
              const partial = day < counterFrom || stored.some((d) => d.segment === s.id && d.day === day && d.partial);
              const count = (pdf: boolean) =>
                matches.filter((r) => (r.path === '/resume.pdf') === pdf).reduce((n, r) => n + r.hits, 0) || (partial ? null : 0);
              const bucketViews = count(false),
                bucketPdf = count(true);
              const included = start >= from && end <= to;
              buckets.push({
                segment: s.id,
                day,
                start,
                end,
                bucketViews,
                bucketPdf,
                included,
                partial,
                views: included ? bucketViews : null,
                pdf: included ? bucketPdf : null,
              });
            }
            return buckets;
          });
        const selected = rows.filter((r) => r.day >= retainedFrom && ranges.some((s) => s.id === r.segment && s.zone === TOMSK));

        const pages = new Map<string, { path: string; name: string; views: number }>();
        let views = 0,
          pdf = 0;
        for (const row of selected) {
          if (row.path === '/resume.pdf') {
            pdf += row.hits;
            continue;
          }
          const item = pages.get(row.path) ?? { path: row.path, name: row.projectName || row.path, views: 0 };
          item.views += row.hits;
          views += row.hits;
          pages.set(row.path, item);
        }
        const raw = to > cutoff ? await observations(tx, cutoff, Math.min(now + 1, to + 60000)) : { events: [], truncated: false };
        const summary = activitySummary(raw.events, from, to);
        const incomplete = partial || !enabled || coverage.expired || raw.truncated;
        const closed =
          query.from === query.to && history.length === 1 && !partial && enabled
            ? (history[0].totals as { visitors?: number } | null)
            : null;
        const observed =
          (partial && !summary.visitors) || raw.truncated || to <= cutoff || !ranges.some((s) => s.profiles) ? null : summary;
        return {
          ...base,
          coverage: { ...coverage, truncated: raw.truncated },
          views: partial && !views ? null : views,
          utc,
          pdf: partial && !pdf ? null : pdf,
          unattributedPdf: !incomplete && observed ? Math.max(0, pdf - observed.downloads.reduce((n, x) => n + x.count, 0)) : null,
          visitors: closed?.visitors ?? (incomplete ? null : summary.visitors),
          observed,
          ranking: [...pages.values()].sort((a, b) => b.views - a.views || a.path.localeCompare(b.path)).slice(0, 100),
          daily: history.map((d) => ({ day: d.day, segment: d.segment, partial: d.partial, totals: d.totals })).slice(-31),
          counters: selected,
        };
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }
  async rollupAndPrune(date: Date) {
    const now = date.getTime(),
      cutoff = now - RETAIN;
    try {
      await withAnalyticsTransaction(this.db, async (tx) => {
        await lock(tx);
        const all = await tx.select().from(segments).orderBy(segments.starts);
        const firstDay = cutoffDay(now);
        const stored = await tx.select().from(days).where(gte(days.day, firstDay));
        let budget = 7;
        for (const [i, s] of all.entries()) {
          const end = all[i + 1]?.starts.getTime() ?? now;
          for (
            let start = Math.max(midnight(firstDay, s.zone), midnight(tomskDay(s.starts.getTime(), s.zone), s.zone));
            start < end && start + DAY + CLOSE <= now;
            start += DAY
          ) {
            const day = tomskDay(start, s.zone);
            const existing = stored.find((d) => d.day === day && d.segment === s.id);
            if (existing?.totals) continue;
            const a = Math.max(s.starts.getTime(), start),
              b = Math.min(start + DAY, end);
            const missing = a < cutoff;
            if (!missing && budget-- <= 0) return;
            const rows = missing || !s.profiles ? null : await observations(tx, Math.max(cutoff, a - PERIOD), Math.min(now, b + 60000));
            const summary = rows && !rows.truncated ? activitySummary(rows.events, a, b) : null;
            const partial = !!existing?.partial || missing || !!rows?.truncated || a !== start || b !== start + DAY;
            const aggregate =
              summary && (!partial || summary.visitors > 0)
                ? {
                    visitors: summary.visitors,
                    questions: summary.questions,
                    outcomes: summary.outcomes,
                    periods: summary.periods,
                    activeMs: summary.activeMs,
                    measured: summary.measured,
                    pages: summary.pages,
                    devices: summary.devices,
                  }
                : {};
            const totals = sql`${JSON.stringify(aggregate)}::text::jsonb`;
            await tx
              .insert(days)
              .values({ segment: s.id, day, totals, partial })
              .onConflictDoUpdate({ target: [days.segment, days.day], set: { partial, totals } });
          }
        }
      });
    } finally {
      await this.db.delete(events).where(lt(events.at, new Date(cutoff)));
      await this.db.delete(counters).where(lt(counters.day, cutoffDay(now)));
      await this.db.delete(days).where(lt(days.day, cutoffDay(now)));
    }
  }
}
