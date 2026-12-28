import { DataForSeoBudget, dataForSeo, isDataForSeoConfigured } from '@/lib/dataforseo';
import { gscQueryAll, gscWindow } from '@/lib/gsc';
import { DOMAIN, LANGUAGE_CODE, LOCATION_CODE, SISTER_DOMAINS } from './config';
import {
  MAX_COMPETITORS,
  mergeGaps,
  readGaps,
  readProspects,
  readVolumes,
  volumeKeywords,
  type Gap,
} from './market';
import { readOwnLinks } from './ownLinks';
import type { Db } from './store';

/** Most a calendar month can cost, however many times Refresh is pressed. A refresh is well under $1. */
export const MONTHLY_LIMIT_USD = 5;

/** The strongest sites linking to each competitor. */
const PROSPECT_ROWS = 1000;
const GAP_ROWS = 300;
/** The most one call returns. Past this only links from the strongest sites are kept. */
const OWN_LINK_ROWS = 1000;
/** Kept and shown at most; the rest is the long tail. */
const KEEP_PROSPECTS = 300;
const KEEP_GAPS = 300;
/** A run left open this long was killed; until then a second one is refused. */
const RUN_STALE_MS = 10 * 60_000;

// List prices, July 2026, rounded up; prospects and gaps are per competitor: held against the limit until the real cost comes back.
const COST = { prospects: 0.08, gaps: 0.06, volumes: 0.12, ownLinks: 0.07 };

export type MarketSummary = {
  ownLinks: number | null;
  prospects: number | null;
  gaps: number | null;
  volumes: number | null;
  costUsd: number;
  errors: string[];
};

const message = (err: unknown) => (err instanceof Error ? err.message : String(err)).slice(0, 300);

export async function spentThisMonth(db: Db, now = new Date()): Promise<number> {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
  const [r] = await db.read<{ spent: number }>('select coalesce(sum(cost_usd), 0) as spent from cheatcode.seo_market_runs where started_at >= $1', [start]);
  return Number(r.spent);
}

/** Insert or refresh rows, stamped `seen_at`; the columns named are the ones a refresh may change. */
async function upsert(db: Db, table: string, key: string, columns: string[], rows: object[], stamp: string): Promise<void> {
  const cols = [...columns, 'seen_at'];
  const keys = key.split(', ');
  await db.run(
    `insert into cheatcode.${table} (${cols.join(', ')})
     select ${cols.join(', ')} from json_populate_recordset(null::cheatcode.${table}, $1::json)
     on conflict (${key}) do update set ${cols.filter((c) => !keys.includes(c)).map((c) => `${c} = excluded.${c}`).join(', ')}`,
    [JSON.stringify(rows.map((r) => ({ ...r, seen_at: stamp })))],
  );
}

/**
 * Refresh all four lists. Each part stands alone: one failing leaves its old
 * rows in place and is reported. Your decisions (contacted, not for us) are
 * never overwritten.
 */
