import { sql } from 'drizzle-orm';
import type { PgTransactionConfig } from 'drizzle-orm/pg-core';
import type { Db } from './db';

type AnalyticsTransaction = Parameters<Parameters<Db['transaction']>[0]>[0];

export function withAnalyticsTransaction<T>(
  db: Db,
  run: (tx: AnalyticsTransaction) => Promise<T>,
  config?: PgTransactionConfig,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('lock_timeout', '2s', true), set_config('statement_timeout', '10s', true)`);
    return run(tx);
  }, config);
}
