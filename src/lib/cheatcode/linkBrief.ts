/**
 * The link agency's brief: picks the month's pages (linkTargets.ts), takes
 * each one's starting figures and saves it as a pending `link_target`
 * opportunity. The monthly run and the "Backlink campaign" page
 * (/admin-stats/backlinks) both come through here, so they choose alike.
 */

import { fetchGa4PageEngagement, isGa4Configured, normaliseGa4Path } from '@/lib/ga4';
import { GSC_LAG_DAYS, gscQuery, gscQueryAll, gscWindow } from '@/lib/gsc';
import { NO_LINKS } from './backlinks';
import { loadTargetData, type BacklinkData } from './backlinks.server';
import { HOME_GOAL_SEARCHES, ORIGIN } from './config';
import { briefHolding, loadLinkState, withOrdered } from './linkCounts';
import { averageTargetDa, buildLinkDraft, linkTargetKey, planLinks, type LinkPick, type LinkSettings } from './linkTargets';
import { findExistingOpportunity, getPayloadClient, insertOpportunity, loadSiteDocs, type Payload, type SiteDoc } from './persist';
import {
  isoWeekLabel,
  type AgentRunSummary,
  type LinkBriefSummary,
  type LinkTargetDraft,
  type LinkTargetOpportunity,
  type PageAnalytics,
  type PageBaseline,
} from './types';

export { readLinkSettings } from './linkSettings';

const msg = (err: unknown) => (err instanceof Error ? err.message : String(err));

export type LinkBriefResult = {
  opportunities: LinkTargetOpportunity[];
  heldBack: AgentRunSummary['heldBack'];
  linkBrief: LinkBriefSummary;
};

const CAMPAIGN_COVERS_DAYS = 25;

/** The date of a campaign made with the button recently enough to cover this month, or null. */
export async function recentCampaign(payload: Payload, now = new Date()): Promise<string | null> {
  const res = await payload.find({
    collection: 'seo-opportunities',
    where: {
      and: [
        { type: { equals: 'link_target' } },
        { agentRunId: { like: 'campaign_' } },
        { createdAt: { greater_than: new Date(now.getTime() - CAMPAIGN_COVERS_DAYS * 86_400_000).toISOString() } },
      ],
    },
    sort: '-createdAt',
    limit: 1,
    depth: 0,
  });
  const c = res.docs[0];
  return c ? `${c.createdAt.slice(0, 10)}, #${c.id}` : null;
}

