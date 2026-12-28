/**
 * The link agency: how a month's links are shared out.
 *
 * The agency builds the links and owns their Domain Authority. Cheatcode says
 * which of our pages they should point at, how many each, the DA to aim for
 * (inside the band in Cheatcode settings) and the words to use. The pages
 * come from the same ranking as the Backlinks list (backlinks.ts); this file
 * adds what only matters when links are being bought:
 *
 *   - about half go to the home page, counting links already ordered;
 *   - a page with a brief open, or decided on in the last 120 days, waits;
 *   - a page another of ours outranks for its main search waits: decide which
 *     one owns the search first;
 *   - a page Google Analytics shows losing its visitors is "fix the page
 *     first": more traffic to it is wasted spend.
 *
 * Pure, and no model call: every number is from Google or the settings.
 */

import {
  DEFAULT_CAPS,
  HOME_PATH,
  homeIsNext,
  NO_LINKS,
  planAnchors,
  totalLinks,
  type Anchor,
  type AnchorCaps,
  type AnchorKind,
  type BacklinkTarget,
  type LinkCounts,
} from './backlinks';
import { lowEngagement, type LinkTargetDraft, type PageAnalytics } from './types';

export type LinkSettings = {
  daMin: number;
  daMax: number;
  linksPerMonth: number;
  maxLinkPages: number;
  /** Most of a page's links that may use the exact search phrase / a descriptive one, in percent. */
  exactMaxPct: number;
  partialMaxPct: number;
};

export const DEFAULT_LINK_SETTINGS: LinkSettings = {
  daMin: 30,
  daMax: 40,
  linksPerMonth: 10,
  maxLinkPages: 3,
  exactMaxPct: DEFAULT_CAPS.exact * 100,
  partialMaxPct: DEFAULT_CAPS.partial * 100,
};

/** Clamp/repair whatever the admin global holds into a usable band. */
export function normaliseLinkSettings(raw: Partial<Record<keyof LinkSettings, unknown>> | null | undefined): LinkSettings {
  const num = (k: keyof LinkSettings, lo: number, hi: number) => {
    const v = raw?.[k];
    return Math.max(lo, Math.min(hi, typeof v === 'number' && Number.isFinite(v) ? v : DEFAULT_LINK_SETTINGS[k]));
  };
  let daMin = num('daMin', 0, 100);
  let daMax = num('daMax', 0, 100);
  if (daMin > daMax) [daMin, daMax] = [daMax, daMin];
  return {
    daMin,
    daMax,
    linksPerMonth: Math.round(num('linksPerMonth', 0, 100)),
    maxLinkPages: Math.round(num('maxLinkPages', 1, 10)),
    exactMaxPct: num('exactMaxPct', 0, 50),
    partialMaxPct: num('partialMaxPct', 0, 50),
  };
}

export const capsOf = (s: LinkSettings): AnchorCaps => ({ exact: s.exactMaxPct / 100, partial: s.partialMaxPct / 100 });

/** Opportunity key: link targets are per page, so the rest between briefs is per page. */
export function linkTargetKey(path: string): string {
  return `links → ${path}`;
}

/** Why a page can't be briefed now: the earlier brief that covers it. */
export type HeldBy = (path: string) => number | null;

export type LinkPick = {
  page: string;
  path: string;
  links: number;
  impressions: number;
  clicks: number;
  position: number;
  queries: LinkTargetDraft['queries'];
  anchors: Anchor[];
  why: string;
};

export type LinkPlan = {
  picks: LinkPick[];
  heldBack: { path: string; priorId: number }[];
  fixFirst: { path: string; sessions: number; engagementRate: number }[];
  /** Another of our pages holds the search: { path, rival, query }. */
  rivals: { path: string; rival: string; query: string }[];
};

/** Share a month's links out. `counts` is every link per page, those ordered but not yet live included. */
export function planLinks(args: {
  targets: BacklinkTarget[];
  home: Omit<LinkPick, 'links' | 'why'>;
  counts: Map<string, LinkCounts>;
  heldBy: HeldBy;
  donePaths: Set<string>;
  analyticsFor: (path: string) => PageAnalytics | null;
  settings: Pick<LinkSettings, 'linksPerMonth' | 'maxLinkPages'>;
}): LinkPlan {
  const { counts, heldBy, settings } = args;
  const plan: LinkPlan = { picks: [], heldBack: [], fixFirst: [], rivals: [] };
  const links = settings.linksPerMonth;
  if (links <= 0) return plan;
  // Never more pages than links: at one link a month only one page is briefed.
  const maxPages = Math.min(settings.maxLinkPages, links);

  const homeHeld = heldBy(HOME_PATH);
  if (homeHeld) plan.heldBack.push({ path: HOME_PATH, priorId: homeHeld });

  const open: BacklinkTarget[] = [];
  for (const t of args.targets) {
    if (open.length >= maxPages) break;
    if (args.donePaths.has(t.path)) continue;
    const a = args.analyticsFor(t.path);
    if (a && lowEngagement(a)) {
      if (plan.fixFirst.length < 5) plan.fixFirst.push({ path: t.path, sessions: a.sessions, engagementRate: a.engagementRate });
      continue;
    }
    if (t.rival) {
      if (plan.rivals.length < 5) plan.rivals.push({ path: t.path, rival: t.rival.path, query: t.rival.query });
      continue;
    }
    const prior = heldBy(t.path);
    if (prior) {
      plan.heldBack.push({ path: t.path, priorId: prior });
      continue;
    }
    open.push(t);
  }

  let toHome = 0;
  if (!homeHeld) {
    const all = [...counts.values()].reduce((n, c) => n + totalLinks(c), 0);
    const home = totalLinks(counts.get(HOME_PATH) ?? NO_LINKS);
    for (let i = 0; i < links; i++) if (homeIsNext(home + toHome, all + i)) toHome++;
    if (open.length === 0) toHome = links;
    // One page only: it goes to whichever is due the next link.
    else if (maxPages === 1) toHome = homeIsNext(home, all) ? links : 0;
  }
  if (toHome > 0) {
    plan.picks.push({ ...args.home, links: toHome, why: 'About half of all links should go to the home page, and it is short of that.' });
  }
  const pages = open.slice(0, maxPages - (toHome > 0 ? 1 : 0));
  const shares = allocateLinks(pages.map((t) => t.leads ?? t.likely), links - toHome);
  pages.forEach((t, i) => {
    if (shares[i] <= 0) return;
    plan.picks.push({
      page: t.page,
      path: t.path,
      links: shares[i],
      impressions: t.impressions,
      clicks: t.clicks,
      position: t.position,
      queries: t.topQueries,
      anchors: t.anchors,
      why:
        t.leads !== null
          ? `Likely to win about ${t.leads < 10 ? t.leads.toFixed(1) : Math.round(t.leads)} more enquiries a quarter at the top of its searches.`
          : `Likely to win about ${Math.round(t.likely)} more clicks a quarter at the top of its searches.`,
    });
  });
  return plan;
}

