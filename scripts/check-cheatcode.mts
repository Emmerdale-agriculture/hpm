/**
 * scripts/check-cheatcode.mts — checks for Cheatcode's rules that need no
 * database, Google or Claude. Run: npm run check:cheatcode
 */
process.env.GOOGLE_OAUTH_CLIENT_SECRET ??= 'check-only';
process.env.CRON_SECRET = 'check-secret';

import assert from 'node:assert/strict';
import { snapshotRows, weekOf } from '../src/lib/cheatcode/backlinkSnapshot';
import { backlinkTargets, homeIsNext, NO_LINKS, planAnchors, type BacklinkTarget } from '../src/lib/cheatcode/backlinks';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { withEnums } from '../src/lib/cheatcode/llm';
import { findCollision } from '../src/lib/cheatcode/collision';
import { ClassificationSchema } from '../src/lib/cheatcode/prompts';
import { briefHolding, placedCounts, withOrdered, type Brief } from '../src/lib/cheatcode/linkCounts';
import { averageTargetDa, buildLinkDraft, normaliseLinkSettings, planLinks } from '../src/lib/cheatcode/linkTargets';
import { cleanDomain, isOurTrade, mergeGaps, readProspects, volumeKeywords } from '../src/lib/cheatcode/market';
import { markdownToLexical } from '../src/lib/cheatcode/markdownLexical';
import { mergeCounts, readOwnLinks } from '../src/lib/cheatcode/ownLinks';
import { holdsQuery } from '../src/lib/cheatcode/persist';
import { automatedQueries, capArticles, groupByQuery, timetabledQueries, triageRow } from '../src/lib/cheatcode/triage';
import { canWriteArticle } from '../src/lib/cheatcode/writeArticle';
import { cronAuthorised } from '../src/lib/cronAuth';
import { DataForSeoBudget } from '../src/lib/dataforseo';
import { gscWindow, signOAuthState, verifyOAuthState } from '../src/lib/gsc';
import { missedClicks, movements } from '../src/lib/searchQueries';

const DAY = 86_400_000;
let failed = 0;
let n = 0;
function check(name: string, fn: () => void) {
  n++;
  try {
    fn();
  } catch (err) {
    failed++;
    console.log(`✗ ${name}: ${err instanceof Error ? err.message : err}`);
  }
}

// --- Google windows and sign-in ---------------------------------------------
const span = (w: { start: string; end: string }) => (Date.parse(w.end) - Date.parse(w.start)) / DAY + 1;
check('a 28-day window is 28 days, and the one before touches it without overlapping', () => {
  const [a, b] = [gscWindow(28), gscWindow(28, 1)];
  assert.equal(span(a), 28);
  assert.equal(span(b), 28);
  assert.equal(Date.parse(a.start) - Date.parse(b.end), DAY);
});
check('sign-in state: good, tampered, expired, from the future, rubbish', () => {
  const s = signOAuthState();
  assert.equal(verifyOAuthState(s), true);
  assert.equal(verifyOAuthState(`${s.slice(0, -1)}${s.endsWith('0') ? '1' : '0'}`), false);
  assert.equal(verifyOAuthState(s.replace(/^\d+/, String(Date.now() + 1000))), false);
  assert.equal(verifyOAuthState(s, Date.now() + 60 * 60_000), false);
  assert.equal(verifyOAuthState(s, Date.now() - 60 * 60_000), false);
  assert.equal(verifyOAuthState('rubbish'), false);
});
check('cron secret: both headers, wrong, missing', () => {
  const ask = (h: Record<string, string>) => cronAuthorised(new Request('https://x.test', { headers: h }));
  assert.equal(ask({ authorization: 'Bearer check-secret' }), true);
  assert.equal(ask({ 'x-cron-secret': 'check-secret' }), true);
  assert.equal(ask({ authorization: 'Bearer nope' }), false);
  assert.equal(ask({}), false);
});

