/**
 * Triage: raw GSC (query, page) rows → one row per query → candidates.
 *
 * Cheap and deterministic, so it runs before any model call. The impression
 * floors are in config.ts.
 */

import type { GscRow } from '@/lib/gsc';
import { BRAND, CHECKER_PLACES, MIN_IMPRESSIONS, MIN_IMPRESSIONS_META } from './config';
import { expectedCtrForPosition, type QueryOpportunityType, type QueryRow } from './types';

export type TriageVerdict =
  | { candidate: false; reason: string }
  | { candidate: true; type: QueryOpportunityType; reason: string };

export function triageRow(row: QueryRow): TriageVerdict {
  const { impressions, position, ctr } = row;
  if (impressions < MIN_IMPRESSIONS) return { candidate: false, reason: 'too few impressions' };

  // Meta rewrite: ranks on top, CTR well below what that position earns.
  if (position >= 1 && position <= 5) {
    if (impressions < MIN_IMPRESSIONS_META) return { candidate: false, reason: 'too few impressions to judge CTR' };
    const expected = expectedCtrForPosition(position);
    if (expected && ctr < expected * 0.7) {
      return { candidate: true, type: 'meta_rewrite', reason: `pos ${position.toFixed(1)}, CTR below benchmark` };
    }
  }
  // Striking distance: bottom of page 1 to bottom of page 2.
  if (position > 5 && position <= 20) {
    return { candidate: true, type: 'on_page_tweak', reason: `striking distance: pos ${position.toFixed(1)}` };
  }
  // Demand we barely rank for: a new article, if the intent allows.
  if (position > 20) {
    return { candidate: true, type: 'new_article', reason: `low rank: pos ${position.toFixed(1)}` };
  }
  return { candidate: false, reason: 'no trigger matched' };
}

/**
 * Marks articles past the per-run cap as deferred, biggest opportunity first.
 * Run it after the cooldown gates: a search that is resting must not use up
 * a place.
 */
export function capArticles<T extends { type: QueryOpportunityType; row: QueryRow; deferred?: boolean }>(items: T[], cap: number): T[] {
  const articles = items.filter((i) => i.type === 'new_article').sort((a, b) => articleScore(b.row) - articleScore(a.row));
  const over = new Set(articles.slice(cap));
  return items.map((i) => (over.has(i) ? { ...i, deferred: true } : i));
}

/** Ranks new_article candidates for the per-run cap. */
export function articleScore(row: { impressions: number; position: number }): number {
  return row.impressions / Math.max(row.position, 1);
}

/** A secondary URL counts as competing at ≥10 impressions AND ≥20% of the primary's. */
const SPLIT_MIN_IMPRESSIONS = 10;
const SPLIT_MIN_SHARE = 0.2;

/**
 * Group (query, page) rows into one row per query, keeping the PRIMARY page:
 * the one with the most impressions, ties to the better position.
 *
 * Metrics are the primary row's as GSC reported them, never summed across
 * pages: summing drags ctr below benchmark with weak secondary pages and
 * flags healthy pages for rewrites. Secondary pages are kept only as a
 * signal (otherPages): a real share on a second URL means Google can't
 * decide which page owns the query, which no added copy fixes.
 *
 * Don't switch to best position: "rotavating" once ranked /services/rotavating
 * at 7.2 on 11 impressions and the note at 7.8 on 251, and picking by position
 * dropped the site's biggest search from every run.
 */
export function groupByQuery(rows: GscRow[]): QueryRow[] {
  const primary = new Map<string, QueryRow>();
  const pages = new Map<string, Array<{ page: string; impressions: number; position: number }>>();
  for (const r of rows) {
    const query = r.keys?.[0];
    if (!query) continue;
    const page = r.keys?.[1];
    if (page) {
      const list = pages.get(query) ?? [];
      list.push({ page, impressions: r.impressions, position: r.position });
      pages.set(query, list);
    }
    const cur = primary.get(query);
    if (!cur || r.impressions > cur.impressions || (r.impressions === cur.impressions && r.position < cur.position)) {
      primary.set(query, { query, page, clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position });
    }
  }
  for (const row of primary.values()) {
    const others = (pages.get(row.query) ?? [])
      .filter((p) => p.page !== row.page)
      .filter((p) => p.impressions >= Math.max(SPLIT_MIN_IMPRESSIONS, row.impressions * SPLIT_MIN_SHARE))
      .sort((a, b) => b.impressions - a.impressions);
    if (others.length) row.otherPages = others;
  }
  return Array.from(primary.values());
}

