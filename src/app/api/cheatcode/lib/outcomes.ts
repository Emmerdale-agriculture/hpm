/**
 * Outcome review — did the changes we shipped actually move anything?
 *
 * The agent had no feedback loop: it raised, Tom/Claude shipped or closed,
 * and nobody re-measured except by hand in the monthly review. This compares
 * each completed opportunity's metrics at raise time with the same query in
 * this run's GSC pull: one DB read, the rows already fetched, plus an exact
 * GSC lookup only for queries missing from that pull.
 *
 * Caveats the digest states alongside the table:
 *   - Seasonality: the "before" window is a different month. Position is the
 *     fairer signal; clicks/impressions swing with the season
 *     (brand query is ~0 Nov–Apr). Verdicts lean on position for that reason.
 *   - The main pull is capped at 1,000 query+page rows, so a query missing
 *     from it may just be small. Those are looked up one by one with an
 *     exact-match filter before being called "gone".
 *   - Recrawl lag: this site's pages can wait months for a recrawl, so a
 *     change under ~6 weeks old isn't judged at all.
 *   - Backlink targets are dated by their links, not by a status click: the
 *     clock starts at the latest placement's liveAt (ticked off in the
 *     Backlinks panel). A brief with some links live is judged too, so a
 *     half-delivered brief still gets a verdict. Old briefs with no
 *     placements fall back to decidedAt.
 */

import { gscQuery } from '@/lib/gsc';
import type { getPayloadClient } from './persist';
import { pageTotals } from './link-brief';
import type { AgentRunSummary, GscRowPlus, LinkTargetDraft, OpportunityType, OutcomeCheck, PageBaseline } from './types';

type Payload = Awaited<ReturnType<typeof getPayloadClient>>;

const MIN_AGE_DAYS = 42;
const MAX_AGE_DAYS = 182;
/** Positions moved by at least this much count as a real change. */
const POSITION_DELTA = 2;