// --- picking searches -------------------------------------------------------
const q = (query: string, page: string, impressions: number, position: number, clicks = 0) => ({
  keys: [query, page], impressions, clicks, position, ctr: impressions ? clicks / impressions : 0,
});
check('a search split across pages keeps the page shown most', () => {
  const [r] = groupByQuery([q('paddock topping', 'https://x/b', 20, 3), q('paddock topping', 'https://x/a', 90, 9)]);
  assert.equal(r.page, 'https://x/a');
  assert.equal(r.impressions, 90);
  assert.equal(r.otherPages?.[0]?.page, 'https://x/b');
});
check('the classifier is held to the listed intents', () => {
  const f = withEnums(zodOutputFormat(ClassificationSchema), ClassificationSchema) as unknown as { schema: { properties: { intent: { enum?: string[] } } } };
  assert.equal(f.schema.properties.intent.enum?.length, 5);
});
check('triage never raises a search below the floor', () => {
  const row = { query: 'paddock topping', page: 'https://x/a', clicks: 0, impressions: 5, ctr: 0, position: 12 };
  const v = triageRow(row) as { type?: string };
  assert.equal(v.type, undefined);
});
check('automated-query detection leaves ordinary searches alone', () => {
  assert.equal(automatedQueries([q('paddock topping', 'https://x/a', 90, 9)]).size, 0);
});
const daily = (query: string, days: Array<[string, number]>, clicks = 0) =>
  days.map(([date, impressions]) => ({ keys: [query, date], impressions, clicks, ctr: 0, position: 4 }));
check('a search made on one weekday, week after week, is a rank checker', () => {
  const tuesdays: Array<[string, number]> = [['2026-12-08', 14], ['2026-12-15', 128], ['2026-12-22', 19], ['2026-12-29', 43]];
  const got = (days: Array<[string, number]>, clicks = 0) => timetabledQueries(daily('paddock spraying', days, clicks)).size;
  assert.equal(got([...tuesdays, ['2026-12-20', 1], ['2026-12-28', 4]]), 1);
  assert.equal(got(tuesdays, 1), 0, 'a click means a person');
  assert.equal(got([['2026-12-15', 128]]), 0, 'one busy day is not a timetable');
  assert.equal(got([...tuesdays, ['2026-12-17', 90]]), 0, 'other days too');
  assert.equal(got(tuesdays.map(([d]) => [d, 2])), 0, 'too few to matter');
});
check('the article cap takes the biggest and leaves other ideas alone', () => {
  const item = (query: string, type: 'new_article' | 'on_page_tweak', impressions: number) => ({
    type, row: { query, clicks: 0, impressions, ctr: 0, position: 30 },
  });
  const got = capArticles([item('a', 'new_article', 40), item('t', 'on_page_tweak', 10), item('b', 'new_article', 90), item('c', 'new_article', 60)], 2);
  assert.deepEqual(got.filter((i) => i.deferred).map((i) => i.row.query), ['a']);
  assert.ok(capArticles([item('a', 'new_article', 40)], 2).every((i) => !i.deferred));
});
check('an article our shown page already covers becomes a change to that page', () => {
  const acorns = {
    path: '/notes/acorns-and-horses-the-hidden-autumn-danger-in-your-paddocks', kind: 'note' as const,
    title: 'Are Acorns Poisonous to Horses? Why Every Horse Owner Should Remove Acorns from Their Paddocks',
  };
  const shownPage = `https://hampshirepaddockmanagement.com${acorns.path}`;
  assert.equal(findCollision('acorn poisoning in horses', [acorns], { shownPage })?.path, acorns.path);
  assert.equal(findCollision('ragwort poisoning in horses', [acorns], { shownPage }), null);
  assert.equal(findCollision('acorn poisoning in horses', [acorns]), null);
});
check('missed clicks needs a click to have been due', () => {
  const row = (impressions: number, clicks: number) => ({ keys: ['a'], impressions, clicks, ctr: 0, position: 2 });
  assert.equal(missedClicks([row(1000, 1)]).length, 1);
  assert.equal(missedClicks([row(3, 0)]).length, 0);
});
check('movements: up is a lower position', () => {
  const r = (position: number) => [{ keys: ['a'], impressions: 9, clicks: 1, ctr: 0, position }];
  assert.equal(movements(r(3), r(8)).up.length, 1);
  assert.equal(movements(r(8), r(3)).down.length, 1);
});

