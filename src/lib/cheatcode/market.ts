/**
 * Cheatcode's outside data: reading DataForSEO's answers and choosing what is
 * worth showing. Pure; the calls and the tables are in market.server.ts.
 */

import { DOMAIN, NOT_OURS, SISTER_DOMAINS, TRADE } from './config';
import { isBrandQuery } from './triage';

/** DataForSEO takes 20; each one also costs a keyword call. */
export const MAX_COMPETITORS = 10;

export type Prospect = { domain: string; rank: number; spam: number | null; links_to: string[] };
export type Gap = {
  keyword: string;
  volume: number;
  difficulty: number | null;
  competitor: string;
  competitor_position: number | null;
  competitor_url: string | null;
};

/** "https://www.Example.co.uk/page" → "example.co.uk"; null if it isn't a domain. */
export function cleanDomain(input: string): string | null {
  const host = input
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/[/?#].*$/, '')
    .replace(/^www\./, '');
  return /^[a-z0-9][a-z0-9.-]{1,98}\.[a-z]{2,}$/.test(host) && !host.includes('..') ? host : null;
}

const isOrUnder = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);
export const isOurs = (host: string) => [DOMAIN, ...SISTER_DOMAINS].some((d) => isOrUnder(host, d));

/** Anyone can put a link here, or nobody can ask for one: not a site to approach. */
const PLATFORMS = [
  'facebook.com', 'instagram.com', 'x.com', 'twitter.com', 't.co', 'linkedin.com', 'youtube.com', 'youtu.be', 'pinterest.com',
  'pinterest.co.uk', 'tiktok.com', 'reddit.com', 'google.com', 'google.co.uk', 'bing.com', 'yahoo.com', 'wikipedia.org',
  'wikimedia.org', 'blogspot.com', 'wordpress.com', 'tumblr.com', 'medium.com', 'weebly.com', 'wixsite.com', 'amazonaws.com',
  'cloudfront.net', 'github.io', 'vercel.app', 'pages.dev', 'netlify.app', 'web.app', 'archive.org', 'bit.ly', 'linktr.ee',
];
export const MAX_SPAM = 30;

export const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
export const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
export const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

/**
 * backlinks/referring_domains items, one list per competitor → sites to
 * approach: most competitors linked first, then the stronger site.
 * `linkingToUs` are sites that already link here.
 *
 * One call per competitor, because a single combined domain_intersection call
 * only ever returned sites linking to two or more of them.
 */
export function readProspects(
  lists: { competitor: string; items: unknown[] }[],
  competitors: string[],
  linkingToUs: Set<string>,
): Prospect[] {
  const out = new Map<string, Prospect>();
  for (const { competitor, items } of lists) {
    for (const raw of items) {
      const entry = obj(raw);
      const domain = cleanDomain(str(entry.domain) ?? '');
      if (!domain || linkingToUs.has(domain)) continue;
      if (isOurs(domain) || competitors.some((c) => isOrUnder(domain, c)) || PLATFORMS.some((p) => isOrUnder(domain, p))) continue;
      const spam = num(entry.backlinks_spam_score);
      const p = out.get(domain) ?? { domain, rank: 0, spam: null, links_to: [] };
      p.rank = Math.max(p.rank, Math.round(num(entry.rank) ?? 0));
      if (spam !== null) p.spam = Math.round(Math.max(spam, p.spam ?? 0));
      if (!p.links_to.includes(competitor)) p.links_to.push(competitor);
      out.set(domain, p);
    }
  }
  return [...out.values()]
    .filter((p) => (p.spam ?? 0) <= MAX_SPAM)
    .sort((a, b) => b.links_to.length - a.links_to.length || b.rank - a.rank || a.domain.localeCompare(b.domain));
}

export function isOurTrade(keyword: string): boolean {
  return !isBrandQuery(keyword) && TRADE.test(keyword) && !NOT_OURS.test(keyword);
}

/** Labs domain_intersection items (competitor first, us second) → searches they show for and we don't. */
export function readGaps(items: unknown[], competitor: string): Gap[] {
  return items.flatMap((item) => {
    const data = obj(obj(item).keyword_data);
    const serp = obj(obj(item).first_domain_serp_element);
    const keyword = str(data.keyword)?.toLowerCase().trim();
    const volume = num(obj(data.keyword_info).search_volume);
    if (!keyword || keyword.length > 200 || !volume || !isOurTrade(keyword)) return [];
    const difficulty = num(obj(data.keyword_properties).keyword_difficulty);
    return [
      {
        keyword,
        volume,
        difficulty: difficulty === null ? null : Math.round(difficulty),
        competitor,
        competitor_position: num(serp.rank_group),
        competitor_url: str(serp.url),
      },
    ];
  });
}

/**
 * One row per search, kept with the competitor that ranks best, biggest
 * first. Searches Search Console already has us in are dropped: the rest of
 * Cheatcode works on those.
 */
export function mergeGaps(gaps: Gap[], weAppearFor: Set<string>): Gap[] {
  const best = new Map<string, Gap>();
  for (const g of gaps) {
    if (weAppearFor.has(g.keyword)) continue;
    const cur = best.get(g.keyword);
    if (!cur || (g.competitor_position ?? 999) < (cur.competitor_position ?? 999)) best.set(g.keyword, g);
  }
  return [...best.values()].sort((a, b) => b.volume - a.volume || a.keyword.localeCompare(b.keyword));
}

/**
 * Searches Google Ads will take: 80 characters, 10 words, plain letters and
 * numbers. One bad keyword fails the whole request, so anything else is left out.
 */
export function volumeKeywords(queries: { query: string; impressions: number }[], max = 1000): string[] {
  const total = new Map<string, number>();
  for (const { query, impressions } of queries) {
    const k = query.toLowerCase().trim().replace(/\s+/g, ' ');
    if (!/^[a-z0-9 ]+$/.test(k) || k.length > 80 || k.split(' ').length > 10 || isBrandQuery(k)) continue;
    total.set(k, (total.get(k) ?? 0) + impressions);
  }
  return [...total.entries()].sort((a, b) => b[1] - a[1]).slice(0, max).map(([k]) => k);
}

export function readVolumes(result: unknown[]): { keyword: string; volume: number | null }[] {
  const out = new Map<string, number | null>();
  for (const row of result) {
    const keyword = str(obj(row).keyword)?.toLowerCase();
    if (keyword) out.set(keyword, num(obj(row).search_volume));
  }
  return [...out].map(([keyword, volume]) => ({ keyword, volume }));
}