/**
 * Where in the DA band a page's links should sit, 0 (easy) → 1 (hard):
 * 60% how far down it ranks (pos 4 → 0, pos 20 → 1), 40% how much demand
 * it competes for over 28 days (30 imp → 0, 900+ imp → 1, log scale).
 */
export function difficulty(position: number, impressions: number): number {
  const clamp = (x: number) => Math.max(0, Math.min(1, x));
  const rank = clamp((position - 4) / (20 - 4));
  const demand = clamp(Math.log(Math.max(impressions, 1) / 30) / Math.log(30));
  return 0.6 * rank + 0.4 * demand;
}

export function targetDaFor(c: { position: number; impressions: number }, s: LinkSettings): number {
  return Math.round(s.daMin + difficulty(c.position, c.impressions) * (s.daMax - s.daMin));
}

/** Split `total` links across candidates by score (largest remainder, ≥1 each). */
export function allocateLinks(scores: number[], total: number): number[] {
  if (scores.length === 0 || total <= 0) return scores.map(() => 0);
  const n = Math.min(scores.length, total);
  const out = scores.map((_, i) => (i < n ? 1 : 0));
  let left = total - n;
  if (left <= 0) return out;
  const sum = scores.slice(0, n).reduce((a, b) => a + b, 0) || 1;
  const exact = scores.slice(0, n).map((s) => (s / sum) * left);
  const floors = exact.map(Math.floor);
  floors.forEach((f, i) => (out[i] += f));
  left -= floors.reduce((a, b) => a + b, 0);
  const order = exact.map((e, i) => [e - Math.floor(e), i] as const).sort((a, b) => b[0] - a[0]);
  for (let k = 0; k < left; k++) out[order[k % order.length][1]]++;
  return out;
}

/** The names the briefs have always been stored under. */
const STORED_KIND: Record<AnchorKind, LinkTargetDraft['anchors'][number]['kind']> = {
  exact: 'exact',
  partial: 'partial',
  brand: 'branded',
  url: 'url',
};
export const anchorKindOf = (stored: LinkTargetDraft['anchors'][number]['kind']): AnchorKind => (stored === 'branded' ? 'brand' : stored);

/** The mix as percentages that add up to 100, for the brief. */
export function anchorMix(anchors: Anchor[], s: Pick<LinkSettings, 'exactMaxPct' | 'partialMaxPct'>): LinkTargetDraft['anchors'] {
  const has = (k: AnchorKind) => anchors.some((a) => a.kind === k);
  const exact = has('exact') ? Math.round(s.exactMaxPct) : 0;
  const partial = has('partial') ? Math.round(s.partialMaxPct) : 0;
  const url = Math.round((100 - exact - partial) / 3);
  const share: Record<AnchorKind, number> = { exact, partial, url, brand: 100 - exact - partial - url };
  return anchors.map((a) => ({ text: a.text, kind: STORED_KIND[a.kind], share: share[a.kind] }));
}

/** Days the ranking covers against the 28 the DA scale was set on. */
const DEMAND_SCALE = 28 / 90;

export function buildLinkDraft(p: LinkPick, counts: LinkCounts, s: LinkSettings): LinkTargetDraft {
  return {
    pageUrl: p.page,
    leadQuery: p.queries[0]?.query ?? '',
    queries: p.queries.slice(0, 8),
    linksRequested: p.links,
    targetDa: targetDaFor({ position: p.position, impressions: p.impressions * DEMAND_SCALE }, s),
    daBand: { min: s.daMin, max: s.daMax },
    anchors: anchorMix(p.anchors, s),
    anchorPlan: planAnchors(p.links, counts, p.anchors, capsOf(s)).map((a) => a.text),
  };
}

/** Links-weighted average target DA; null when no links were requested. */
export function averageTargetDa(drafts: Array<Pick<LinkTargetDraft, 'linksRequested' | 'targetDa'>>): number | null {
  const links = drafts.reduce((s, d) => s + d.linksRequested, 0);
  if (links === 0) return null;
  return Math.round((drafts.reduce((s, d) => s + d.targetDa * d.linksRequested, 0) / links) * 10) / 10;
}
