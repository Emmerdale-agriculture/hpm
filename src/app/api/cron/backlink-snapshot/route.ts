import { NextResponse } from 'next/server';
import { cronAuthorised } from '@/lib/cronAuth';
import { recordCronRun } from '@/lib/cron/record';
import { takeBacklinkSnapshot } from '@/lib/cheatcode/backlinkSnapshot';
import { getPayloadClient } from '@/lib/cheatcode/persist';

/**
 * /api/cron/backlink-snapshot — Mondays, 05:00 UTC: record every page's
 * Search Console position (28 days) beside the links it has. This is the
 * history the guessed odds of reaching the top three will be fitted to.
 * Re-running in the same week overwrites that week.
 */

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

export async function GET(request: Request) {
  if (!cronAuthorised(request)) return NextResponse.json({ error: 'unauthorised' }, { status: 401 });
  try {
    const summary = await recordCronRun('backlink-snapshot', async () => {
      const s = await takeBacklinkSnapshot(await getPayloadClient());
      return { result: s, detail: s };
    });
    return NextResponse.json({ ok: true, ...summary });
  } catch (err) {
    // Already on the run record; the caller gets no detail.
    console.error('[backlink-snapshot] failed:', err);
    return NextResponse.json({ ok: false, error: 'internal error' }, { status: 500 });
  }
}

export const POST = GET;
