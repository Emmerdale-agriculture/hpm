import { unstable_cache } from 'next/cache';
import { gscQueryAll, gscWindow } from '@/lib/gsc';
import { isGa4Configured, runGa4Report } from '@/lib/ga4';
import {
  backlinkTargets,
  gscPageQueryRows,
  homeAnchors,
  homeGoalPositions,
  leadRater,
  pagePositions,
  type Anchor,
  type BacklinkTarget,
  type GoalPosition,
  type LandingStat,
  type PagePosition,
} from './backlinks';
import { DOMAIN, LEAD_EVENT } from './config';
import { readLinkSettings } from './linkSettings';
import { capsOf, type LinkSettings } from './linkTargets';
import { getPayloadClient, loadSiteDocs, type Payload } from './persist';

/** 90 days ending at Search Console's usual 3-day lag. */
export const BACKLINK_DAYS = 90;

const organic = { filter: { fieldName: 'sessionDefaultChannelGroup', stringFilter: { value: 'Organic Search' } } };

/**
 * Search visits and leads by landing page from GA4, over the same window as
 * the Search Console figures. A lead counts against the page its session
 * landed on, so only leads made in that same visit are seen.
 */
export async function loadLandingStats(startDate: string, endDate: string): Promise<LandingStat[]> {
  const [sessions, leads] = await Promise.all([
    runGa4Report({
      startDate,
      endDate,
      dimensions: ['landingPage'],
      metrics: ['sessions'],
      dimensionFilter: organic,
      rowLimit: 5000,
    }),
    runGa4Report({
      startDate,
      endDate,
      dimensions: ['landingPage'],
      metrics: ['eventCount'],
      dimensionFilter: {
        andGroup: {
          expressions: [organic, { filter: { fieldName: 'eventName', stringFilter: { value: LEAD_EVENT } } }],
        },
      },
      rowLimit: 5000,
    }),
  ]);
  const byPath = new Map<string, LandingStat>();
  const at = (path: string) => byPath.get(path) ?? byPath.set(path, { path, sessions: 0, leads: 0 }).get(path)!;
  for (const r of sessions) {
    const path = r.dimensionValues[0]?.value ?? '';
    if (path.startsWith('/')) at(path).sessions += Number(r.metricValues[0]?.value ?? 0);
  }
  for (const r of leads) {
    const path = r.dimensionValues[0]?.value ?? '';
    if (path.startsWith('/')) at(path).leads += Number(r.metricValues[0]?.value ?? 0);
  }
  return [...byPath.values()];
}

export type BacklinkData = {
  targets: BacklinkTarget[];
  /** The home page's long-term goal, kept out of the ranking. */
  home: { positions: GoalPosition[]; anchors: Anchor[]; page: PagePosition | null };
  /** Each page's main searches, to tell an exact-match link from a descriptive one. */
  searches: Record<string, string[]>;
  from: string;
  to: string;
  /** Search visits and leads the lead rates came from, or why there are none. */
  leads: { sessions: number; leads: number } | { error: string };
};

/**
 * The ranking behind the Backlinks list and the agency's brief alike. If GA4
 * can't be read the pages are still ranked, on likely clicks, and `leads`
 * says why.
 */
export async function loadTargetData(payload: Payload, settings: LinkSettings): Promise<BacklinkData> {
  const { start: from, end: to } = gscWindow(BACKLINK_DAYS);
  const [rows, site, landing] = await Promise.all([
    gscQueryAll({ startDate: from, endDate: to, dimensions: ['page', 'query'] }),
    loadSiteDocs(payload),
    (async (): Promise<LandingStat[] | { error: string }> => {
      if (!isGa4Configured()) return { error: 'GA4_PROPERTY_ID is not set' };
      try {
        const stats = await loadLandingStats(from, to);
        // No leads at all means the tag or the event broke, not that every page is worthless.
        if (!stats.some((s) => s.leads > 0)) return { error: `GA4 recorded no ${LEAD_EVENT} events from search visits` };
        return stats;
      } catch (err) {
        return { error: err instanceof Error ? err.message.slice(0, 300) : String(err) };
      }
    })(),
  ]);
  const titles = new Map(site.docs.filter((d) => d.collection).map((d) => [d.path, d.title]));
  const pageRows = gscPageQueryRows(rows);
  const caps = capsOf(settings);
  const pages = pagePositions(pageRows, { minImpressions: 1, always: ['/'] });
  return {
    targets: backlinkTargets(pageRows, {
      siteHost: DOMAIN,
      // More than the list shows: pages marked done drop out and the next move up.
      limit: 60,
      titleOf: (path) => titles.get(path),
      leadRateOf: Array.isArray(landing) ? leadRater(landing) : undefined,
      exclude: (path) => site.commentary.has(path),
      caps,
    }),
    home: {
      positions: homeGoalPositions(pageRows),
      anchors: homeAnchors(DOMAIN, caps),
      page: pages.find((p) => p.path === '/') ?? null,
    },
    searches: Object.fromEntries(pages.map((p) => [p.path, p.queries.map((q) => q.query)])),
    from,
    to,
    leads: Array.isArray(landing)
      ? { sessions: landing.reduce((n, s) => n + s.sessions, 0), leads: landing.reduce((n, s) => n + s.leads, 0) }
      : landing,
  };
}

/** The same, kept for six hours: the ranking moves slowly and each read is three Google calls. */
export const loadBacklinkTargets = unstable_cache(
  async (): Promise<BacklinkData> => {
    const payload = await getPayloadClient();
    return loadTargetData(payload, await readLinkSettings(payload));
  },
  ['cheatcode-backlink-targets-v1'],
  { revalidate: 6 * 60 * 60, tags: ['cheatcode-backlinks'] },
);
