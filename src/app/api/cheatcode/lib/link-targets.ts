/**
 * Link targets — the monthly brief for the external backlink agency.
 *
 * The agency builds the links and owns their Domain Authority. Cheatcode's
 * job is to say WHICH of our pages the links should point at, how many each,
 * the DA to aim for (inside the band set in Cheatcode settings), and the
 * anchor text — all derived from GSC/GA4 numbers, no model call, so nothing
 * here is invented.
 *
 * A page qualifies when it is already in contention but not winning:
 *   - it is the primary page for queries at position 4–20 (page 1 bottom
 *     to page 2 — where authority moves rank), each with ≥10 impressions
 *     and ≥30 across the page;
 *   - the query is NOT split across several of our URLs (links into a
 *     cannibalised query feed the confusion; fix ownership first);
 *   - it isn't a commentary post (not the business), a utility page
 *     (/contact, /privacy…), and the query isn't a brand search;
 *   - GA4 doesn't show visitors bouncing off it (≥10 sessions and under
 *     35% engaged): more traffic to a page that loses people is wasted
 *     spend, so those are reported as "fix the page first" instead.
 */

import type { GscRowPlus, LinkTargetDraft, PageAnalytics } from './types';

export type LinkSettings = {
  daMin: number;
  daMax: number;
  linksPerMonth: number;
  maxLinkPages: number;
};

export const DEFAULT_LINK_SETTINGS: LinkSettings = {
  daMin: 30,
  daMax: 40,
  linksPerMonth: 10,
  maxLinkPages: 3,
};

/** Clamp/repair whatever the admin global holds into a usable band. */
export function normaliseLinkSettings(raw: Partial<Record<keyof LinkSettings, unknown>> | null | undefined): LinkSettings {
  const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  let daMin = Math.max(0, Math.min(100, num(raw?.daMin, DEFAULT_LINK_SETTINGS.daMin)));
  let daMax = Math.max(0, Math.min(100, num(raw?.daMax, DEFAULT_LINK_SETTINGS.daMax)));
  if (daMin > daMax) [daMin, daMax] = [daMax, daMin];
  return {
    daMin,
    daMax,
    linksPerMonth: Math.max(0, Math.round(num(raw?.linksPerMonth, DEFAULT_LINK_SETTINGS.linksPerMonth))),
    maxLinkPages: Math.max(1, Math.min(10, Math.round(num(raw?.maxLinkPages, DEFAULT_LINK_SETTINGS.maxLinkPages)))),
  };
}

const MIN_POSITION = 3.5; // rounds to 4: positions 1–3 already get the clicks
const MAX_POSITION = 20;
/** A query counts toward a page at ≥10 impressions; the page needs ≥30 in total. */
const MIN_QUERY_IMPRESSIONS = 10;
const MIN_IMPRESSIONS = 30;
/** GA4 gate: below this engagement rate, with enough sessions to judge, fix the page first. */
const LOW_ENGAGEMENT_RATE = 0.35;
const MIN_SESSIONS_TO_JUDGE = 10;

const BRAND_ANCHOR = 'Hampshire Paddock Management';

/**
 * Brand/navigational searches: people looking for us (or Tom's other
 * ventures) by name. Links don't win those, and in Nov 2026 they put
 * /contact ("emmerdale agriculture") at the top of the brief.
 */
const BRAND_QUERY = /\b(emmerdale|hampshire paddock management|hpm|lumenira|clickasnap|videscape|oswald)\b/i;

/** Pages that never deserve a paid link: they rank for brand, not topics. */
const UTILITY_PATH = /^\/(contact|privacy|privacy-policy|terms|cookies|cookie-policy|thank-you|thanks|admin|api)(\/|$)/i;

export function isBrandQuery(q: string): boolean {
  return BRAND_QUERY.test(q);
}

export type LinkCandidate = {
  page: string;
  path: string;
  /** Opportunity key: link targets are per page, so the cooldown is per page. */
  key: string;
  queries: Array<{ query: string; impressions: number; clicks: number; position: number }>;
  impressions: number;
  clicks: number;
  /** Impression-weighted position across the qualifying queries. */
  position: number;
  score: number;
  analytics: PageAnalytics | null;
};

export function linkTargetKey(path: string): string {
  return `links → ${path}`;
}

function pathOf(url: string): string {
  try {
    const p = new URL(url).pathname;
    return p.length > 1 ? p.replace(/\/+$/, '') : p;
  } catch {
    return url;
  }
}

