#!/usr/bin/env node
/**
 * scripts/apply-backlink-homepage-2026-W52.mjs
 *
 * Swaps two pending backlink briefs for the homepage (Tom, 2026-12-22).
 *
 * The 2026-12-22 click-uplift ranking (GSC 12m + 90d query×page against the
 * site's own CTR-by-position curve, plus GA4 landing pages) put the homepage
 * far ahead of every other target: "paddock maintenance" (pos ~7.8) and
 * "paddock management" (pos ~6.0) are the main business terms, and 2 of the
 * 6 real generate_leads since 2026-11-22 landed on it. #77 and #78 came out
 * near the bottom: about 2–3 extra clicks a year each, and #77's top query
 * is "blocked drain paddock wood", which is in Kent.
 *
 * Cheatcode never briefs the homepage on its own because "paddock
 * maintenance" is split with post 55 (/notes/paddock-management), and split
 * queries are skipped. This script overrides that on purpose: the homepage
 * holds the better position, and W46 retargeted post 55 away from the term.
 *
 * What it does:
 *  - #77 and #78 → superseded, decidedAt now, with a note saying why.
 *  - creates one pending link_target for "/", with the links they held
 *    (2 + 1 = 3), built by Cheatcode's own buildLinkDraft (anchors, target DA,
 *    anchor plan) from the last 28 days of GSC, with a whole-page baseline
 *    from pageTotals, as a normal brief would have.
 *  #76 (harrowing) stays pending as it is.
 *
 * It also bypasses the GA4 low-engagement gate. All-channel engagement on "/"
 * is ~21% because of Direct traffic (221 of 256 sessions in Nov-24→Dec-21, 14%
 * engaged, likely bots). Organic search visitors are 67% engaged (70% over 12m).
 *
 * Idempotent: a homepage brief already pending or created this week is
 * left alone, and already-superseded rows are skipped. Dry-run by default.
 *
 *   Local mirror: NODE_ENV=production node_modules/.bin/tsx --env-file=.env.local scripts/apply-backlink-homepage-2026-W52.mjs
 *   Prod:         NODE_ENV=production DATABASE_URL="$(grep -m1 '^DATABASE_URL_PROD=' .env.local | cut -d= -f2- | tr -d '"')" \
 *                   node_modules/.bin/tsx --env-file=.env.local \
 *                   scripts/apply-backlink-homepage-2026-W52.mjs --execute
 *
 * Verify: the Backlinks panel on /admin/collections/seo-opportunities lists
 * "links → /" and #76, and no longer #77 or #78.
 */

import { gscQuery, isoDaysAgo } from '../src/lib/gsc';
import { fetchGa4PageEngagement, isGa4Configured, normaliseGa4Path } from '../src/lib/ga4';
import { buildLinkDraft, isBrandQuery, linkTargetKey } from '../src/app/api/cheatcode/lib/link-targets';
import { linkOpportunity, pageTotals, readLinkSettings } from '../src/app/api/cheatcode/lib/link-brief';
import { fetchExistingDocs, getPayloadClient, persistOpportunity } from '../src/app/api/cheatcode/lib/persist';
import { isoWeekLabel } from '../src/app/api/cheatcode/lib/types';

const EXECUTE = process.argv.includes('--execute');
const SUPERSEDE = [77, 78];
const HOME = 'https://hampshirepaddockmanagement.com/';
const now = new Date();
const today = now.toISOString().slice(0, 10);

const payload = await getPayloadClient();
const errors = [];
const log = (...a) => console.log(EXECUTE ? '' : '[dry-run]', ...a);

// ---------------------------------------------------------------- 1. supersede #77/#78
let freedLinks = 0;
for (const id of SUPERSEDE) {
  const doc = await payload.findByID({ collection: 'seo-opportunities', id, depth: 0 }).catch(() => null);
  if (!doc) { log(`#${id}: not found, skipped`); continue; }
  const lr = Number(doc.draftContent?.linksRequested ?? 0);
  freedLinks += lr;
  if (doc.type !== 'link_target') throw new Error(`#${id} is ${doc.type}, not link_target — refusing`);
  if (doc.status !== 'pending') { log(`#${id}: already ${doc.status}, skipped`); continue; }
  if (doc.placements?.length) throw new Error(`#${id} already has placements — refusing to supersede`);
  const note = `Superseded ${today} by Tom: replaced by the homepage brief. Click-uplift ranking put this page near the bottom (~2–3 extra clicks/yr from better positions)${id === 77 ? '; its top query "blocked drain paddock wood" is Paddock Wood, Kent' : ''}.`;
  log(`#${id} ${doc.query}: pending → superseded (${lr} link${lr === 1 ? '' : 's'} freed)`);
  if (EXECUTE) {
    await payload.update({
      collection: 'seo-opportunities',
      id,
      data: { status: 'superseded', decidedAt: now.toISOString(), notes: [doc.notes, note].filter(Boolean).join('\n') },
    });
  }
}
const links = Math.max(1, freedLinks || 3);

