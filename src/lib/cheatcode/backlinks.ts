/**
 * Backlink targets: which pages a link-building campaign should point at,
 * and with what anchor text, from Search Console alone.
 *
 * A link helps most where a page already ranks for something but sits below
 * the clicks: positions 3–40. Each search's gain is the clicks a quarter it
 * would add at position 3 (impressions × the CTR difference), and pages are
 * weighted by the chance links get it there (reachAt): a search at 8 is a
 * few links from the top three, one at 35 is a campaign. Where Google
 * Analytics can be read, those likely clicks are turned into likely leads
 * with the lead rate of searchers landing on that page (leadRater), and pages
 * are ranked on leads: a service page that turns one visit in twenty into
 * an enquiry beats an article that has never produced one. Brand searches are left
 * out: links don't change those.
 *
 * Anchors follow the usual safe mix: mostly brand and bare URL, some partial
 * match, and the exact phrase rarely, because a profile of exact-match
 * anchors is what Google's link-spam systems look for.
 */

import { usableAnchor } from './anchorText';
import {
  BRAND_NAME,
  HOME_AREA,
  HOME_GOAL_SEARCHES,
  HOME_LINK_SHARE,
  PLACES,
  PRIVATE_PATHS,
  pageType,
  whoLinks,
  type PageType,
} from './config';
import { isBrandQuery } from './triage';

export type QueryPageRow = { page: string; query: string; impressions: number; clicks: number; position: number };

/** Search Console rows queried by ['page', 'query'], as QueryPageRows. */
export function gscPageQueryRows(
  rows: { keys?: string[]; impressions: number; clicks: number; position: number }[],
): QueryPageRow[] {
  return rows.flatMap((r) =>
    r.keys && r.keys.length === 2
      ? [{ page: r.keys[0], query: r.keys[1], impressions: r.impressions, clicks: r.clicks, position: r.position }]
      : [],
  );
}

export type AnchorKind = 'exact' | 'partial' | 'brand' | 'url';
export type Anchor = { kind: AnchorKind; text: string; share: string };

export type BacklinkTarget = {
  page: string;
  path: string;
  impressions: number;
  clicks: number;
  position: number;
  /** Extra clicks over the period if the page averaged position 3. */
  gain: number;
  /** The gain weighted by the chance of getting there. */
  likely: number;
  /** Leads from those likely clicks, when lead rates are known: what the ranking uses then. */
  leads: number | null;
  lead: LeadRate | null;
  topQueries: { query: string; impressions: number; clicks: number; position: number }[];
  anchors: Anchor[];
  whoLinks: string;
  /** Another page of ours that Google places well above this one for its main search. */
  rival: { path: string; query: string; position: number } | null;
};

/** CTR by position, extended past 5 so page-two rankings get a small value. */
export function ctrAt(position: number): number {
  const p = Math.max(1, Math.round(position));
  const top: Record<number, number> = { 1: 0.28, 2: 0.15, 3: 0.1, 4: 0.07, 5: 0.05, 6: 0.04, 7: 0.03, 8: 0.025, 9: 0.02, 10: 0.018 };
  if (top[p] !== undefined) return top[p];
  if (p <= 20) return 0.01;
  if (p <= 30) return 0.004;
  return 0.002;
}

const TARGET_POSITION = 3;
const MIN_POSITION = 3;
const MAX_POSITION = 40;
const MIN_IMPRESSIONS = 20;

/**
 * Rough chance that a modest run of earned links lifts a search from this
 * position into the top three: nearly 9 in 10 up to 6, a coin toss at 11,
 * under 1 in 5 at 20, 1 in 20 at 40. A judgement, not a fit: it
 * only has to order pages sensibly.
 */
export function reachAt(position: number): number {
  const d = Math.max(0, position - TARGET_POSITION) / 8;
  return 1 / (1 + d * d);
}

// Words a phrase must not start or end on, so "for paddock topping" and
// "paddock topping near" collapse to "paddock topping".
const EDGE_STOP = new Set(
  'a an and the of for in on to me my how much is are what which who uk best cheap local services service company companies meaning definition'.split(' '),
);
// No phrase runs across these: what follows is a town ("near warboys").
const BREAK = new Set(['near', 'around', 'nearby']);

/**
 * The phrases that run through a page's searches, weighted by impressions
 * and by how many different searches use them. `avoid` drops any phrase
 * naming the page's own county (it is added back in the partial anchor).
 */