/** Choose the pages and (unless dryRun) save a brief for each. */
export async function runLinkBrief(args: {
  payload: Payload;
  data: BacklinkData;
  docs: SiteDoc[];
  analyticsFor: (url?: string) => PageAnalytics | null;
  settings: LinkSettings;
  weekIdentified: string;
  runId: string;
  dryRun: boolean;
  errors: string[];
  now: Date;
  /** Note stored on each saved row (e.g. who made the campaign). */
  notes?: string;
}): Promise<LinkBriefResult> {
  const { payload, data, settings, weekIdentified, errors, now } = args;
  const state = await loadLinkState(payload, data.searches);
  const counts = withOrdered(state.live, state.briefs, state.searchesOf, weekIdentified);
  const main = data.home.positions[0];
  const plan = planLinks({
    targets: data.targets,
    home: {
      page: `${ORIGIN}/`,
      path: '/',
      impressions: data.home.page?.impressions ?? 0,
      clicks: data.home.page?.clicks ?? 0,
      position: main?.position ?? data.home.page?.position ?? 20,
      queries: data.home.positions.flatMap((g) =>
        g.position === null ? [] : [{ query: g.query, impressions: g.impressions, clicks: g.clicks, position: g.position }],
      ),
      anchors: data.home.anchors,
    },
    counts,
    heldBy: (path) => briefHolding(state.briefs, path, weekIdentified, now.getTime()),
    donePaths: new Set(state.done.map((d) => d.path)),
    analyticsFor: args.analyticsFor,
    settings,
  });

  const drafts = plan.picks.map((pick) => {
    const draft = buildLinkDraft(pick, counts.get(pick.path) ?? NO_LINKS, settings);
    if (pick.path === '/') draft.leadQuery = HOME_GOAL_SEARCHES[0];
    return { pick, draft };
  });

  // Each page's whole-page figures (every search), so the outcome review can judge the page, not one search.
  if (drafts.length) {
    try {
      const totals = await pageTotals(gscWindow(28), drafts.map((d) => d.draft.pageUrl));
      for (const { draft } of drafts) {
        const t = totals.get(draft.pageUrl);
        if (t) draft.baseline = t;
      }
    } catch (err) {
      errors.push(`Page baseline fetch failed (outcomes will fall back to the lead search): ${msg(err)}`);
    }
  }

  const opportunities: LinkTargetOpportunity[] = [];
  for (const { pick, draft } of drafts) {
    const opp = linkOpportunity(pick, draft, weekIdentified, args.analyticsFor(pick.path));
    opportunities.push(opp);
    if (args.dryRun) continue;
    try {
      if (await findExistingOpportunity(payload, opp)) continue;
      await insertOpportunity(payload, opp, { runId: args.runId, docs: args.docs, status: 'pending', notes: args.notes });
    } catch (err) {
      errors.push(`Persist "${opp.query}" failed: ${msg(err)}`);
    }
  }

  return {
    opportunities,
    heldBack: plan.heldBack.map((h) => ({ query: linkTargetKey(h.path), type: 'link_target' as const, priorId: h.priorId })),
    linkBrief: {
      linksTotal: drafts.reduce((n, d) => n + d.draft.linksRequested, 0),
      averageTargetDa: averageTargetDa(drafts.map((d) => d.draft)),
      daBand: { min: settings.daMin, max: settings.daMax },
      fixFirst: plan.fixFirst,
      rivals: plan.rivals,
    },
  };
}

/** Whole-site GSC totals over a window (no dimensions: one row). */
export async function siteTotals(range: { start: string; end: string }): Promise<{ clicks: number; impressions: number } | null> {
  const [r] = await gscQuery({ startDate: range.start, endDate: range.end, rowLimit: 1 });
  return r && r.impressions > 0 ? { clicks: r.clicks, impressions: r.impressions } : null;
}

/**
 * Whole-page GSC totals (every query) for these URLs over a window, plus the
 * whole site's totals for the same window (for seasonal adjustment): two
 * requests however many pages are asked for. A page with no row or no
 * impressions is left out: no baseline is better than a zero one
 * (callers fall back to the lead query).
 */
export async function pageTotals(
  range: { start: string; end: string },
  urls: string[],
): Promise<Map<string, PageBaseline>> {
  const want = new Set(urls);
  const out = new Map<string, PageBaseline>();
  if (want.size === 0) return out;
  for (const r of await gscQueryAll({ startDate: range.start, endDate: range.end, dimensions: ['page'] })) {
    const url = r.keys?.[0];
    if (!url || !want.has(url) || !(r.impressions > 0)) continue;
    out.set(url, {
      clicks: r.clicks,
      impressions: r.impressions,
      position: Math.round(r.position * 10) / 10,
      start: range.start,
      end: range.end,
      basis: 'brief',
    });
  }
  if (out.size) {
    // Extra data for the seasonal adjustment only: on failure, keep the
    // page totals and leave `site` unset (judged on raw numbers).
    const site = await siteTotals(range).catch(() => null);
    if (site) for (const b of out.values()) b.site = site;
  }
  return out;
}

/** The 28 days of settled GSC data before a date (never later than 3 days ago). */
export function windowBefore(liveAt: Date): { start: string; end: string } {
  const settled = new Date(Date.now() - GSC_LAG_DAYS * 86_400_000);
  const end = new Date(Math.min(liveAt.getTime() - 86_400_000, settled.getTime()));
  const start = new Date(end.getTime() - 27 * 86_400_000);
  return { start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10) };
}

