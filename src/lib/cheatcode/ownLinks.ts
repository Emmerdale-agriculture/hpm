/**
 * Links other sites already give us, from DataForSEO. Pure: the call and the
 * table are in market.server.ts.
 *
 * DataForSEO doesn't find every link and can be weeks behind, so its counts
 * never replace what the admin typed: the higher of the two is used
 * (mergeCounts), which can't count one link twice.
 */

import { NO_LINKS, normalisePath, type AnchorKind, type LinkCounts } from './backlinks';
import { cleanDomain, isOurs, MAX_SPAM, num, obj, str } from './market';
import { DOMAIN } from './config';
import { isBrandQuery } from './triage';

export type OwnLink = {
  domain: string;
  path: string;
  url_from: string;
  anchor: string;
  dofollow: boolean;
  rank: number;
  spam: number | null;
  first_seen: string | null;
};

/** Links that pass something on: followed, and not from a spam site. */
export const counts = (l: Pick<OwnLink, 'dofollow' | 'spam'>) => l.dofollow && (l.spam ?? 0) <= MAX_SPAM;

/** "2026-12-01 04:05:06 +00:00" → ISO; null if it isn't a date. */
function isoDate(v: unknown): string | null {
  const m = str(v)?.match(/^(\d{4}-\d{2}-\d{2}) (\d{2})[:-](\d{2})[:-](\d{2})/);
  const t = m ? Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}Z`) : NaN;
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

function pathOnOurSite(url: string | null): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    return host === DOMAIN ? normalisePath(u.pathname) : null;
  } catch {
    return null;
  }
}

/** backlinks/backlinks items → one row per linking site and page, strongest first. */
export function readOwnLinks(items: unknown[]): OwnLink[] {
  const best = new Map<string, OwnLink>();
  for (const raw of items) {
    const item = obj(raw);
    // Canonical, alternate and redirect entries aren't links anyone can click.
    if (item.item_type !== 'anchor' && item.item_type !== 'image') continue;
    if (item.is_lost === true) continue;
    const domain = cleanDomain(str(item.domain_from) ?? '');
    const from = str(item.url_from);
    // An old address that redirects counts for the page it lands on.
    const path = pathOnOurSite(str(item.url_to_redirect_target)) ?? pathOnOurSite(str(item.url_to));
    if (!domain || !from || !/^https?:\/\//.test(from) || !path || path.length > 300 || isOurs(domain)) continue;
    const spam = num(item.backlink_spam_score);
    const link: OwnLink = {
      domain,
      path,
      url_from: from,
      anchor: (str(item.anchor) ?? str(item.alt) ?? '').replace(/\s+/g, ' ').trim().slice(0, 300),
      dofollow: item.dofollow !== false,
      rank: Math.round(num(item.domain_from_rank) ?? 0),
      spam: spam === null ? null : Math.round(spam),
      first_seen: isoDate(item.first_seen),
    };
    const key = `${domain} ${path}`;
    const cur = best.get(key);
    if (!cur || (counts(link) && !counts(cur))) best.set(key, link);
  }
  return [...best.values()].sort((a, b) => b.rank - a.rank || a.domain.localeCompare(b.domain) || a.path.localeCompare(b.path));
}

/** Words that say nothing about the page: as safe as a bare address. */
const GENERIC = /^(?:|here|click here|this|link|website|visit(?: the)?(?: web)?site|read more|more|more info|find out more|view|source)$/;

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Which kind of anchor a link used. `searches` are the page's own search phrases. */
export function anchorKind(anchor: string, searches: string[]): AnchorKind {
  if (anchor.toLowerCase().includes(DOMAIN) || /^(?:https?:\/\/|www\.)/i.test(anchor)) return 'url';
  if (isBrandQuery(anchor)) return 'brand';
  const text = plain(anchor);
  if (GENERIC.test(text)) return 'url';
  return searches.some((q) => plain(q) === text) ? 'exact' : 'partial';
}

/** Links found per page, by anchor kind. */
export function foundCounts(
  links: Pick<OwnLink, 'path' | 'anchor' | 'dofollow' | 'spam'>[],
  searchesOf: (path: string) => string[],
): Map<string, LinkCounts> {
  const out = new Map<string, LinkCounts>();
  for (const l of links) {
    if (!counts(l)) continue;
    const cur = out.get(l.path) ?? { ...NO_LINKS };
    cur[anchorKind(l.anchor, searchesOf(l.path))] += 1;
    out.set(l.path, cur);
  }
  return out;
}

/** Typed and found counts together: the higher of each kind, for every page in either. */
export function mergeCounts(typed: Map<string, LinkCounts>, found: Map<string, LinkCounts>): Map<string, LinkCounts> {
  const out = new Map<string, LinkCounts>();
  for (const path of new Set([...typed.keys(), ...found.keys()])) {
    const a = typed.get(path) ?? NO_LINKS;
    const b = found.get(path) ?? NO_LINKS;
    out.set(path, {
      brand: Math.max(a.brand, b.brand),
      url: Math.max(a.url, b.url),
      partial: Math.max(a.partial, b.partial),
      exact: Math.max(a.exact, b.exact),
    });
  }
  return out;
}
