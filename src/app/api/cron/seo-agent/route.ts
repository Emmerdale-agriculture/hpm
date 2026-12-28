import { NextResponse } from 'next/server';
import { cronAuthorised } from '@/lib/cronAuth';
import { recordCronRun } from '@/lib/cron/record';
import { emailDigest } from '@/lib/cheatcode/digest';
import { runAgent } from '@/lib/cheatcode/orchestrate';
import { getPayloadClient } from '@/lib/cheatcode/persist';

/**
 * /api/cron/seo-agent — Cheatcode's monthly review.
 *
 * GET  — Vercel cron, 07:00 UTC on the 1st: raise opportunities with Claude
 *        drafts, put article drafts in the CMS as unpublished posts, write
 *        the link agency's brief, and email the digest to DIGEST_TO_EMAIL.
 * POST — manual run. ?dryRun=1 classifies and drafts (spending Claude credit)
 *        but writes nothing and sends no email unless &email=1.
 *
 * Both need the cron secret. Review at /admin-stats/cheatcode.
 */

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

async function handle(dryRun: boolean, email: boolean) {
  try {
    const summary = await recordCronRun('seo-agent', async () => {
      const s = await runAgent(await getPayloadClient(), { dryRun });
      const dead = s.counts.rowsFromGsc === 0 && s.errors.length > 0;
      if (email) {
        const problem = await emailDigest(s);
        if (problem) s.errors.push(problem);
      }
      if (dead) throw new Error(s.errors.slice(0, 3).join(' | '));
      const detail = { runId: s.runId, dryRun, counts: s.counts, spendUsd: Number(s.spendUsd.toFixed(3)), errors: s.errors.slice(0, 30) };
      return { result: s, detail };
    });
    return NextResponse.json({ ok: true, ...summary });
  } catch (err) {
    // Already on the run record; the caller gets no detail.
    console.error('[seo-agent] failed:', err);
    return NextResponse.json({ ok: false, error: 'internal error' }, { status: 500 });
  }
}

export async function GET(request: Request) {
  if (!cronAuthorised(request)) return NextResponse.json({ error: 'unauthorised' }, { status: 401 });
  return handle(false, true);
}

export async function POST(request: Request) {
  if (!cronAuthorised(request)) return NextResponse.json({ error: 'unauthorised' }, { status: 401 });
  const q = new URL(request.url).searchParams;
  const dryRun = q.get('dryRun') === '1';
  return handle(dryRun, !dryRun || q.get('email') === '1');
}