export function corePhrases(
  queries: { query: string; impressions: number }[],
  count = 2,
  avoid: string[] = [],
  minSeenOverride?: number,
): string[] {
  const score = new Map<string, number>();
  const seen = new Map<string, number>();
  const whole = new Set<string>();
  const banned = avoid.map((w) => w.toLowerCase());
  for (const { query, impressions } of queries) {
    const words = query.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean);
    whole.add(words.join(' '));
    const mine = new Set<string>();
    for (let n = 2; n <= 5; n++) {
      for (let i = 0; i + n <= words.length; i++) {
        const gram = words.slice(i, i + n);
        if (EDGE_STOP.has(gram[0]) || EDGE_STOP.has(gram[n - 1])) continue;
        if (gram.some((w) => BREAK.has(w))) continue;
        const text = gram.join(' ');
        if (banned.some((b) => text.includes(b))) continue;
        mine.add(text);
      }
    }
    for (const g of mine) {
      score.set(g, (score.get(g) ?? 0) + impressions);
      seen.set(g, (seen.get(g) ?? 0) + 1);
    }
  }
  // A phrase in one search only is that search, not a theme; allow it only
  // when the page has a single search.
  const minSeen = minSeenOverride ?? (queries.length > 1 ? 2 : 1);
  // A whole search is a natural phrase; a piece of one may not be.
  const weight = (g: string) => (score.get(g) ?? 0) * Math.sqrt(seen.get(g) ?? 1) * (whole.has(g) ? 1.5 : 1);
  const contains = (h: string, g: string) => h !== g && ` ${h} `.includes(` ${g} `);
  const keys = [...score.keys()];
  const ranked = keys
    .filter((g) => (seen.get(g) ?? 0) >= minSeen)
    // Never seen outside a longer phrase ("cutting prices" only ever inside
    // "hedge cutting prices"): the longer one is the phrase.
    .filter((g) => !keys.some((h) => contains(h, g) && (seen.get(h) ?? 0) >= (seen.get(g) ?? 0)))
    .sort((a, b) => weight(b) - weight(a) || b.split(' ').length - a.split(' ').length);
  const out: string[] = [];
  for (const g of ranked) {
    if (out.length >= count) break;
    if (out.some((o) => o.includes(g) || g.includes(o))) continue;
    // Prefer the longest phrase used nearly as much ("agricultural hedge
    // cutting" over "hedge cutting", "hedge cutting prices" over "cutting
    // prices"); skip ones that only restate a phrase already chosen.
    const longer = ranked
      .filter((h) => h !== g && h.includes(g) && (score.get(h) ?? 0) >= (score.get(g) ?? 0) * 0.8)
      .filter((h) => !out.some((o) => o.includes(h) || h.includes(o)))
      .sort((a, b) => b.split(' ').length - a.split(' ').length)[0];
    const pick = longer ?? g;
    if (out.some((o) => o.includes(pick) || pick.includes(o))) continue;
    out.push(pick);
  }
  // Every search is its own: take the best pieces of them instead.
  if (out.length === 0 && minSeen > 1) return corePhrases(queries, count, avoid, 1);
  if (out.length === 0 && queries[0]) out.push(queries[0].query.toLowerCase());
  return out;
}

/** A title cut to an anchor: up to its first colon or question mark. */
export function titleAnchor(title: string): string {
  return title.split(/[:?|·–—]/)[0].trim();
}

/** Most of a page's links each risky kind may hold. The rest say the brand or the bare address. */
export type AnchorCaps = { partial: number; exact: number };
export const DEFAULT_CAPS: AnchorCaps = { partial: 1 / 4, exact: 1 / 10 };

const oneIn = (cap: number) => {
  const n = 1 / cap;
  return Number.isInteger(Math.round(n * 100) / 100) ? `1 in ${Math.round(n)}` : `${Math.round(cap * 100)}%`;
};

/**
 * The anchors for a page. The descriptive one is the page's own name where it
 * has a good one (an article's title, "<service> in Hampshire"), since that
 * is how a person linking would naturally write it; the exact phrase comes
 * from the searches, and only one that reads as link text.
 */