export async function reviewOutcomes(
  payload: Payload,
  grouped: GscRowPlus[],
  range: { start: string; end: string },
): Promise<OutcomeCheck[]> {
  const now = Date.now();
  const lo = now - MAX_AGE_DAYS * 86_400_000;
  const hi = now - MIN_AGE_DAYS * 86_400_000;
  const [queryRes, linkRes] = await Promise.all([
    payload.find({
      collection: 'seo-opportunities',
      where: {
        and: [
          { status: { equals: 'completed' } },
          { type: { not_equals: 'link_target' } },
          { decidedAt: { greater_than: new Date(lo).toISOString() } },
          { decidedAt: { less_than: new Date(hi).toISOString() } },
        ],
      },
      sort: '-decidedAt',
      limit: 200,
      depth: 0,
    }),
    payload.find({
      collection: 'seo-opportunities',
      where: {
        and: [
          { type: { equals: 'link_target' } },
          { status: { in: ['approved', 'completed'] } },
          // Links can land months after the brief; a year covers the window.
          { createdAt: { greater_than: new Date(lo - 183 * 86_400_000).toISOString() } },
        ],
      },
      limit: 200,
      depth: 0,
    }),
  ]);
  const linkDocs = linkRes.docs
    .map((d) => {
      const placements = ((d as { placements?: Array<{ liveAt?: string | null }> }).placements ?? []).filter(
        (p): p is { liveAt: string } => typeof p.liveAt === 'string',
      );
      const latest = placements.map((p) => p.liveAt).sort().pop();
      const at = latest ?? (d.status === 'completed' && d.decidedAt ? String(d.decidedAt) : null);
      return { ...d, decidedAt: at, linksLive: placements.length };
    })
    .filter((d) => d.decidedAt && Date.parse(d.decidedAt) > lo && Date.parse(d.decidedAt) < hi);
  const res = {
    docs: [...queryRes.docs.map((d) => ({ ...d, linksLive: undefined as number | undefined })), ...linkDocs].sort((a, b) =>
      String(b.decidedAt).localeCompare(String(a.decidedAt)),
    ),
  };

  const current = new Map(grouped.map((r) => [r.query, r]));
  const seen = new Set<string>();
  const out: OutcomeCheck[] = [];
  // Whole-page totals for every baselined link target, in one GSC call.
  const draftOf = (d: (typeof res.docs)[number]) =>
    d.type === 'link_target' && d.draftContent && typeof d.draftContent === 'object' && !Array.isArray(d.draftContent)
      ? (d.draftContent as Partial<LinkTargetDraft>)
      : null;
  let pageNow: Map<string, PageBaseline> | null = null;
  let siteNow: { clicks: number; impressions: number } | null = null;
  const baselined = res.docs.map(draftOf).filter((x) => x?.baseline && x.pageUrl).map((x) => x!.pageUrl!);
  if (baselined.length) {
    try {
      pageNow = await pageTotals(range, baselined);
      // pageTotals attaches the same window's site totals to every entry.
      siteNow = [...pageNow.values()][0]?.site ?? null;
    } catch {
      pageNow = null; // can't tell flat from gone — those rows are skipped below
    }
  }

  for (const d of res.docs) {
    const draft = draftOf(d);
    // One verdict per page for link targets, whichever path judges it
    // (an old lead-query brief and a newer whole-page one must not both report).
    if (draft?.pageUrl) {
      const pageKey = `P|${draft.pageUrl}`;
      if (seen.has(pageKey)) continue;
      seen.add(pageKey);
    }
    // Link targets with a whole-page baseline: judge the page holistically
    // (all its searches, page dimension), same-length window as the baseline.
    if (draft?.baseline && draft.pageUrl) {
      if (!pageNow) continue;
      const now = pageNow.get(draft.pageUrl);
      const b = draft.baseline;
      const before = { impressions: b.impressions, clicks: b.clicks, position: b.position };
      const nowM = now ? { impressions: now.impressions, clicks: now.clicks, position: now.position } : null;
      const siteFactor = b.site && siteNow && b.site.impressions > 0 ? siteNow.impressions / b.site.impressions : undefined;
      out.push({
        id: Number(d.id),
        query: `${String(d.query).replace(/^links → /, '')} (whole page, all searches)`,
        type: 'link_target',
        decidedAt: String(d.decidedAt),
        weekIdentified: String(d.weekIdentified),
        before,
        now: nowM,
        verdict: wholePageVerdict(before, nowM, b.site && siteNow ? { before: b.site, now: siteNow } : undefined),
        linksLive: d.linksLive ?? 0,
        wholePage: true,
        ...(siteFactor !== undefined ? { siteFactor: Math.round(siteFactor * 100) / 100 } : {}),
      });
      continue;
    }
    // Older link targets (no baseline): judge them on the lead query.
    const lead =
      d.type === 'link_target' && d.draftContent && typeof d.draftContent === 'object' && !Array.isArray(d.draftContent)
        ? (d.draftContent as { leadQuery?: unknown }).leadQuery
        : undefined;
    const query = typeof lead === 'string' && lead ? lead : String(d.query);
    if (!draft?.pageUrl) {
      if (seen.has(`${d.type === 'link_target' ? 'L' : 'Q'}|${query}`)) continue; // latest decision per query only
      seen.add(`${d.type === 'link_target' ? 'L' : 'Q'}|${query}`);
    }
    // A link target's own metrics are page totals; compare like with like
    // using the lead query's row as it stood when the brief was written.
    const leadRow =
      d.type === 'link_target'
        ? ((draft?.queries ?? []).find((q) => q.query === query) ?? draft?.queries?.[0])
        : undefined;
    const before = leadRow
      ? { impressions: leadRow.impressions, clicks: leadRow.clicks, position: leadRow.position }
      : {
          impressions: Number(d.metrics?.impressions ?? 0),
          clicks: Number(d.metrics?.clicks ?? 0),
          position: Number(d.metrics?.position ?? 0),
        };
    const row = current.get(query);
    let nowM: OutcomeCheck['now'] = row
      ? { impressions: row.impressions, clicks: row.clicks, position: row.position, page: row.page }
      : null;
    if (!nowM) {
      // Below the main pull's row cap? Ask for this query alone.
      let exact: Awaited<ReturnType<typeof gscQuery>>;
      try {
        exact = await gscQuery({
          startDate: range.start,
          endDate: range.end,
          dimensions: ['query'],
          filters: [{ dimension: 'query', expression: query }],
          rowLimit: 1,
        });
      } catch {
        continue; // can't tell flat from gone — leave it out rather than guess
      }
      const r = exact[0];
      if (r && r.impressions > 0) nowM = { impressions: r.impressions, clicks: r.clicks, position: r.position };
    }
    out.push({
      id: Number(d.id),
      query: d.type === 'link_target' ? `${query} (links → ${String(d.query).replace(/^links → /, '')})` : query,
      type: d.type as OpportunityType,
      decidedAt: String(d.decidedAt),
      weekIdentified: String(d.weekIdentified),
      before,
      now: nowM,
      verdict: verdictFor(before, nowM),
      ...(d.type === 'link_target' ? { linksLive: d.linksLive ?? 0 } : {}),
    });
  }
  // Worst first: those are the ones that need a different approach.
  const order = { worse: 0, gone: 1, flat: 2, improved: 3 } as const;
  return out.sort((a, b) => order[a.verdict] - order[b.verdict]);
}