/**
 * Rank every page that qualifies, best first. Pages GA4 says lose their
 * visitors come back separately so the digest can say why they were skipped.
 */
export function rankLinkCandidates(
  rows: GscRowPlus[],
  opts: {
    isExcludedPage: (url: string) => boolean;
    isExcludedQuery: (query: string) => boolean;
    analyticsFor: (url: string) => PageAnalytics | null;
  },
): { ranked: LinkCandidate[]; lowEngagement: LinkCandidate[] } {
  const byPage = new Map<string, LinkCandidate>();
  for (const r of rows) {
    if (!r.page) continue;
    if (r.position < MIN_POSITION || r.position > MAX_POSITION) continue;
    if (r.impressions < MIN_QUERY_IMPRESSIONS) continue;
    if (r.otherPages?.length) continue; // split query — ownership first
    if (opts.isExcludedQuery(r.query) || opts.isExcludedPage(r.page)) continue;
    if (isBrandQuery(r.query)) continue;
    const path = pathOf(r.page);
    if (UTILITY_PATH.test(path)) continue;
    const c =
      byPage.get(r.page) ??
      ({
        page: r.page,
        path,
        key: linkTargetKey(path),
        queries: [],
        impressions: 0,
        clicks: 0,
        position: 0,
        score: 0,
        analytics: null,
      } satisfies LinkCandidate);
    c.queries.push({ query: r.query, impressions: r.impressions, clicks: r.clicks, position: r.position });
    // Payoff: demand × how close to the top it already sits (pos 4 ≈ 1, pos 20 ≈ 0.06).
    c.score += r.impressions * ((MAX_POSITION + 1 - r.position) / (MAX_POSITION + 1 - 4));
    byPage.set(r.page, c);
  }

  const ranked: LinkCandidate[] = [];
  const lowEngagement: LinkCandidate[] = [];
  for (const c of byPage.values()) {
    if (c.queries.reduce((s, q) => s + q.impressions, 0) < MIN_IMPRESSIONS) continue;
    c.queries.sort((a, b) => b.impressions - a.impressions);
    c.impressions = c.queries.reduce((s, q) => s + q.impressions, 0);
    c.clicks = c.queries.reduce((s, q) => s + q.clicks, 0);
    c.position = c.queries.reduce((s, q) => s + q.position * q.impressions, 0) / Math.max(c.impressions, 1);
    c.analytics = opts.analyticsFor(c.page);
    const a = c.analytics;
    if (a && a.sessions >= MIN_SESSIONS_TO_JUDGE && a.engagementRate < LOW_ENGAGEMENT_RATE) {
      lowEngagement.push(c);
    } else {
      ranked.push(c);
    }
  }
  ranked.sort((a, b) => b.score - a.score);
  lowEngagement.sort((a, b) => b.score - a.score);
  return { ranked, lowEngagement };
}

/**
 * Where in the DA band a page's links should sit, 0 (easy) → 1 (hard):
 * 60% how far down it ranks (pos 4 → 0, pos 20 → 1), 40% how much demand
 * it competes for (30 imp → 0, 900+ imp → 1, log scale).
 */
export function difficulty(position: number, impressions: number): number {
  const clamp = (x: number) => Math.max(0, Math.min(1, x));
  const rank = clamp((position - 4) / (MAX_POSITION - 4));
  const demand = clamp(Math.log(Math.max(impressions, 1) / MIN_IMPRESSIONS) / Math.log(30));
  return 0.6 * rank + 0.4 * demand;
}