export async function refreshMarket(db: Db, now = new Date()): Promise<MarketSummary> {
  if (!isDataForSeoConfigured()) throw new Error('DATAFORSEO_LOGIN / DATAFORSEO_PASSWORD are not set');

  const left = MONTHLY_LIMIT_USD - (await spentThisMonth(db, now));
  const competitors = (
    await db.read<{ domain: string }>('select domain from cheatcode.seo_competitors order by added_at, domain limit $1', [MAX_COMPETITORS])
  ).map((c) => c.domain);

  // The most it could cost, replaced at the end: a run killed part-way still counts.
  const worst = Math.min(left, COST.ownLinks + COST.volumes + (COST.prospects + COST.gaps) * competitors.length);
  if (worst <= 0) throw new Error(`This month's $${MONTHLY_LIMIT_USD} limit is used up`);
  // A run killed part-way never closed itself: close it, keeping what it may have cost.
  await db.run(
    `update cheatcode.seo_market_runs set finished_at = now(), errors = array['Stopped before it finished']
     where finished_at is null and started_at <= $1::timestamptz`,
    [new Date(now.getTime() - RUN_STALE_MS).toISOString()],
  );
  // A unique index allows one open run, so pressing Refresh twice can't pay twice.
  const { rows: opened } = await db.run<{ id: string }>(
    `insert into cheatcode.seo_market_runs (started_at, cost_usd) values ($1::timestamptz, $2::numeric)
     on conflict do nothing returning id`,
    [now.toISOString(), worst],
  );
  const runId = opened[0]?.id;
  if (!runId) throw new Error('A refresh is already running');

  const budget = new DataForSeoBudget(left);
  const stamp = now.toISOString();
  const errors: string[] = [];
  const part = async (name: string, fn: () => Promise<number>): Promise<number | null> => {
    try {
      return await fn();
    } catch (err) {
      errors.push(`${name}: ${message(err)}`);
      return null;
    }
  };

  // Our own searches, for the volumes and to leave out of the gaps.
  let queries: { query: string; impressions: number }[] | null = null;
  try {
    const { start, end } = gscWindow(90);
    const rows = await gscQueryAll({ startDate: start, endDate: end, dimensions: ['query'] });
    queries = rows.flatMap((r) => (r.keys?.[0] ? [{ query: r.keys[0], impressions: r.impressions }] : []));
  } catch (err) {
    errors.push(`Search Console: ${message(err)}`);
  }

  const readLinks = part('Links we have', async () => {
    const result = await dataForSeo(
      'backlinks/backlinks/live',
      {
        target: DOMAIN,
        mode: 'as_is',
        backlinks_status_type: 'live',
        // Our other sites link from every page and would fill the answer.
        filters: SISTER_DOMAINS.flatMap((d, i) => [...(i > 0 ? ['and'] : []), ['domain_from', 'not_like', `%${d}`]]),
        order_by: ['domain_from_rank,desc'],
        limit: OWN_LINK_ROWS,
      },
      COST.ownLinks,
      budget,
    );
    const rows = readOwnLinks(itemsOf(result));
    if (!rows.length) return 0;
    await upsert(db, 'seo_own_links', 'domain, path', ['domain', 'path', 'url_from', 'anchor', 'dofollow', 'rank', 'spam', 'first_seen'], rows, stamp);
    await db.run('delete from cheatcode.seo_own_links where seen_at < $1', [stamp]);
    return rows.length;
  });

  const [ownLinks, prospects, gaps, volumes] = await Promise.all([
    readLinks,
    part('Sites to approach', async () => {
      if (!competitors.length) return 0;
      const lists: { competitor: string; items: unknown[] }[] = [];
      const failed: string[] = [];
      await Promise.all(
        competitors.map(async (competitor) => {
          try {
            const result = await dataForSeo(
              'backlinks/referring_domains/live',
              { target: competitor, backlinks_filters: ['dofollow', '=', true], order_by: ['rank,desc'], limit: PROSPECT_ROWS },
              COST.prospects,
              budget,
            );
            lists.push({ competitor, items: itemsOf(result) });
          } catch (err) {
            failed.push(`${competitor} (${message(err)})`);
          }
        }),
      );
      // Sites that link to us already: this refresh's list if it worked, the last one if not.
      await readLinks;
      const ours = await db.read<{ domain: string }>('select distinct domain from cheatcode.seo_own_links');
      const rows = readProspects(lists, competitors, new Set(ours.map((o) => o.domain))).slice(0, KEEP_PROSPECTS);
      if (rows.length) await upsert(db, 'seo_link_prospects', 'domain', ['domain', 'rank', 'spam', 'links_to'], rows, stamp);
      if (failed.length) throw new Error(failed.join('; '));
      // Only a full answer may retire old rows.
      if (rows.length) await db.run("delete from cheatcode.seo_link_prospects where status = 'new' and seen_at < $1", [stamp]);
      return rows.length;
    }),
    part('Searches we miss', async () => {
      if (!competitors.length) return 0;
      if (!queries) throw new Error('needs Search Console to leave out searches we already show for');
      const found: Gap[] = [];
      const failed: string[] = [];
      await Promise.all(
        competitors.map(async (competitor) => {
          try {
            const result = await dataForSeo(
              'dataforseo_labs/google/domain_intersection/live',
              {
                target1: competitor,
                target2: DOMAIN,
                intersections: false,
                location_code: LOCATION_CODE,
                language_code: LANGUAGE_CODE,
                item_types: ['organic'],
                filters: [['keyword_data.keyword_info.search_volume', '>=', 10], 'and', ['first_domain_serp_element.rank_group', '<=', 30]],
                order_by: ['keyword_data.keyword_info.search_volume,desc'],
                limit: GAP_ROWS,
              },
              COST.gaps,
              budget,
            );
            found.push(...readGaps(itemsOf(result), competitor));
          } catch (err) {
            failed.push(`${competitor} (${message(err)})`);
          }
        }),
      );
      const rows = mergeGaps(found, new Set(queries.map((q) => q.query.toLowerCase()))).slice(0, KEEP_GAPS);
      if (rows.length) {
        await upsert(
          db,
          'seo_keyword_gaps',
          'keyword',
          ['keyword', 'volume', 'difficulty', 'competitor', 'competitor_position', 'competitor_url'],
          rows,
          stamp,
        );
      }
      if (failed.length) throw new Error(failed.join('; '));
      // Only a full answer may retire old rows.
      if (rows.length) {
        await db.run("delete from cheatcode.seo_keyword_gaps where status = 'new' and seen_at < $1", [stamp]);
      }
      return rows.length;
    }),
    part('Search volumes', async () => {
      if (!queries) throw new Error('needs Search Console');
      const keywords = volumeKeywords(queries);
      if (!keywords.length) return 0;
      const result = await dataForSeo(
        'keywords_data/google_ads/search_volume/live',
        { keywords, location_code: LOCATION_CODE, language_code: LANGUAGE_CODE },
        COST.volumes,
        budget,
      );
      const rows = readVolumes(result).map((r) => ({ ...r, checked_at: stamp }));
      if (!rows.length) return 0;
      await db.run(
        `insert into cheatcode.seo_search_volumes (keyword, volume, checked_at)
         select keyword, volume, checked_at from json_populate_recordset(null::cheatcode.seo_search_volumes, $1::json)
         on conflict (keyword) do update set volume = excluded.volume, checked_at = excluded.checked_at`,
        [JSON.stringify(rows)],
      );
      return rows.length;
    }),
  ]);

  const summary: MarketSummary = { ownLinks, prospects, gaps, volumes, costUsd: budget.spent, errors };
  await db.run(
    `update cheatcode.seo_market_runs
     set finished_at = now(), cost_usd = $2, own_links = $3, prospects = $4, gaps = $5, volumes = $6, errors = $7 where id = $1`,
    [runId, budget.spent, ownLinks, prospects, gaps, volumes, errors],
  );
  return summary;
}

/** Backlinks and Labs nest their rows one level down; no matches is null, not []. */
function itemsOf(result: unknown[]): unknown[] {
  const items = (result[0] as { items?: unknown[] | null } | undefined)?.items;
  return Array.isArray(items) ? items : [];
}
