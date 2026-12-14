import { and, eq, gte, lte, type SQL, sql } from 'drizzle-orm';
import { withAnalyticsTransaction } from './analytics-transaction';
import type { Db } from './db';
import { dailyMetrics, projects } from './schema';

export type DailyMetric = { day: string; path: string; hits: number; projectName: string | null };

const MAX_EXPIRED_METRICS_PER_RUN = 1_000;

export async function pruneExpiredDailyMetrics(tx: Pick<Db, 'execute'>, cutoff: SQL): Promise<void> {
  await tx.execute(sql`
    DELETE FROM ${dailyMetrics}
    WHERE ctid = ANY(ARRAY(
      SELECT ctid FROM ${dailyMetrics}
      WHERE day < ${cutoff}
      ORDER BY day, path
      LIMIT ${MAX_EXPIRED_METRICS_PER_RUN}
      FOR UPDATE
    ))
  `);
}

export class MetricsRepository {
  constructor(private readonly db: Db) {}

  async record(path: string, hits = 1, day = new Date().toISOString().slice(0, 10)) {
    if (!Number.isSafeInteger(hits) || hits < 1 || hits > 2147483647) return;
    const project = /^\/projects\/([1-9]\d{0,9})$/.exec(path);
    if (!project && !['/', '/projects', '/resume', '/resume.pdf', '/privacy'].includes(path)) return;
    if (project && Number(project[1]) > 2147483647) return;
    await withAnalyticsTransaction(this.db, (tx) =>
      tx.execute(sql`
        insert into ${dailyMetrics} (day, path, hits)
        values (${day}::date, ${path}, ${hits})
        on conflict (day, path) do update set hits = ${dailyMetrics.hits} + excluded.hits
      `),
    );
  }

  list(from: string, to: string): Promise<DailyMetric[]> {
    return withAnalyticsTransaction(
      this.db,
      (tx) =>
        tx
          .select({ day: dailyMetrics.day, path: dailyMetrics.path, hits: dailyMetrics.hits, projectName: projects.name })
          .from(dailyMetrics)
          .leftJoin(projects, eq(dailyMetrics.path, sql`'/projects/' || ${projects.id}`))
          .where(and(gte(dailyMetrics.day, from), lte(dailyMetrics.day, to))),
      { accessMode: 'read only' },
    );
  }
}