/** Open backlink briefs with their tick-off progress, oldest first. */
export async function linksInProgress(payload: Payload): Promise<NonNullable<AgentRunSummary['linksInProgress']>> {
  const res = await payload.find({
    collection: 'seo-opportunities',
    where: { and: [{ type: { equals: 'link_target' } }, { status: { in: ['pending', 'approved'] } }] },
    sort: 'createdAt',
    limit: 50,
    depth: 0,
  });
  return res.docs.map((d) => {
    const draft = (d.draftContent ?? {}) as { pageUrl?: string; linksRequested?: number };
    let path = String(d.query).replace(/^links → /, '');
    try {
      if (draft.pageUrl) path = new URL(draft.pageUrl).pathname;
    } catch {
      /* keep */
    }
    return {
      id: Number(d.id),
      path,
      placed: ((d as { placements?: unknown[] }).placements ?? []).length,
      requested: Math.max(1, Number(draft.linksRequested ?? 1)),
      weekIdentified: String(d.weekIdentified),
    };
  });
}

/**
 * Whole-page verdict. Average position across ALL a page's searches is
 * diluted when links bring in new long-tail impressions at deep positions
 * (rankings and clicks up, average position "worse"), so traffic leads:
 * clicks first, then impressions; position only counts when impressions
 * held roughly steady (within a third), i.e. the same searches moved.
 *
 * Seasonal adjustment: with site totals for both windows, the baseline's
 * clicks and impressions are scaled by the site's own change first, so the
 * page is judged against what it would have done if it had simply moved with
 * the site (winter drop, spring rise). Without them, raw numbers are used.
 */
export function wholePageVerdict(
  before: { impressions: number; clicks: number; position: number },
  now: { impressions: number; clicks: number; position: number } | null,
  site?: { before: { clicks: number; impressions: number }; now: { clicks: number; impressions: number } },
): OutcomeCheck['verdict'] {
  if (!now) return 'gone';
  const fClicks = site && site.before.clicks > 0 ? site.now.clicks / site.before.clicks : 1;
  const fImp = site && site.before.impressions > 0 ? site.now.impressions / site.before.impressions : 1;
  const expClicks = before.clicks * fClicks;
  const expImp = before.impressions * fImp;
  const clicksUp = now.clicks >= expClicks + 3 && now.clicks >= expClicks * 1.3;
  const clicksDown = expClicks >= 5 && now.clicks <= expClicks * 0.7;
  if (clicksUp && !clicksDown) return 'improved';
  if (clicksDown) return 'worse';
  const impRatio = expImp > 0 ? now.impressions / expImp : 1;
  if (impRatio >= 1.5) return 'improved';
  if (impRatio <= 0.67) return 'worse';
  const moved = before.position - now.position;
  if (before.position > 0 && moved >= POSITION_DELTA) return 'improved';
  if (before.position > 0 && moved <= -POSITION_DELTA) return 'worse';
  return 'flat';
}

export function verdictFor(
  before: { clicks: number; position: number },
  now: { clicks: number; position: number } | null,
): OutcomeCheck['verdict'] {
  if (!now) return 'gone';
  // Lower position number = better ranking.
  const moved = before.position - now.position;
  if (before.position > 0 && moved >= POSITION_DELTA) return 'improved';
  if (before.position > 0 && moved <= -POSITION_DELTA) return 'worse';
  if (now.clicks >= before.clicks + 3 && now.clicks >= before.clicks * 1.5) return 'improved';
  return 'flat';
}
