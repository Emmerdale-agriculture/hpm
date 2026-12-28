import { gscQueryAll, gscWindow } from '@/lib/gsc';
import { gscPageQueryRows, homeGoalPositions, pagePositions, type GoalPosition, type LinkCounts, type PagePosition } from './backlinks';
import { loadLinkState } from './linkCounts';
import type { Payload } from './persist';
import { dbOf } from './store';

/** Search Console window each snapshot measures: 28 days ending at its 3-day lag. */
export const SNAPSHOT_DAYS = 28;

/** The Monday (UTC) of the week a date falls in, as YYYY-MM-DD. */
export function weekOf(d: Date): string {
  const day = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return day.toISOString().slice(0, 10);
}

type SnapshotRow = {
  week: string;
  path: string;
  impressions: number;
  clicks: number;
  position: number | null;
  queries: { query: string; impressions: number; clicks: number; position: number | null }[];
  links_brand: number;
  links_url: number;
  links_partial: number;
  links_exact: number;
  done_at: string | null;
};

/**
 * One week's rows: every page Search Console has (pagePositions) plus every
 * page with link counts or marked done, so a page that climbed past the
 * tab's range, or dropped out of Search Console, still gets a row. The home
 * page always gets one, with every goal search in its queries: position null
 * there means it was looked for and not showing. Pure.
 */
export function snapshotRows(
  week: string,
  pages: PagePosition[],
  counts: Map<string, LinkCounts>,
  done: { path: string; done_at: string }[],
  goals: GoalPosition[] = [],
): SnapshotRow[] {
  const byPath = new Map(pages.map((p) => [p.path, p]));
  const doneAt = new Map(done.map((d) => [d.path, d.done_at]));
  const paths = new Set([...byPath.keys(), ...counts.keys(), ...doneAt.keys(), ...(goals.length > 0 ? ['/'] : [])]);
  const goalQueries = goals.map((g) => ({
    query: g.query,
    impressions: g.impressions,
    clicks: g.clicks,
    position: g.position === null ? null : Math.round(g.position * 10) / 10,
  }));
  const isGoal = new Set(goals.map((g) => g.query));
  return [...paths].map((path) => {
    const p = byPath.get(path);
    const c = counts.get(path);
    const queries =
      path === '/' ? [...goalQueries, ...(p?.queries ?? []).filter((q) => !isGoal.has(q.query))] : (p?.queries ?? []);
    return {
      week,
      path,
      impressions: p?.impressions ?? 0,
      clicks: p?.clicks ?? 0,
      position: p ? Math.round(p.position * 100) / 100 : null,
      queries,
      links_brand: c?.brand ?? 0,
      links_url: c?.url ?? 0,
      links_partial: c?.partial ?? 0,
      links_exact: c?.exact ?? 0,
      done_at: doneAt.get(path) ?? null,
    };
  });
}

/** Take this week's snapshot. Re-running in the same week overwrites it. */
export async function takeBacklinkSnapshot(payload: Payload, now = new Date()) {
  const week = weekOf(now);
  const { start, end } = gscWindow(SNAPSHOT_DAYS);
  const pageRows = gscPageQueryRows(await gscQueryAll({ startDate: start, endDate: end, dimensions: ['page', 'query'] }));
  const pages = pagePositions(pageRows, { always: ['/'] });
  if (pages.length === 0) throw new Error('Search Console returned no pages');
  const { live, done } = await loadLinkState(payload, Object.fromEntries(pages.map((p) => [p.path, p.queries.map((q) => q.query)])));
  const rows = snapshotRows(week, pages, live, done, homeGoalPositions(pageRows));
  await dbOf(payload).run(
    `insert into cheatcode.seo_backlink_snapshots as t
       (week, path, impressions, clicks, position, queries, links_brand, links_url, links_partial, links_exact, done_at)
     select week, path, impressions, clicks, position, queries, links_brand, links_url, links_partial, links_exact, done_at
     from json_populate_recordset(null::cheatcode.seo_backlink_snapshots, $1::json)
     on conflict (week, path) do update set
       impressions = excluded.impressions, clicks = excluded.clicks, position = excluded.position, queries = excluded.queries,
       links_brand = excluded.links_brand, links_url = excluded.links_url, links_partial = excluded.links_partial,
       links_exact = excluded.links_exact, done_at = excluded.done_at, taken_at = now()`,
    [JSON.stringify(rows)],
  );
  return { week, rows: rows.length, withPosition: rows.filter((r) => r.position !== null).length };
}
