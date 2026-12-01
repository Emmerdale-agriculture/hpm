/**
 * scripts/check-link-outcomes.mts — checks for the whole-page backlink
 * verdict (wholePageVerdict in src/app/api/cheatcode/lib/outcomes.ts).
 * Run: npm run check:cheatcode  (exits 1 on failure)
 */
import { windowBefore } from '../src/app/api/cheatcode/lib/link-brief';
import { wholePageVerdict } from '../src/app/api/cheatcode/lib/outcomes';

const m = (impressions: number, clicks: number, position: number) => ({ impressions, clicks, position });
const CASES: Array<[string, ReturnType<typeof m>, ReturnType<typeof m> | null, string]> = [
  // Review scenario: links bring long-tail impressions at deep positions; average position dilutes.
  ['long-tail dilution is not "worse"', m(1000, 10, 8), m(3000, 18, 22), 'improved'],
  ['clicks up', m(756, 9, 9.9), m(800, 14, 9.5), 'improved'],
  ['clicks halve', m(756, 10, 9.9), m(700, 5, 10), 'worse'],
  ['impressions +60%, clicks flat', m(500, 2, 12), m(800, 2, 13), 'improved'],
  ['impressions -40%', m(500, 2, 12), m(290, 2, 11), 'worse'],
  ['same searches climb', m(500, 2, 12), m(520, 2, 9.5), 'improved'],
  ['same searches slip', m(500, 2, 9.5), m(520, 2, 12), 'worse'],
  ['noise', m(500, 4, 10), m(540, 5, 10.8), 'flat'],
  ['tiny clicks dip ignored', m(500, 3, 10), m(510, 1, 10.2), 'flat'],
  ['gone', m(500, 4, 10), null, 'gone'],
];
let failed = 0;
for (const [name, b, n, want] of CASES) {
  const got = wholePageVerdict(b, n);
  if (got !== want) { failed++; console.log(`✗ ${name}: got ${got}, want ${want}`); }
}
// The 28 days before a past link; a future date is capped at yesterday (GSC has no data yet).
const w = windowBefore(new Date('2026-10-15T12:00:00Z'));
if (w.start !== '2026-09-17' || w.end !== '2026-10-14') { failed++; console.log('✗ windowBefore', w); }
const f = windowBefore(new Date(Date.now() + 30 * 86_400_000));
if (f.end !== new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)) { failed++; console.log('✗ windowBefore future', f); }
console.log(failed ? `${failed} failed` : `all ${CASES.length + 2} checks passed`);
process.exit(failed ? 1 : 0);