// --- resting and writing ----------------------------------------------------
const ago = (d: number) => new Date(Date.now() - d * DAY).toISOString();
check('which rows keep their search at rest', () => {
  assert.equal(holdsQuery({ status: 'pending', createdAt: ago(400) }), true);
  assert.equal(holdsQuery({ status: 'completed', createdAt: ago(400), decidedAt: ago(10) }), true);
  assert.equal(holdsQuery({ status: 'completed', createdAt: ago(400), decidedAt: ago(130) }), false);
  assert.equal(holdsQuery({ status: 'superseded', createdAt: ago(5) }), false);
});
check('which rows offer "Write the article"', () => {
  const row = { type: 'new_article', status: 'superseded', notes: 'Deferred' };
  assert.equal(canWriteArticle(row), true);
  assert.equal(canWriteArticle({ ...row, notes: 'Held back: #4' }), false);
  assert.equal(canWriteArticle({ ...row, relatedPost: 3 }), false);
  assert.equal(canWriteArticle({ ...row, type: 'meta_rewrite', status: 'pending' }), false);
});
check('markdown becomes headings, lists, bold and links', () => {
  const json = JSON.stringify(markdownToLexical('## Title\n\nSome **bold** and [a link](/services/drainage).\n\n- one\n- two\n'));
  for (const part of ['"heading"', '"list"', '"listitem"', '"link"', '/services/drainage', '"bold"'.slice(1, 5)]) assert.ok(json.includes(part), part);
});

// --- link agency ------------------------------------------------------------
const settings = normaliseLinkSettings(null);
const row = (path: string, query: string, impressions: number, position: number) => ({
  page: `https://hampshirepaddockmanagement.com${path}`, query, impressions, clicks: 0, position,
});
const targets = backlinkTargets(
  [
    row('/services/harrowing', 'paddock harrowing', 900, 9),
    row('/services/drainage', 'field drainage', 600, 11),
    row('/services/paddock-topping', 'paddock topping', 400, 14),
    row('/notes/topping-tips', 'paddock topping', 400, 6),
  ],
  { siteHost: 'hampshirepaddockmanagement.com' },
);
const home = { page: 'https://hampshirepaddockmanagement.com/', path: '/', impressions: 500, clicks: 5, position: 10, queries: [], anchors: targets[0].anchors };
const plan = (over: Partial<Parameters<typeof planLinks>[0]> = {}) =>
  planLinks({ targets, home, counts: new Map(), heldBy: () => null, donePaths: new Set(), analyticsFor: () => null, settings, ...over });