/** Earliest liveAt among placements (ISO strings), or null. */
export function earliestLive(placements: Array<{ liveAt?: string | null }>): string | null {
  const ds = placements.map((p) => p.liveAt).filter((x): x is string => typeof x === 'string').sort();
  return ds[0] ?? null;
}

/** A campaign from the admin button: its own Google reads, then the same brief. */
export async function runLinkCampaign(opts: {
  settings: LinkSettings;
  dryRun: boolean;
  notes?: string;
}): Promise<LinkBriefResult & { errors: string[]; gscRange: { start: string; end: string }; ga4Joined: boolean }> {
  const errors: string[] = [];
  const now = new Date();
  const payload = await getPayloadClient();
  const recent = gscWindow(28);
  const [data, site, ga4] = await Promise.all([
    loadTargetData(payload, opts.settings),
    loadSiteDocs(payload),
    isGa4Configured()
      ? fetchGa4PageEngagement(recent.start, recent.end).catch((err) => {
          errors.push(`GA4 pull failed (brief built without it): ${msg(err)}`);
          return null;
        })
      : Promise.resolve(null),
  ]);
  if ('error' in data.leads) errors.push(`Ranked on clicks, not enquiries: ${data.leads.error}`);
  const result = await runLinkBrief({
    payload,
    data,
    docs: site.docs,
    analyticsFor: (url) => (url && ga4?.get(normaliseGa4Path(url))) || null,
    settings: opts.settings,
    weekIdentified: isoWeekLabel(now),
    runId: `campaign_${now.getTime()}`,
    dryRun: opts.dryRun,
    errors,
    now,
    notes: opts.notes,
  });
  return { ...result, errors, gscRange: { start: data.from, end: data.to }, ga4Joined: ga4 !== null };
}

function linkOpportunity(
  p: LinkPick,
  draft: LinkTargetDraft,
  weekIdentified: string,
  a: PageAnalytics | null,
): LinkTargetOpportunity {
  const ga = a
    ? ` GA4: ${a.sessions} sessions, ${Math.round(a.engagementRate * 100)}% engaged${a.keyEvents ? `, ${a.keyEvents} key events` : ''}.`
    : ' GA4: no data for this page.';
  return {
    type: 'link_target',
    query: linkTargetKey(p.path),
    // Per page: this is the page's commercial value, not a search's intent.
    intent: 'commercial',
    weekIdentified,
    metrics: {
      impressions: p.impressions,
      clicks: p.clicks,
      ctr: p.impressions > 0 ? p.clicks / p.impressions : 0,
      position: Math.round(p.position * 10) / 10,
    },
    rationale:
      `Send ${draft.linksRequested} link${draft.linksRequested === 1 ? '' : 's'} at target DA ${draft.targetDa} (band ${draft.daBand.min}–${draft.daBand.max}). ` +
      p.why +
      ga,
    targetUrl: p.page,
    analytics: a,
    draftContent: draft,
  };
}

/** Plain-text brief for the agency (digest + campaign page share it). */
export function agencyBriefText(opps: LinkTargetOpportunity[], brief: LinkBriefResult['linkBrief']): string {
  if (opps.length === 0) return '';
  const head = `Backlink brief — ${brief.linksTotal} link${brief.linksTotal === 1 ? '' : 's'}${
    brief.averageTargetDa !== null ? `, average target DA ${brief.averageTargetDa}` : ''
  } (DA band ${brief.daBand.min}–${brief.daBand.max})`;
  const blocks = opps.map((o) => {
    const d = o.draftContent;
    return [
      `Page: ${d.pageUrl}`,
      `Links: ${d.linksRequested} at DA ~${d.targetDa}`,
      d.anchorPlan?.length
        ? `Anchor text: ${d.anchorPlan.map((t) => `"${t}"`).join(', ')}`
        : `Anchors: ${d.anchors.map((a) => `"${a.text}" ${a.share}%`).join(', ')}`,
      `Topic: ${d.queries.slice(0, 3).map((q) => q.query).join(', ')}`,
    ].join('\n');
  });
  return `${head}\n\n${blocks.join('\n\n')}`;
}
