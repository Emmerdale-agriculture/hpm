import { NextResponse } from 'next/server';
import { cronAuthorised } from '@/lib/cronAuth';
import { recordCronRun } from '@/lib/cron/record';
import { isDataForSeoConfigured } from '@/lib/dataforseo';
import { refreshMarket, type MarketSummary } from '@/lib/cheatcode/market.server';
import { getPayloadClient } from '@/lib/cheatcode/persist';
import { dbOf } from '@/lib/cheatcode/store';

/**
 * /api/cron/seo-market — 2nd of the month, 06:00 UTC: the links other sites
 * give us, sites to approach, searches we miss and UK volumes, from
 * DataForSEO. Does nothing until the account's keys are set.
 */

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

async function handle() {
  try {
    const summary = await recordCronRun<MarketSummary | { skipped: string }>('seo-market', async () => {
      if (!isDataForSeoConfigured()) {
        const skipped = { skipped: 'DataForSEO keys not set' };
        return { result: skipped, detail: skipped };
      }
      const s = await refreshMarket(dbOf(await getPayloadClient()));
      // What worked is saved; failing the run is what makes the rest visible.
      if (s.errors.length) throw new Error(s.errors.join(' | '));
      return { result: s, detail: s };
    });
    return NextResponse.json({ ok: true, ...summary });
  } catch (err) {
    // Already on the run record; the caller gets no detail.
    console.error('[seo-market] failed:', err);
    return NextResponse.json({ ok: false, error: 'internal error' }, { status: 500 });
  }
}

export async function GET(request: Request) {
  if (!cronAuthorised(request)) return NextResponse.json({ error: 'unauthorised' }, { status: 401 });
  return handle();
}

export const POST = GET;
