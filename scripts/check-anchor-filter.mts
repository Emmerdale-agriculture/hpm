/**
 * scripts/check-anchor-filter.mts — table-driven check for Cheatcode's
 * backlink anchor filter (usableAnchor / anchorsFor in
 * src/lib/cheatcode). No test runner in this repo,
 * so: npm run check:cheatcode  → exits 1 on failure.
 */
import { usableAnchor } from '../src/lib/cheatcode/anchorText';
import { backlinkTargets } from '../src/lib/cheatcode/backlinks';
import { anchorMix, DEFAULT_LINK_SETTINGS } from '../src/lib/cheatcode/linkTargets';

const mk = (path: string, qs: string[]) => ({ path, queries: qs.map((query) => ({ query })) });
/** The anchors the real ranking gives a page with these searches. */
const anchors = (path: string, qs: string[]) =>
  backlinkTargets(
    qs.map((query, i) => ({ page: `https://hampshirepaddockmanagement.com${path}`, query, impressions: 100 - i, clicks: 0, position: 8 })),
    { siteHost: 'hampshirepaddockmanagement.com' },
  )[0].anchors;

// [path, page queries, query under test, expected usable?]
const CASES: Array<[string, string[], string, boolean]> = [
  // Real W49 briefs
  ['/notes/recognise-signs-your-paddock-needs-harrowing', ['harrowing is harming this ground', 'harrowing grass'], 'harrowing is harming this ground', false],
  ['/notes/recognise-signs-your-paddock-needs-harrowing', ['harrowing grass', 'grass harrowing'], 'harrowing grass', true],
  ['/notes/recognise-signs-your-paddock-needs-harrowing', ['what is harrowing', 'harrowing grass'], 'what is harrowing', false],
  ['/notes/spotting-and-fixing-paddock-drainage-issues', ['blocked drain paddock wood', 'paddock drainage'], 'blocked drain paddock wood', false],
  ['/notes/spotting-and-fixing-paddock-drainage-issues', ['blocked drain paddock wood', 'paddock drainage'], 'paddock drainage', true],
  ['/notes/land-drainage-do-your-fields-just-turn-into-swamps-after-a-bit-of-rain', ['mole plough pipe laying', 'pipe laying mole plough'], 'mole plough pipe laying', true],
  // Review findings: a variant must not vouch for itself
  ['/services/drainage', ['blocked drain paddock wood', 'blocked drains paddock wood', 'field drainage'], 'blocked drain paddock wood', false],
  ['/services/drainage', ['blocked drain paddock wood', 'blocked drains paddock wood', 'field drainage'], 'field drainage', true],
  // Core topic words need no corroboration; homepage has no slug support
  ['/services/harrowing', ['paddock harrowing', 'harrowing services'], 'paddock harrowing', true],
  ['/services/paddock-topping', ['paddock topping', 'grass cutting'], 'paddock topping', true],
  ['/', ['paddock management', 'paddock maintenance'], 'paddock management', true],
  // Short-word plurals / -ing forms
  ['/services/mole-ploughing', ['moles in paddock', 'mole ploughing'], 'moles in paddock', true],
  ['/services/weed-control', ['weeds in paddocks', 'paddock weed control'], 'weeds in paddocks', true],
  ['/services/mowing', ['field mowing', 'mow paddock'], 'mow paddock', true],
  // Service area + commercial modifiers are free; "near me" isn't link text
  ['/services/paddock-topping', ['paddock topping hampshire', 'paddock topping'], 'paddock topping hampshire', true],
  ['/services/paddock-topping', ['topping paddocks near me', 'paddock topping'], 'topping paddocks near me', false],
  ['/services/harrowing', ['how much does harrowing cost'], 'how much does harrowing cost', false],
  // Re-review: near-variants (one word added/dropped) can't vouch either
  ['/services/drainage', ['blocked drain paddock wood', 'blocked drain paddock wood kent'], 'blocked drain paddock wood', false],
  ['/services/drainage', ['drainage paddock wood', 'drainage company paddock wood'], 'drainage paddock wood', false],
  // Re-review: no 5-letter look-alikes of free words (real towns)
  ['/services/drainage', ['chippenham drainage', 'field drainage'], 'chippenham drainage', false],
  ['/services/drainage', ['hampstead drainage', 'field drainage'], 'hampstead drainage', false],
  ['/services/hedge-cutting', ['hedgehog care', 'hedge cutting'], 'hedgehog care', false],
  // Re-review: -ss words and their plurals
  ['/services/moss-control', ['moss control', 'mosses in paddock'], 'mosses in paddock', true],
  ['/services/ditching', ['ditches in fields', 'ditch clearance'], 'ditches in fields', true],
];

let failed = 0;
for (const [path, qs, q, want] of CASES) {
  const got = usableAnchor(q, mk(path, qs));
  if (got !== want) { failed++; console.log(`✗ ${path} "${q}": got ${got}, want ${want}`); }
}
// Mix-level: filler variants dedupe; no usable phrase → brand + URL only; the shares add up.
const texts = anchors('/notes/recognise-signs-your-paddock-needs-harrowing', ['harrowing grass', 'harrowing a field', 'harrowing fields']).map((a) => a.text);
if (new Set(texts).size !== texts.length || !texts.some((t) => t.includes('harrowing'))) { failed++; console.log('✗ dedupe:', texts); }
const none = anchors('/services/harrowing', ['how much does harrowing cost']);
if (none.some((a) => a.kind === 'exact' || a.kind === 'partial')) { failed++; console.log('✗ fallback:', none); }
for (const set of [none, anchors('/services/harrowing', ['paddock harrowing', 'harrowing services'])]) {
  const total = anchorMix(set, DEFAULT_LINK_SETTINGS).reduce((n, a) => n + a.share, 0);
  if (total !== 100) { failed++; console.log(`✗ shares add up to ${total}:`, set); }
}

console.log(failed ? `${failed} failed` : `all ${CASES.length + 4} checks passed`);
process.exit(failed ? 1 : 0);