export function targetDaFor(c: Pick<LinkCandidate, 'position' | 'impressions'>, s: LinkSettings): number {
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

/**
 * Words that make a search phrase read as a sentence or question rather than
 * link text ("harrowing is harming this ground", "what is harrowing"). A
 * link with that anchor looks unnatural on the linking page.
 */
const SENTENCE_WORDS = new Set([
  'is', 'are', 'was', 'were', 'be', 'this', 'that', 'these', 'those', 'my', 'your', 'our', 'i', 'we', 'you', 'it', 'me',
  'do', 'does', 'did', 'can', 'should', 'will', 'would', 'why', 'how', 'what', 'when', 'where', 'who', 'which',
]);
/** Filler that carries no topic, so it never needs corroborating. */
const FILLER_WORDS = new Set(['a', 'an', 'the', 'to', 'for', 'of', 'in', 'on', 'and', 'or', 'with', 'near', 'uk']);
/**
 * Words allowed in an anchor without corroboration: the service area and
 * generic commercial modifiers ("… contractors", "… services").
 */
const FREE_WORDS = new Set([
  'hampshire', 'wiltshire', 'berkshire', 'sussex', 'dorset', 'surrey',
  // The business's own subject: never a stray word on this site.
  'paddock', 'paddocks', 'field', 'fields', 'grass', 'grassland', 'pasture', 'pastures', 'land', 'grazing',
  'horse', 'horses', 'equestrian', 'equine', 'management', 'maintenance', 'care',
  // Service vocabulary (stems match plurals/-ing forms). NOT 'wood': the wood
  // chipping page gets it from its slug, and elsewhere it's usually a place
  // (Paddock Wood, Kent).
  'mole', 'plough', 'ploughing', 'pipe', 'laying', 'drain', 'drainage', 'ditch', 'harrow', 'harrowing', 'topping',
  'flail', 'flailing', 'mow', 'mowing', 'rotavate', 'rotavating', 'rotovating', 'seed', 'seeding', 'overseeding',
  'weed', 'weeds', 'spray', 'spraying', 'fertiliser', 'lime', 'rolling', 'stone', 'burying', 'hedge', 'cutting',
  'chipping', 'clearance', 'manure', 'sweeping',
  'service', 'services', 'contractor', 'contractors', 'company', 'companies', 'hire', 'cost', 'costs', 'price', 'prices',
]);
const MAX_ANCHOR_WORDS = 5;


/**
 * Light stem: drop a plural/-ing/-age/-ed ending and a final -e, keeping
 * short words whole. "drainage"→"drain", "mosses"→"moss", "weeds"→"weed",
 * "rotavating"→"rotavat". Enough to match a word to its slug/query
 * siblings; not a linguistic stemmer.
 */
const stem = (w: string) => {
  let x = w;
  if (/(sses|ches|shes|xes)$/.test(x)) x = x.slice(0, -2); // mosses→moss, ditches→ditch
  else if (/[^sui]s$/.test(x) && x.length > 3) x = x.slice(0, -1); // weeds→weed; not moss/grass/plus
  else if (/(ing|age)$/.test(x) && x.length >= 7) x = x.slice(0, -3); // drainage→drain; not spring/manage
  else if (/ed$/.test(x) && x.length >= 6) x = x.slice(0, -2);
  // Final -e, so rotavate/rotavat(ing) and horse/hors(es) meet. No
  // truncation: a 5-letter cut matched hedgehog to hedge(-cutting).
  if (x.length > 4 && x.endsWith('e')) x = x.slice(0, -1);
  return x;
};

/**
 * Exact vocabulary match, allowing only regular inflections of a listed word
 * (paddocks, mowing, ditches). Deliberately NOT a 5-letter stem match: that
 * let unrelated words through, including towns (Chippenham ~ chipping,
 * Hampstead ~ hampshire).
 */
const isFree = (w: string) => {
  if (FREE_WORDS.has(w)) return true;
  const bases = [w.replace(/es$/, ''), w.replace(/s$/, ''), w.replace(/ing$/, ''), w.replace(/ing$/, 'e')];
  return bases.some((b) => b !== w && FREE_WORDS.has(b));
};
const words = (t: string) => t.toLowerCase().match(/[a-z0-9]+/g) ?? [];
/** Order-, plural- and filler-insensitive identity: variants of one phrase share it. */
const bagOf = (t: string) =>
  words(t)
    .filter((w) => !FILLER_WORDS.has(w))
    .map(stem)
    .sort()
    .join(' ');

/**
 * Can this search phrase be link text? Rejects sentence-like phrases, long
 * ones, and any with a topic word nothing else about the page backs up — the
 * page's slug or another of its queries. That last rule is what catches
 * "blocked drain paddock wood": "wood" is Paddock Wood, a town in Kent, and
 * appears nowhere else on a drainage page. Rejected phrases still count
 * for targeting; they just aren't used as anchors.
 */
export function usableAnchor(query: string, c: Pick<LinkCandidate, 'path' | 'queries'>): boolean {
  const ws = words(query);
  if (ws.length === 0 || ws.length > MAX_ANCHOR_WORDS) return false;
  if (ws.some((w) => SENTENCE_WORDS.has(w))) return false;
  const support = new Set<string>(words(c.path.replace(/[-/]/g, ' ')).map(stem));
  const self = new Set(bagOf(query).split(' ').filter(Boolean));
  for (const q of c.queries) {
    // A variant of the phrase itself can't vouch for it: same words reordered
    // or pluralised, or one word added/dropped ("blocked drains paddock wood",
    // "… paddock wood kent"). Skip any query sharing at least half the
    // smaller phrase's words.
    const other = bagOf(q.query).split(' ').filter(Boolean);
    const shared = other.filter((x) => self.has(x)).length;
    if (shared > 0 && shared * 2 >= Math.min(self.size, other.length)) continue;
    for (const w of words(q.query)) support.add(stem(w));
  }
  return ws.every((w) => FILLER_WORDS.has(w) || isFree(w) || support.has(stem(w)));
}

/**
 * Anchor mix. Mostly branded/URL so the profile stays natural; one exact
 * match on the best usable query and partials on the next ones. Shares are
 * percentages of this page's links and sum to 100. When no query is usable
 * as link text, the mix is branded + URL only (the Backlinks panel says so).
 * Outcomes judge the whole page (draft.baseline), not any one query.
 */
export function anchorsFor(c: LinkCandidate): LinkTargetDraft['anchors'] {
  const usable = c.queries.map((q) => q.query).filter((q) => usableAnchor(q, c));
  const lead = usable[0];
  // Skip variants of an anchor already used: word order ("pipe laying mole
  // plough" vs "mole plough pipe laying"), plurals and filler ("harrowing a
  // field" vs "harrowing fields") — the same anchor to Google.
  const bag = bagOf;
  const seen = new Set(lead ? [bag(lead)] : []);
  const partials: string[] = [];
  for (const q of usable.slice(1)) {
    if (partials.length >= 2) break;
    if (seen.has(bag(q))) continue;
    seen.add(bag(q));
    partials.push(q);
  }
  const anchors: LinkTargetDraft['anchors'] = [];
  if (lead) anchors.push({ text: lead, kind: 'exact', share: 20 });
  if (partials.length) {
    const each = Math.floor(20 / partials.length);
    partials.forEach((p) => anchors.push({ text: p, kind: 'partial', share: each }));
  }
  const used = anchors.reduce((s, a) => s + a.share, 0);
  const url = 20;
  anchors.push({ text: BRAND_ANCHOR, kind: 'branded', share: 100 - used - url });
  anchors.push({ text: `hampshirepaddockmanagement.com${c.path === '/' ? '' : c.path}`, kind: 'url', share: url });
  return anchors;
}

/**
 * One anchor per link. The mix's shares are spread over a 10-slot cycle
 * (Sainte-Laguë order, so the big shares interleave rather than bunch),
 * and each month starts where the previous one would have stopped. At one
 * link a month the agency gets a single anchor, and over ten months the
 * anchors still add up to the mix.
 */
export function anchorPlan(
  anchors: LinkTargetDraft['anchors'],
  links: number,
  now: Date = new Date(),
): string[] {
  if (anchors.length === 0 || links <= 0) return [];
  const picked = anchors.map(() => 0);
  const cycle: string[] = [];
  for (let slot = 0; slot < 10; slot++) {
    let best = 0;
    for (let i = 1; i < anchors.length; i++) {
      if (anchors[i].share / (2 * picked[i] + 1) > anchors[best].share / (2 * picked[best] + 1)) best = i;
    }
    picked[best]++;
    cycle.push(anchors[best].text);
  }
  const monthIndex = now.getUTCFullYear() * 12 + now.getUTCMonth();
  const start = (monthIndex * links) % cycle.length;
  return Array.from({ length: links }, (_, k) => cycle[(start + k) % cycle.length]);
}

export function buildLinkDraft(c: LinkCandidate, links: number, s: LinkSettings, now: Date = new Date()): LinkTargetDraft {
  const anchors = anchorsFor(c);
  return {
    pageUrl: c.page,
    // Label only: outcomes judge the whole page against `baseline`.
    // Picked from the stored 8 so the digest can show this row's stats.
    leadQuery: c.queries.slice(0, 8).find((q) => usableAnchor(q.query, c))?.query ?? c.queries[0]?.query ?? '',
    queries: c.queries.slice(0, 8),
    linksRequested: links,
    targetDa: targetDaFor(c, s),
    daBand: { min: s.daMin, max: s.daMax },
    anchors,
    anchorPlan: anchorPlan(anchors, links, now),
  };
}

/** Links-weighted average target DA; null when no links were requested. */
export function averageTargetDa(drafts: Array<Pick<LinkTargetDraft, 'linksRequested' | 'targetDa'>>): number | null {
  const links = drafts.reduce((s, d) => s + d.linksRequested, 0);
  if (links === 0) return null;
  return Math.round((drafts.reduce((s, d) => s + d.targetDa * d.linksRequested, 0) / links) * 10) / 10;
}