/** Searches for us by name: neither an H2, an article nor a link changes where those land. */
export function isBrandQuery(query: string): boolean {
  return BRAND.test(query);
}

/**
 * Searches that look like a rank checker, not a customer: one long phrase
 * repeated over many towns ("paddock mowing contractor in
 * <town>"), shown but never clicked. No page edit wins a click from
 * these, and they were taking places from real searches in the monthly run.
 *
 * Deliberately narrow, because real county searches also share a phrase:
 *  - four or more words the same, so "paddock maintenance <county>" is safe;
 *  - five or more versions, and not one click between them;
 *  - never "near me", which is how people do search.
 */
const TEMPLATE_MIN_FIXED_WORDS = 4;
const TEMPLATE_MIN_VERSIONS = 5;

const checkerPlace = CHECKER_PLACES.length ? new RegExp(`\\b(${CHECKER_PLACES.join('|')})\\b`, 'i') : null;

export function automatedQueries(rows: GscRow[]): Set<string> {
  // Clicks across every page: a click on a secondary page still means a person.
  const clicks = new Map<string, number>();
  for (const r of rows) {
    const query = r.keys?.[0];
    if (query) clicks.set(query, (clicks.get(query) ?? 0) + r.clicks);
  }

  const out = new Set<string>();
  const templates = new Map<string, string[]>();
  for (const [query, n] of clicks) {
    if (n === 0 && checkerPlace?.test(query)) out.add(query);
    if (/\bnear me\b/i.test(query)) continue;
    const words = query.toLowerCase().split(/\s+/);
    if (words.length <= TEMPLATE_MIN_FIXED_WORDS) continue;
    words.forEach((_, i) => {
      const key = words.map((w, j) => (j === i ? '*' : w)).join(' ');
      templates.set(key, [...(templates.get(key) ?? []), query]);
    });
  }
  for (const versions of templates.values()) {
    if (versions.length < TEMPLATE_MIN_VERSIONS) continue;
    if (versions.some((q) => clicks.get(q)! > 0)) continue;
    versions.forEach((q) => out.add(q));
  }
  return out;
}

/**
 * Rank checkers by their timetable: the wording is ordinary but the search
 * only happens on one weekday. "paddock spraying" had 213 impressions in
 * December 2026, 96% of them on Tuesdays, and not one click.
 *
 * Takes (query, date) rows. All of these must hold, so that a busy day or a
 * quiet search isn't mistaken for a timetable:
 *  - enough impressions to be raised at all, and no clicks;
 *  - at least 80% on the same weekday;
 *  - that weekday in three or more different weeks.
 */
const TIMETABLE_MIN_SHARE = 0.8;
const TIMETABLE_MIN_WEEKS = 3;

export function timetabledQueries(rows: GscRow[]): Set<string> {
  const seen = new Map<string, { clicks: number; total: number; byDay: number[]; weeks: number[] }>();
  for (const r of rows) {
    const [query, date] = r.keys ?? [];
    if (!query || !date || !(r.impressions > 0)) continue;
    const day = new Date(`${date}T00:00:00Z`).getUTCDay();
    const s = seen.get(query) ?? { clicks: 0, total: 0, byDay: Array(7).fill(0), weeks: Array(7).fill(0) };
    s.clicks += r.clicks;
    s.total += r.impressions;
    s.byDay[day] += r.impressions;
    s.weeks[day]++; // one row per date, so each is a different week
    seen.set(query, s);
  }
  const out = new Set<string>();
  for (const [query, s] of seen) {
    if (s.clicks > 0 || s.total < MIN_IMPRESSIONS) continue;
    const top = s.byDay.indexOf(Math.max(...s.byDay));
    if (s.byDay[top] / s.total >= TIMETABLE_MIN_SHARE && s.weeks[top] >= TIMETABLE_MIN_WEEKS) out.add(query);
  }
  return out;
}