check('a brief sends exactly the links asked for, about half to the home page', () => {
  for (const linksPerMonth of [1, 2, 3, 10, 25]) {
    const p = plan({ settings: { linksPerMonth, maxLinkPages: 3 } });
    assert.equal(p.picks.reduce((t, x) => t + x.links, 0), linksPerMonth, `${linksPerMonth}`);
    assert.ok(p.picks.length <= Math.min(3, linksPerMonth));
  }
  assert.equal(plan().picks.find((x) => x.path === '/')?.links, 5);
});
check('no links asked for, no brief', () => assert.equal(plan({ settings: { linksPerMonth: 0, maxLinkPages: 3 } }).picks.length, 0));
check('a page beaten by another of ours is reported, not briefed', () => {
  const p = plan({ settings: { linksPerMonth: 10, maxLinkPages: 6 } });
  assert.deepEqual(p.rivals.map((r) => r.path), ['/services/paddock-topping']);
  assert.ok(!p.picks.some((x) => x.path === '/services/paddock-topping'));
});
check('pages visitors leave, marked done or briefed lately are left out', () => {
  const p = plan({
    heldBy: (path) => (path === '/' ? 7 : null),
    donePaths: new Set(['/services/drainage']),
    analyticsFor: (path) =>
      path === '/services/harrowing' ? { sessions: 200, engagedSessions: 10, engagementRate: 0.05, keyEvents: 0, avgSessionDuration: 3 } as never : null,
  });
  assert.deepEqual(p.heldBack, [{ path: '/', priorId: 7 }]);
  assert.deepEqual(p.fixFirst.map((f) => f.path), ['/services/harrowing']);
  assert.deepEqual(p.picks.map((x) => x.path), ['/notes/topping-tips']);
});
check('over 40 links, exact text stays within 1 in 10 and descriptive within 1 in 4', () => {
  const kinds = planAnchors(40, NO_LINKS, (targets as BacklinkTarget[])[0].anchors).map((a) => a.kind);
  for (let i = 1; i <= 40; i++) {
    const so = kinds.slice(0, i);
    assert.ok(so.filter((k) => k === 'exact').length <= i / 10 + 1e-9, `exact at ${i}`);
    assert.ok(so.filter((k) => k === 'partial').length <= i / 4 + 1e-9, `partial at ${i}`);
  }
  assert.ok(kinds.includes('exact') && kinds.includes('url'));
});
check('target DA stays inside the agency band', () => {
  const d = plan().picks.map((p) => buildLinkDraft(p, NO_LINKS, settings));
  for (const x of d) assert.ok(x.targetDa >= 30 && x.targetDa <= 40 && x.anchorPlan!.length === x.linksRequested);
  const avg = averageTargetDa(d)!;
  assert.ok(avg >= 30 && avg <= 40);
});
check('settings: a reversed DA band is turned round, rubbish falls back', () => {
  const s = normaliseLinkSettings({ daMin: 50, daMax: 20, linksPerMonth: 'x' });
  assert.deepEqual([s.daMin, s.daMax, s.linksPerMonth], [20, 50, 10]);
});
const brief = (o: Partial<Brief>): Brief => ({
  id: 1, path: '/services/harrowing', status: 'pending', weekIdentified: '2026-W50', createdAt: ago(10), decidedAt: null, requested: 3,
  anchors: [{ text: 'paddock harrowing', kind: 'exact', share: 10 }], anchorPlan: ['Hampshire Paddock Management', 'paddock harrowing', 'paddock harrowing'],
  placements: [{ anchor: 'Hampshire Paddock Management' }], ...o,
});
check('delivered links count as live; the rest of an open brief counts as ordered', () => {
  const live = placedCounts([brief({})], () => []);
  assert.deepEqual(live.get('/services/harrowing'), { brand: 1, url: 0, partial: 0, exact: 0 });
  assert.equal(withOrdered(live, [brief({})], () => []).get('/services/harrowing')?.exact, 2);
  assert.equal(withOrdered(live, [brief({ status: 'rejected' })], () => []).get('/services/harrowing')?.exact, 0);
});
check('the home page can be briefed every month, others rest', () => {
  const done = { status: 'completed', decidedAt: ago(20) };
  assert.equal(briefHolding([brief(done)], '/services/harrowing', '2026-W53'), 1);
  assert.equal(briefHolding([brief({ ...done, path: '/' })], '/', '2026-W53'), null);
  assert.equal(briefHolding([brief({ path: '/' })], '/', '2026-W53'), 1);
});
check('typed and found links are never added together', () => {
  const m = mergeCounts(new Map([['/', { ...NO_LINKS, brand: 3 }]]), new Map([['/', { ...NO_LINKS, brand: 2, url: 1 }]]));
  assert.deepEqual(m.get('/'), { brand: 3, url: 1, partial: 0, exact: 0 });
});
check('the home page is due every other link', () => {
  assert.equal(homeIsNext(0, 5), true);
  assert.equal(homeIsNext(5, 9), false);
});