// ---------------------------------------------------------------- 2. homepage brief
const key = linkTargetKey('/');
const existingHome = await payload.find({
  collection: 'seo-opportunities',
  where: { and: [{ query: { equals: key } }, { status: { in: ['pending', 'approved'] } }] },
  limit: 1,
  depth: 0,
});
if (existingHome.docs.length) {
  log(`homepage brief already pending: #${existingHome.docs[0].id}, nothing to create`);
} else {
  const gscRange = { start: isoDaysAgo(28), end: isoDaysAgo(1) };
  const rows = await gscQuery({ startDate: gscRange.start, endDate: gscRange.end, dimensions: ['query', 'page'], rowLimit: 1000 });
  // Same per-query gates as rankLinkCandidates (pos 4–20, ≥10 impressions,
  // no brand), minus the split-query skip — that is the point of this brief.
  const queries = rows
    .filter((r) => r.keys?.[1] === HOME)
    .map((r) => ({ query: r.keys[0], impressions: r.impressions, clicks: r.clicks, position: r.position }))
    .filter((q) => q.position >= 3.5 && q.position <= 20 && q.impressions >= 10 && !isBrandQuery(q.query))
    .sort((a, b) => b.impressions - a.impressions);
  if (!queries.length) throw new Error('No qualifying homepage queries in the last 28 days — nothing to brief');
  const impressions = queries.reduce((s, q) => s + q.impressions, 0);
  let analytics = null;
  if (isGa4Configured()) {
    try {
      const ga4 = await fetchGa4PageEngagement(gscRange.start, gscRange.end);
      analytics = ga4.get(normaliseGa4Path(HOME)) ?? null;
    } catch (err) { errors.push(`GA4: ${err.message}`); }
  }
  const candidate = {
    page: HOME,
    path: '/',
    key,
    queries,
    impressions,
    clicks: queries.reduce((s, q) => s + q.clicks, 0),
    position: queries.reduce((s, q) => s + q.position * q.impressions, 0) / impressions,
    score: 0,
    analytics,
  };
  const settings = await readLinkSettings(payload, errors);
  const draft = buildLinkDraft(candidate, links, settings, now);
  try {
    const t = (await pageTotals(gscRange, [HOME])).get(HOME);
    if (t) draft.baseline = t;
  } catch (err) { errors.push(`baseline: ${err.message}`); }
  const opp = linkOpportunity(candidate, draft, isoWeekLabel(now), await fetchExistingDocs(payload));

  log(`create ${opp.query} (${opp.weekIdentified}): ${draft.linksRequested} links, target DA ${draft.targetDa} (band ${draft.daBand.min}–${draft.daBand.max})`);
  log(`  queries: ${queries.slice(0, 8).map((q) => `${q.query} ${q.impressions}i p${q.position.toFixed(1)}`).join('; ')}`);
  log(`  anchors: ${draft.anchors.map((a) => `${a.text} [${a.kind} ${a.share}%]`).join('; ')}`);
  log(`  plan:    ${draft.anchorPlan.join(' | ')}`);
  log(`  baseline: ${JSON.stringify(draft.baseline ?? null)}`);
  log(`  rationale: ${opp.rationale}`);
  if (EXECUTE) {
    const res = await persistOpportunity(payload, opp, `manual_${now.getTime()}`, 'pending', {
      notes: `Created ${today} at Tom's request to replace #77/#78 (click-uplift ranking: homepage is the best backlink target). Bypasses two Cheatcode gates on purpose: the split-query skip ("paddock maintenance" is shared with post 55) and the GA4 low-engagement gate. All-channel engagement is low because of Direct traffic (Nov-24→Dec-21: 221 of 256 sessions, 14% engaged, likely bots). Organic search visitors are 67% engaged (70% over 12 months).`,
    });
    log(`  created #${res.opportunityId}`);
  }
}

if (errors.length) console.warn('warnings:', errors);
console.log(EXECUTE ? 'Done.' : 'Dry run only — pass --execute to write.');
process.exit(0);
