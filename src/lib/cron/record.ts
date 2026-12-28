import { getPayload } from 'payload';
import config from '@payload-config';
import { dbOf, type Db } from '@/lib/cheatcode/store';

/**
 * Run a scheduled job and leave a record that it ran (cheatcode.cron_runs).
 *
 * The row is written before the job starts and closed after, so finished,
 * failed and "started but never finished" can be told apart: a function
 * killed by its time limit leaves no other trace.
 *
 * Recording must never be why a job fails: if the row can't be written the
 * job still runs.
 */
export async function recordCronRun<T>(name: string, job: () => Promise<{ result: T; detail?: unknown }>): Promise<T> {
  let db: Db | null = null;
  let id: string | null = null;
  try {
    db = dbOf(await getPayload({ config }));
    id = (await db.run<{ id: string }>('insert into cheatcode.cron_runs (name) values ($1) returning id', [name])).rows[0]?.id ?? null;
  } catch (err) {
    console.error(`[cron:${name}] could not open a run record:`, err);
  }
  const close = async (ok: boolean, detail: unknown, error: string | null) => {
    if (!db || !id) return;
    try {
      await db.run('update cheatcode.cron_runs set finished_at = now(), ok = $2, detail = $3::jsonb, error = $4 where id = $1', [
        id,
        ok,
        detail === undefined ? null : JSON.stringify(detail),
        error,
      ]);
    } catch (err) {
      console.error(`[cron:${name}] could not close the run record:`, err);
    }
  };
  try {
    const { result, detail } = await job();
    await close(true, detail, null);
    return result;
  } catch (err) {
    await close(false, undefined, err instanceof Error ? err.message : String(err));
    throw err;
  }
}