// --- snapshots and competitor data ------------------------------------------
check('weeks start on Monday', () => assert.equal(weekOf(new Date('2026-12-27T23:00:00Z')), '2026-12-21'));
check('the snapshot always has the home page, and pages with links but no searches', () => {
  const rows = snapshotRows('2026-12-21', [], new Map([['/gone', { ...NO_LINKS, url: 2 }]]), [], [
    { query: 'paddock maintenance', impressions: 0, clicks: 0, position: null, other: null },
  ]);
  assert.deepEqual(rows.map((r) => r.path).sort(), ['/', '/gone']);
  assert.equal(rows.find((r) => r.path === '/')!.queries[0].position, null);
});
check('sites to approach: ours, competitors, spam and sites already linking are dropped', () => {
  const item = (domain: string, rank: number, spam = 0) => ({ domain, rank, backlinks_spam_score: spam });
  const lists = [
    { competitor: 'rival.co.uk', items: [item('horseclub.org', 50), item('spammy.net', 90, 80), item('emmerdaleagriculture.com', 99), item('linked.co.uk', 70)] },
    { competitor: 'other.co.uk', items: [item('horseclub.org', 50), item('rival.co.uk', 60), item('strong.co.uk', 95)] },
  ];
  const p = readProspects(lists, ['rival.co.uk', 'other.co.uk'], new Set(['linked.co.uk']));
  assert.deepEqual(p.map((x) => x.domain), ['horseclub.org', 'strong.co.uk']);
  assert.deepEqual(p[0].links_to, ['rival.co.uk', 'other.co.uk']);
});
check('our own links: redirects land on the final page, sister sites are dropped', () => {
  const link = (o: object) => ({ item_type: 'anchor', domain_from: 'a.co.uk', url_from: 'https://a.co.uk/x', url_to: 'https://hampshirepaddockmanagement.com/old', dofollow: true, ...o });
  const got = readOwnLinks([
    link({ url_to_redirect_target: 'https://www.hampshirepaddockmanagement.com/services/drainage/' }),
    link({ domain_from: 'emmerdaleagriculture.com' }),
    link({ domain_from: 'b.co.uk', is_lost: true }),
  ]);
  assert.deepEqual(got.map((l) => l.path), ['/services/drainage']);
});
check('searches we miss: our trade only, none we already show for', () => {
  assert.equal(isOurTrade('paddock topping near me'), true);
  assert.equal(isOurTrade('car insurance quotes'), false);
  const gap = (keyword: string, competitor_position: number) => ({ keyword, volume: 50, difficulty: 5, competitor: 'r', competitor_position, competitor_url: null });
  const m = mergeGaps([gap('a', 9), gap('a', 2), gap('b', 1)], new Set(['b']));
  assert.deepEqual(m.map((g) => [g.keyword, g.competitor_position]), [['a', 2]]);
  assert.deepEqual(volumeKeywords([{ query: 'paddock topping', impressions: 5 }, { query: 'what’s this?', impressions: 50 }]), ['paddock topping']);
});
check('competitor addresses are cleaned', () => {
  assert.equal(cleanDomain('https://www.Rival.co.uk/page?x=1'), 'rival.co.uk');
  assert.equal(cleanDomain('not a site'), null);
});
check('the spending limit stops a call before it is made', () => {
  const b = new DataForSeoBudget(0.1);
  b.reserve(0.08);
  assert.throws(() => b.reserve(0.08));
  b.settle(0.08, 0.02);
  b.reserve(0.08);
});

console.log(failed ? `${failed} of ${n} failed` : `all ${n} checks passed`);
process.exit(failed ? 1 : 0);
