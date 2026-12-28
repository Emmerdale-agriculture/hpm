/**
 * Cheatcode's own tables: Postgres schema `cheatcode`, created by
 * docs/cheatcode-v2-prod-migration.sql. They sit outside `public` so neither
 * Payload's schema sync nor Supabase's public API ever sees them. Reached
 * over Payload's own connection pool; there is no second one to exhaust.
 */

import type { Payload } from 'payload';
import type { LinkCounts } from './backlinks';

export type Db = {
  /** A SELECT. Rows come back as JSON: numerics are numbers, dates are ISO strings. */
  read<T>(sql: string, params?: unknown[]): Promise<T[]>;
  /** Anything that writes. Returns the RETURNING rows and how many rows changed. */
  run<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[]; count: number }>;
};

type Pool = { query(sql: string, params?: unknown[]): Promise<{ rows: unknown[]; rowCount: number | null }> };

export function dbFrom(pool: Pool): Db {
  return {
    async read<T>(sql: string, params: unknown[] = []) {
      const { rows } = await pool.query(`select coalesce(json_agg(t), '[]'::json) as rows from (${sql}) t`, params);
      return (rows[0] as { rows: T[] }).rows;
    },
    async run<T>(sql: string, params: unknown[] = []) {
      const { rows, rowCount } = await pool.query(sql, params);
      return { rows: rows as T[], count: rowCount ?? 0 };
    },
  };
}

export function dbOf(payload: Payload): Db {
  const pool = (payload.db as unknown as { pool?: Pool }).pool;
  if (!pool) throw new Error('No database pool');
  return dbFrom(pool);
}

export type DoneRow = { path: string; note: string | null; done_at: string };
export const loadDone = (db: Db) =>
  db.read<DoneRow>('select path, note, done_at from cheatcode.seo_backlinks_done order by done_at desc');

export const loadTypedCounts = async (db: Db): Promise<Map<string, LinkCounts>> =>
  new Map(
    (await db.read<LinkCounts & { path: string }>('select path, brand, url, partial, exact from cheatcode.seo_backlink_counts')).map(
      ({ path, brand, url, partial, exact }) => [path, { brand, url, partial, exact }],
    ),
  );