export function anchorsFor(path: string, phrases: string[], siteHost: string, title?: string, caps = DEFAULT_CAPS): Anchor[] {
  const [main, second] = phrases;
  const section = path.split('/')[1];
  let partial: string | null;
  if (section === 'notes' && title) partial = titleAnchor(title);
  else if (section === 'services' && title) partial = `${titleAnchor(title).toLowerCase()} in ${HOME_AREA}`;
  else partial = main ? `${main} in ${HOME_AREA}` : null;
  if (partial && main && partial.toLowerCase() === main.toLowerCase()) partial = second ?? null;
  const out: Anchor[] = [];
  out.push({ kind: 'brand', text: BRAND_NAME, share: 'most links' });
  out.push({ kind: 'url', text: `${siteHost}${path === '/' ? '' : path}`, share: 'some' });
  if (partial && caps.partial > 0) out.push({ kind: 'partial', text: partial, share: `about ${oneIn(caps.partial)}` });
  if (main && caps.exact > 0) out.push({ kind: 'exact', text: main, share: `at most ${oneIn(caps.exact)}` });
  return out;
}

/** Search visits that landed on a page, and the leads those visits made. */
export type LandingStat = { path: string; sessions: number; leads: number };

export type LeadRate = {
  rate: number;
  /** 'page' once the page's own visits outweigh its type's rate, else 'type'. */
  basis: 'page' | 'type';
  type: PageType;
  sessions: number;
  leads: number;
};

// Pseudo-visits each rate borrows from the level above it: a type from the
// site's overall rate, a page from its type's. With few leads (tens a
// quarter) a page's own 0 of 12 says little, so it starts at its type's rate
// and earns its own as visits come in; a type with no leads yet still gets a
// small rate rather than none.
const TYPE_PRIOR_SESSIONS = 50;
const PAGE_PRIOR_SESSIONS = 30;

/** A landing path as GA4 gives it, made comparable with a Search Console path. */
export function normalisePath(p: string): string {
  const path = p.split(/[?#]/)[0] || '/';
  return path.length > 1 ? path.replace(/\/+$/, '') : path;
}

/**
 * Lead rate per page from search landings (GA4, organic sessions and the
 * leads made in them), shrunk towards the page's type and the type towards
 * the whole site. Pure.
 */
export function leadRater(stats: LandingStat[]): (path: string) => LeadRate {
  const byPath = new Map<string, { sessions: number; leads: number }>();
  for (const s of stats) {
    const p = normalisePath(s.path);
    const cur = byPath.get(p) ?? { sessions: 0, leads: 0 };
    byPath.set(p, { sessions: cur.sessions + s.sessions, leads: cur.leads + s.leads });
  }
  const byType = new Map<PageType, { sessions: number; leads: number }>();
  let sessions = 0;
  let leads = 0;
  for (const [p, v] of byPath) {
    const t = pageType(p);
    const cur = byType.get(t) ?? { sessions: 0, leads: 0 };
    byType.set(t, { sessions: cur.sessions + v.sessions, leads: cur.leads + v.leads });
    sessions += v.sessions;
    leads += v.leads;
  }
  const overall = sessions > 0 ? leads / sessions : 0;
  const typeRate = (t: PageType) => {
    const v = byType.get(t) ?? { sessions: 0, leads: 0 };
    return (v.leads + TYPE_PRIOR_SESSIONS * overall) / (v.sessions + TYPE_PRIOR_SESSIONS);
  };
  return (path) => {
    const p = normalisePath(path);
    const type = pageType(p);
    const own = byPath.get(p) ?? { sessions: 0, leads: 0 };
    const rate = (own.leads + PAGE_PRIOR_SESSIONS * typeRate(type)) / (own.sessions + PAGE_PRIOR_SESSIONS);
    return { rate, basis: own.sessions >= PAGE_PRIOR_SESSIONS ? 'page' : 'type', type, sessions: own.sessions, leads: own.leads };
  };
}

/** Non-brand Search Console rows grouped by page path. */
function byPagePath(rows: QueryPageRow[]): Map<string, { page: string; list: QueryPageRow[] }> {
  const out = new Map<string, { page: string; list: QueryPageRow[] }>();
  for (const r of rows) {
    if (isBrandQuery(r.query)) continue;
    let path: string;
    try {
      path = new URL(r.page).pathname;
    } catch {
      continue;
    }
    const cur = out.get(path) ?? { page: r.page, list: [] };
    cur.list.push(r);
    out.set(path, cur);
  }
  return out;
}

export type PagePosition = {
  path: string;
  impressions: number;
  clicks: number;
  /** Impression-weighted over the page's non-brand searches. */
  position: number;
  queries: { query: string; impressions: number; clicks: number; position: number }[];
};

/**
 * Every page's non-brand totals and position, for the weekly snapshot. Paths
 * in `always` are kept however rarely they were shown. Pure.
 */
export function pagePositions(
  rows: QueryPageRow[],
  { minImpressions = 10, topQueries = 10, always = [] as string[] } = {},
): PagePosition[] {
  const out: PagePosition[] = [];
  for (const [path, { list }] of byPagePath(rows)) {
    const impressions = list.reduce((n, r) => n + r.impressions, 0);
    if (impressions === 0 || (impressions < minImpressions && !always.includes(path))) continue;
    out.push({
      path,
      impressions,
      clicks: list.reduce((n, r) => n + r.clicks, 0),
      position: list.reduce((n, r) => n + r.position * r.impressions, 0) / impressions,
      queries: [...list]
        .sort((a, b) => b.impressions - a.impressions)
        .slice(0, topQueries)
        .map((r) => ({ query: r.query, impressions: r.impressions, clicks: r.clicks, position: Math.round(r.position * 10) / 10 })),
    });
  }
  return out.sort((a, b) => b.impressions - a.impressions);
}

// A page competes when it is shown at least a quarter as often for the same
// search, and sits this many places higher.
const RIVAL_SHARE = 1 / 4;
const RIVAL_LEAD = 5;

/**
 * Our own page that beats this one for its main search, if any. Links to the
 * lower page would push against the higher one: choose between them first.
 */
function rivalOf(path: string, top: QueryPageRow | undefined, pages: Map<string, { list: QueryPageRow[] }>): BacklinkTarget['rival'] {
  if (!top) return null;
  let best: BacklinkTarget['rival'] = null;
  for (const [other, { list }] of pages) {
    if (other === path) continue;
    const r = list.find((x) => x.query === top.query);
    if (!r || r.impressions < top.impressions * RIVAL_SHARE || r.position > top.position - RIVAL_LEAD) continue;
    if (!best || r.position < best.position) best = { path: other, query: top.query, position: r.position };
  }
  return best;
}

/** Rank the pages worth building links to. Pure: GSC rows in, targets out. */
export function backlinkTargets(
  rows: QueryPageRow[],
  {
    siteHost,
    limit = 15,
    titleOf,
    leadRateOf,
    exclude,
    caps = DEFAULT_CAPS,
  }: {
    siteHost: string;
    limit?: number;
    titleOf?: (path: string) => string | undefined;
    /** From leadRater; without it pages are ranked on likely clicks. */
    leadRateOf?: (path: string) => LeadRate;
    /** Pages of ours that aren't for the business: never worth a link. */
    exclude?: (path: string) => boolean;
    caps?: AnchorCaps;
  },
): BacklinkTarget[] {
  const byPage = new Map<string, QueryPageRow[]>();
  const pages = byPagePath(rows);
  for (const { page, list } of pages.values()) byPage.set(page, list);
  const targets: BacklinkTarget[] = [];
  for (const [page, list] of byPage) {
    let path: string;
    try {
      path = new URL(page).pathname;
    } catch {
      continue;
    }
    if (path === '/' || PRIVATE_PATHS.test(path) || exclude?.(path)) continue;
    const impressions = list.reduce((n, r) => n + r.impressions, 0);
    if (impressions < MIN_IMPRESSIONS) continue;
    const clicks = list.reduce((n, r) => n + r.clicks, 0);
    const position = list.reduce((n, r) => n + r.position * r.impressions, 0) / impressions;
    if (position < MIN_POSITION || position > MAX_POSITION) continue;
    // Gain per search, so one page's long tail at position 30 does not look
    // as close as a head term at 8.
    const gainOf = (r: QueryPageRow) => r.impressions * Math.max(0, ctrAt(TARGET_POSITION) - ctrAt(r.position));
    const gain = list.reduce((n, r) => n + gainOf(r), 0);
    const likely = list.reduce((n, r) => n + gainOf(r) * reachAt(r.position), 0);
    const sorted = [...list].sort((a, b) => b.impressions - a.impressions);
    const phrases = corePhrases(sorted, 4, PLACES)
      .filter((p) => usableAnchor(p, { path, queries: sorted }))
      .slice(0, 2);
    const lead = leadRateOf?.(path) ?? null;
    targets.push({
      page,
      path,
      impressions,
      clicks,
      position,
      gain,
      likely,
      leads: lead ? likely * lead.rate : null,
      lead,
      topQueries: sorted.slice(0, 4).map((r) => ({ query: r.query, impressions: r.impressions, clicks: r.clicks, position: r.position })),
      anchors: anchorsFor(path, phrases, siteHost, titleOf?.(path), caps),
      whoLinks: whoLinks(path),
      rival: rivalOf(path, sorted[0], pages),
    });
  }
  return targets.sort((a, b) => (b.leads ?? 0) - (a.leads ?? 0) || b.likely - a.likely || b.gain - a.gain).slice(0, limit);
}

export type GoalPosition = {
  query: string;
  impressions: number;
  clicks: number;
  /** Null when Search Console has no record of the home page for this search. */
  position: number | null;
  /** Our other page shown most for the same search: one lucky showing at 3 says little. */
  other: { path: string; position: number; impressions: number } | null;
};

/** Where the home page stands for each goal search. Pure. */
export function homeGoalPositions(rows: QueryPageRow[]): GoalPosition[] {
  const pages = [...byPagePath(rows)];
  return HOME_GOAL_SEARCHES.map((query: string) => {
    let home = { impressions: 0, clicks: 0, position: null as number | null };
    let other: GoalPosition['other'] = null;
    for (const [path, { list }] of pages) {
      const mine = list.filter((r) => r.query.trim().toLowerCase() === query);
      const impressions = mine.reduce((n, r) => n + r.impressions, 0);
      if (impressions === 0) continue;
      const position = mine.reduce((n, r) => n + r.position * r.impressions, 0) / impressions;
      if (path === '/') home = { impressions, clicks: mine.reduce((n, r) => n + r.clicks, 0), position };
      else if (!other || impressions > other.impressions) other = { path, position, impressions };
    }
    return { query, ...home, other };
  });
}

/** The home page's anchors: the main goal search is the exact phrase. */
export function homeAnchors(siteHost: string, caps = DEFAULT_CAPS): Anchor[] {
  return anchorsFor('/', [HOME_GOAL_SEARCHES[0]], siteHost, undefined, caps);
}

/** Whether the next link should go to the home page to keep its share. */
export function homeIsNext(homeLinks: number, allLinks: number): boolean {
  return homeLinks + 1 <= (allLinks + 1) * HOME_LINK_SHARE || homeLinks === 0;
}

export const HOME_PATH = '/';
export type LinkCounts = Record<AnchorKind, number>;
export const NO_LINKS: LinkCounts = { brand: 0, url: 0, partial: 0, exact: 0 };

export const totalLinks = (c: LinkCounts) => c.brand + c.url + c.partial + c.exact;

/** Whether one more link of this kind keeps it within its share. */
export function fits(kind: AnchorKind, counts: LinkCounts, caps = DEFAULT_CAPS): boolean {
  if (kind !== 'partial' && kind !== 'exact') return true;
  return counts[kind] + 1 <= (totalLinks(counts) + 1) * caps[kind] + 1e-9;
}

/**
 * The anchor the next link should use: the exact phrase once it fits its
 * share, the descriptive one once it fits its own, otherwise the brand (or
 * the bare URL when brand has twice as many). So at 1 in 10 and 1 in 4 the
 * 4th link is the first descriptive one and the 10th the first exact.
 */
export function nextAnchor(counts: LinkCounts, available: AnchorKind[], caps = DEFAULT_CAPS): AnchorKind {
  if (available.includes('exact') && fits('exact', counts, caps)) return 'exact';
  if (available.includes('partial') && fits('partial', counts, caps)) return 'partial';
  return counts.brand >= 2 * Math.max(1, counts.url) ? 'url' : 'brand';
}

/** The anchors for the next `n` links to a page, in order. */
export function planAnchors(n: number, counts: LinkCounts, anchors: Anchor[], caps = DEFAULT_CAPS): Anchor[] {
  const c = { ...counts };
  const kinds = anchors.map((a) => a.kind);
  return Array.from({ length: n }, () => {
    const kind = nextAnchor(c, kinds, caps);
    c[kind] += 1;
    return anchors.find((a) => a.kind === kind) ?? anchors[0];
  });
}
