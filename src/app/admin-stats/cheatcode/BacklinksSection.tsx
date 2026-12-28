import Link from 'next/link';
import { BacklinksPanel } from '@/payload/admin/BacklinksPanel';
import { Section } from '@/components/admin-stats/Section';
import s from '@/components/admin-stats/ui.module.css';
import {
  fits,
  homeIsNext,
  nextAnchor,
  NO_LINKS,
  totalLinks as sum,
  type Anchor,
  type AnchorCaps,
  type AnchorKind,
  type BacklinkTarget,
  type GoalPosition,
  type LinkCounts,
} from '@/lib/cheatcode/backlinks';
import { BACKLINK_DAYS, loadBacklinkTargets } from '@/lib/cheatcode/backlinks.server';
import { HOME_GOAL_SEARCHES, PAGE_TYPE_LABEL, whoLinks } from '@/lib/cheatcode/config';
import { isOpen, loadLinkState, withOrdered, type LinkState } from '@/lib/cheatcode/linkCounts';
import { readLinkSettings } from '@/lib/cheatcode/linkSettings';
import { capsOf } from '@/lib/cheatcode/linkTargets';
import { getPayloadClient } from '@/lib/cheatcode/persist';
import { dbOf } from '@/lib/cheatcode/store';
import { markBacklinkDoneAction, saveBacklinkCountsAction, undoBacklinkDoneAction } from './actions';

const KIND: Record<AnchorKind, string> = {
  brand: 'Brand',
  url: 'Bare URL',
  partial: 'Descriptive',
  exact: 'Exact match',
};

const KINDS: AnchorKind[] = ['brand', 'url', 'partial', 'exact'];

/** Other links still needed before one more of this kind fits its share. */
function linksUntil(kind: AnchorKind, c: LinkCounts, caps: AnchorCaps): number {
  const cap = kind === 'partial' || kind === 'exact' ? caps[kind] : 1;
  return Math.max(0, Math.ceil((c[kind] + 1) / cap - 1e-9) - sum(c) - 1);
}

function ordinal(n: number): string {
  if (n % 100 >= 11 && n % 100 <= 13) return 'th';
  return ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th';
}

const fmtLeads = (n: number) => (n < 0.05 ? 'under 0.1' : n.toFixed(1));
const fmtRate = (r: number) => `${(100 * r).toFixed(r < 0.01 ? 1 : 0)}%`;

/** Where a card's lead rate came from, in a few words. */
function leadBasis(t: BacklinkTarget): string {
  if (!t.lead) return '';
  return t.lead.basis === 'page'
    ? `this page: ${t.lead.leads} from ${t.lead.sessions} search visits`
    : `rate for ${PAGE_TYPE_LABEL[t.lead.type]}${t.lead.sessions > 0 ? `; this page has ${t.lead.leads} from ${t.lead.sessions} visits so far` : ''}`;
}

const fmtDate = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Europe/London' });

/**
 * Cheatcode › Backlinks: the pages links should point at, ranked by the
 * enquiries they are likely to win, each with the words to use; the home
 * page's own goal; and the link agency's open briefs. The agency's brief is
 * written from this same ranking (src/lib/cheatcode/linkBrief.ts).
 */
export async function BacklinksSection() {
  const payload = await getPayloadClient();
  let data: Awaited<ReturnType<typeof loadBacklinkTargets>> | null = null;
  let problem = '';
  try {
    data = await loadBacklinkTargets();
  } catch (err) {
    problem = err instanceof Error ? err.message : String(err);
  }
  // The agency's orders don't need Google, so they stay up when it is down.
  if (!data) {
    return (
      <Section id="links" title="Backlinks" figure="could not be read" warn>
        <p className={s.blocked}>Search Console could not be read: {problem}</p>
        <BacklinksPanel payload={payload} embedded />
      </Section>
    );
  }
  const { from, to, leads } = data;
  const leadsOk = 'sessions' in leads;
  const db = dbOf(payload);
  let state: LinkState;
  let snaps: { first: string | null; last: string | null };
  try {
    [state, [snaps]] = await Promise.all([
      loadLinkState(payload, data.searches),
      db.read<{ first: string | null; last: string | null }>(
        'select min(week) as first, max(week) as last from cheatcode.seo_backlink_snapshots',
      ),
    ]);
  } catch (err) {
    return (
      <Section id="links" title="Backlinks" figure="could not be read" warn>
        <p className={s.blocked}>The link counts could not be read: {err instanceof Error ? err.message : String(err)}</p>
        <BacklinksPanel payload={payload} embedded />
      </Section>
    );
  }
  const settings = await readLinkSettings(payload);
  const caps = capsOf(settings);
  const snapWeeks = snaps.first && snaps.last ? Math.round((Date.parse(snaps.last) - Date.parse(snaps.first)) / (7 * 86400000)) + 1 : 0;
  const { done, live: counts, typed } = state;
  // The next link's words allow for those the agency has been asked for but not delivered.
  const committed = withOrdered(counts, state.briefs, state.searchesOf);
  const donePaths = new Set(done.map((d) => d.path));
  const targets = data.targets.filter((t) => !donePaths.has(t.path)).slice(0, 15);
  const now = new Map(data.targets.map((t) => [t.path, t]));
  const countsOf = (path: string) => counts.get(path) ?? NO_LINKS;
  const committedOf = (path: string) => committed.get(path) ?? NO_LINKS;
  const typedOf = (path: string) => typed.get(path) ?? NO_LINKS;
  const total = (m: Map<string, LinkCounts>) => [...m.values()].reduce((n, c) => n + sum(c), 0);
  const openBriefs = state.briefs.filter(isOpen);
  const toPlace = openBriefs.reduce((n, b) => n + Math.max(0, b.requested - b.placements.length), 0);
  const all = [...counts.values()].reduce<LinkCounts>(
    (a, r) => ({ brand: a.brand + r.brand, url: a.url + r.url, partial: a.partial + r.partial, exact: a.exact + r.exact }),
    { ...NO_LINKS },
  );
  const allTotal = sum(all);
  const searches = [...new Set([...HOME_GOAL_SEARCHES, ...targets.flatMap((t) => t.topQueries.map((q) => q.query))])];
  // A search we don't show for yet has its volume with the searches we miss. Extras: the list is fine without them.
  const [volumeRows, homeSnaps] = await Promise.all([
    db
      .read<{ keyword: string; volume: number | null }>(
        `select keyword, volume from cheatcode.seo_keyword_gaps where keyword = any($1)
         union all select keyword, volume from cheatcode.seo_search_volumes where keyword = any($1)`,
        [searches],
      )
      .catch(() => []),
    db
      .read<{ week: string; queries: unknown }>(
        "select week, queries from cheatcode.seo_backlink_snapshots where path = '/' order by week desc limit $1",
        [HOME_WEEKS],
      )
      .catch(() => []),
  ]);
  const volumes = new Map<string, number | null>();
  for (const v of volumeRows) if (v.volume !== null || !volumes.has(v.keyword)) volumes.set(v.keyword, v.volume);
  const pct = (n: number) => `${Math.round((100 * n) / allTotal)}%`;

  return (
    <Section
      id="links"
      title="Backlinks"
      figure={`${targets.length} pages to win links for · ${allTotal} ${allTotal === 1 ? 'link' : 'links'} so far${toPlace ? ` · ${toPlace} with the agency` : ''}`}
    >
      <p className={s.metricHint}>
        Pages where a link from another site is likely to win the most {leadsOk ? 'enquiries' : 'clicks'}, best first. Open one
        for the words to use and to count the links it has had. The home page comes first as a goal of its own: about half
        of all links should go there.
      </p>
      {!leadsOk && (
        <p className={s.warnLine}>
          ⚠ Ranked on clicks, not enquiries: Google Analytics couldn’t be read ({leads.error}).
        </p>
      )}
      {allTotal > 0 && (
        <p className={s.metricHint}>
          All pages so far: brand {all.brand} ({pct(all.brand)}) · bare URL {all.url} ({pct(all.url)}) · descriptive{' '}
          {all.partial} ({pct(all.partial)}) · exact {all.exact} ({pct(all.exact)})
        </p>
      )}
      <Section id="links-how" title="How to read this">
        <p style={{ margin: '4px 0' }}>
          Pages that already rank for real searches but sit below the clicks (positions 3–40), from the last {BACKLINK_DAYS}{' '}
          days of Search Console ({fmtDate(from)} – {fmtDate(to)}), brand searches left out. They are ranked by the{' '}
          {leadsOk ? 'enquiries' : 'clicks'} links are most likely to win. For each search, the extra clicks the page would
          have had at position 3 are weighted by the chance of getting there from where it sits now (about 9 in 10 from
          position 6, a coin toss from 11, 1 in 5 from 20, 1 in 20 from 40), so a page a few places off the top of a search
          comes before a bigger one buried on page three.
          {leadsOk && (
            <>
              {' '}
              Those clicks are then multiplied by how often search visitors landing on that page go on to send an enquiry (Google
              Analytics, same days: {leads.leads} leads from {leads.sessions} search visits). Until a page has about 30 visits
              of its own it uses the rate for its kind of page, so a service page that turns visits into enquiries comes
              before an article that has never produced one.
            </>
          )}{' '}
          The order follows Search Console and Analytics, so it shifts as positions and leads move.
        </p>
        <p style={{ margin: '4px 0' }}>
          <strong>The home page</strong> is not ranked with the rest. Links to it build up the whole site, and it is the page meant to
          win “{HOME_GOAL_SEARCHES[0]}”. The half-and-half split is a judgement, not a measurement.
        </p>
        <p style={{ margin: '4px 0' }}>
          <strong>Anchor mix.</strong> Most links should say the business name or the bare address, at most{' '}
          {settings.partialMaxPct}% the descriptive anchor and at most {settings.exactMaxPct}% the exact search phrase. A profile
          full of exact-match anchors is what Google’s link-spam systems look for, and it can sink the page instead of lifting
          it. The limits, like the DA band, are in{' '}
          <Link href="/admin/globals/cheatcode-settings">Cheatcode settings</Link>.
        </p>
        <p className={s.dim} style={{ margin: '4px 0' }}>
          {snapWeeks > 0
            ? `Positions and link counts recorded weekly since ${fmtDate(snaps.first!)} (${snapWeeks} ${snapWeeks === 1 ? 'week' : 'weeks'}), to measure what links actually do and replace the guessed odds above.`
            : 'Positions and link counts are recorded every Monday from now on, to measure what links actually do and replace the guessed odds above.'}
        </p>
        <p className={s.dim} style={{ margin: '4px 0' }}>
          Google expects a link that was paid for to be marked rel=“sponsored”, and may ignore or act against ones that
          aren’t. Refreshed every six hours.
        </p>
        <p style={{ margin: '8px 0 4px' }}>
          <strong>Counting.</strong> Links are counted from three places: ones ticked off as delivered by the agency, ones
          DataForSEO finds each month (it misses some and runs weeks behind), and ones you type in here. The highest number of
          each kind is used, so a link is never counted twice. The highlighted anchor is the one the next link should use; it
          allows for links the agency has been asked for but not delivered.
        </p>
      </Section>

      <Section
        id="links-agency"
        title="Link agency"
        figure={openBriefs.length ? `${toPlace} to place across ${openBriefs.length} ${openBriefs.length === 1 ? 'brief' : 'briefs'}` : 'no brief open'}
      >
        <p className={s.metricHint}>
          The monthly run writes the brief from the list below ({settings.linksPerMonth}{' '}
          {settings.linksPerMonth === 1 ? 'link' : 'links'} a month, DA {settings.daMin}–{settings.daMax}), about half of it for the
          home page. <Link href="/admin-stats/backlinks">Make a campaign now or copy the brief</Link>.
        </p>
        <BacklinksPanel payload={payload} embedded />
      </Section>

      <HomeGoal
        positions={data.home.positions}
        anchors={data.home.anchors}
        counts={countsOf('/')}
        typed={typedOf('/')}
        committed={committedOf('/')}
        allLinks={allTotal}
        allCommitted={total(committed)}
        caps={caps}
        volumes={volumes}
        weeks={homeSnaps.reverse()}
      />

      {targets.length === 0 && <p className={s.dim}>No page is in range yet.</p>}

      {targets.map((t, i) => (
        <Section
          key={t.page}
          id={`link-${i + 1}`}
          title={`${i + 1}. ${t.path}`}
          figure={`≈${t.leads !== null ? `${fmtLeads(t.leads)} more leads` : `${Math.round(t.likely)} more clicks`} · ${sum(countsOf(t.path))} built`}
        >
          <div className={s.opp}>
          <p className={s.dim} style={{ margin: '4px 0' }}>
            <a href={t.page}>Open the page</a> · pos {t.position.toFixed(1)} · {t.impressions} impr · {t.clicks} {t.clicks === 1 ? 'click' : 'clicks'} over the {BACKLINK_DAYS} days
          </p>
          <p style={{ margin: '4px 0' }}>
            {t.leads !== null && t.lead ? (
              <>
                <strong>Likely ≈{fmtLeads(t.leads)} more {t.leads >= 0.95 && t.leads < 1.05 ? 'lead' : 'leads'}</strong> a quarter
                from ≈{Math.round(t.likely)} more clicks{' '}
                <span className={s.dim}>
                  (≈{Math.round(t.gain)} if every search reached position 3) · {fmtRate(t.lead.rate)} of search visits become a lead
                  ({leadBasis(t)})
                </span>
              </>
            ) : (
              <>
                <strong>Likely ≈{Math.round(t.likely)} more clicks</strong> a quarter{' '}
                <span className={s.dim}>(≈{Math.round(t.gain)} if every search reached position 3)</span>
              </>
            )}
          </p>
          {t.rival && (
            <p className={s.warnLine}>
              ⚠ {t.rival.path} is already at position {t.rival.position.toFixed(0)} for “{t.rival.query}”. Decide which page should
              own that search before pointing links here; the agency’s brief leaves this one out until then.
            </p>
          )}
          <CountsForm path={t.path} anchors={t.anchors} counts={countsOf(t.path)} committed={committedOf(t.path)} typed={typedOf(t.path)} caps={caps} />
          <p style={{ margin: '4px 0' }}>
            <strong>Searches it shows for:</strong>{' '}
            {t.topQueries
              .map((q) => {
                const v = volumes.get(q.query);
                return `“${q.query}” (${q.impressions}, pos ${q.position.toFixed(0)}${v ? `, ${v.toLocaleString('en-GB')} a month UK-wide` : ''})`;
              })
              .join(' · ')}
          </p>
          <p className={s.why} style={{ margin: '4px 0' }}>
            <strong>Who might link:</strong> {t.whoLinks}
          </p>
          <form action={markBacklinkDoneAction} className={s.decide}>
            <input type="hidden" name="path" value={t.path} />
            <input name="note" placeholder="Note, e.g. which sites linked (optional)" aria-label="Note (optional)" className={s.decideNote} />
            <button type="submit" className={s.btnGo}>
              Mark done
            </button>
          </form>
          </div>
        </Section>
      ))}

      {done.length > 0 && (
        <Section id="links-done" title="Links built" figure={done.length}>
          <p className={s.dim} style={{ margin: '4px 0 8px' }}>
            Off the list above, so the next page moves up. Where Search Console still has the page, its position now is shown, to
            see whether the links moved it.
          </p>
          {done.map((d) => {
            const live = now.get(d.path);
            const c = countsOf(d.path);
            const total = sum(c);
            return (
              <form key={d.path} action={undoBacklinkDoneAction} className={s.decide} style={{ alignItems: 'baseline' }}>
                <input type="hidden" name="path" value={d.path} />
                <span>
                  <a href={d.path}>{d.path}</a>{' '}
                  <span className={s.dim}>
                    · done{' '}
                    {new Date(d.done_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/London' })}
                    {live ? ` · now pos ${live.position.toFixed(1)}, ${live.impressions} impr` : ''}
                    {total > 0
                      ? ` · ${total} ${total === 1 ? 'link' : 'links'} (brand ${c.brand}, URL ${c.url}, descriptive ${c.partial}, exact ${c.exact})`
                      : ''}
                  </span>
                  {d.note && <span> · {d.note}</span>}
                </span>
                <button type="submit" className={s.btnStop}>
                  Undo
                </button>
              </form>
            );
          })}
        </Section>
      )}
    </Section>
  );
}

/** Weekly positions shown on the home page card. */
const HOME_WEEKS = 8;

/** A goal search's position in one weekly snapshot; undefined if that week didn't record it. */
function weekPosition(queries: unknown, query: string): number | null | undefined {
  if (!Array.isArray(queries)) return undefined;
  const q = queries.find((x) => x && typeof x === 'object' && (x as { query?: unknown }).query === query) as
    | { position?: number | null }
    | undefined;
  return q?.position;
}

/** The home page's long-term goal: position 1 for its searches, and half the links. */
function HomeGoal({
  positions,
  anchors,
  counts,
  typed,
  committed,
  allLinks,
  allCommitted,
  caps,
  volumes,
  weeks,
}: {
  positions: GoalPosition[];
  anchors: Anchor[];
  counts: LinkCounts;
  typed: LinkCounts;
  /** Counts with the agency's undelivered links added. */
  committed: LinkCounts;
  allLinks: number;
  allCommitted: number;
  caps: AnchorCaps;
  volumes: Map<string, number | null>;
  weeks: { week: string; queries: unknown }[];
}) {
  const built = sum(counts);
  const main = positions[0];
  const place = main.position === null ? 'not showing yet' : `position ${main.position.toFixed(0)}`;
  return (
    <Section id="link-home" title={`Goal: home page first for “${main.query}”`} figure={`${place} · ${built} built`}>
      <div className={s.opp}>
        <p style={{ margin: '4px 0' }}>
          <strong>
            {built} of {allLinks} {allLinks === 1 ? 'link' : 'links'} so far
            {allLinks > 0 && ` (${Math.round((100 * built) / allLinks)}%)`} go to the home page; aim for about half.
          </strong>{' '}
          {homeIsNext(sum(committed), allCommitted)
            ? 'Point the next link you can choose here.'
            : 'It has its share: point the next link you can choose at a page in the list below.'}
        </p>
        <div style={{ overflowX: 'auto' }}>
          <table className={s.goal}>
            <thead>
              <tr>
                <th>Search</th>
                <th>UK a month</th>
                <th>Home page, last {BACKLINK_DAYS} days</th>
                <th>Our other page shown most</th>
                <th>Home page by week</th>
              </tr>
            </thead>
            <tbody>
              {positions.map((g) => {
                const history = weeks.flatMap((w) => {
                  const p = weekPosition(w.queries, g.query);
                  return p === undefined ? [] : [`${fmtDate(w.week)}: ${p === null ? 'not showing' : p.toFixed(0)}`];
                });
                return (
                  <tr key={g.query}>
                    <td>
                      <strong>{g.query}</strong>
                    </td>
                    <td data-label="UK a month">{volumes.get(g.query)?.toLocaleString('en-GB') ?? '–'}</td>
                    <td data-label={`Home page, last ${BACKLINK_DAYS} days`}>
                      {g.position === null
                        ? 'not showing'
                        : `${g.position.toFixed(0)} (shown ${g.impressions} ${g.impressions === 1 ? 'time' : 'times'})`}
                    </td>
                    <td data-label="Our other page shown most">
                      {g.other
                        ? `${g.other.path} at ${g.other.position.toFixed(0)} (${g.other.impressions} ${g.other.impressions === 1 ? 'time' : 'times'})`
                        : 'none'}
                    </td>
                    <td data-label="Home page by week">{history.length > 0 ? history.join(' · ') : 'from the next Monday record'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className={s.dim} style={{ margin: '4px 0' }}>
          “Not showing” means Search Console has no record of it, and it leaves out very rare searches. Each weekly figure covers
          the 28 days before it.
        </p>
        <CountsForm path="/" anchors={anchors} counts={counts} committed={committed} typed={typed} caps={caps} />
        <p className={s.why} style={{ margin: '4px 0' }}>
          <strong>Who might link:</strong> {whoLinks('/')}
        </p>
      </div>
    </Section>
  );
}

/**
 * One page's anchors with a links-built count each, the share so far, and
 * which anchor the next link should use (highlighted). The boxes hold what
 * was typed; `counts` also takes in links found or delivered.
 */
function CountsForm({
  path,
  anchors,
  counts: c,
  committed,
  typed,
  caps,
}: {
  path: string;
  anchors: Anchor[];
  counts: LinkCounts;
  committed: LinkCounts;
  typed: LinkCounts;
  caps: AnchorCaps;
}) {
  const total = sum(c);
  const next = nextAnchor(
    committed,
    anchors.map((a) => a.kind),
    caps,
  );
  const nth = sum(committed) + 1;
  const nextText = anchors.find((a) => a.kind === next)?.text;
  return (
    <form action={saveBacklinkCountsAction}>
      <input type="hidden" name="path" value={path} />
      {/* A kind this page has no anchor for keeps its count. */}
      {KINDS.filter((k) => !anchors.some((a) => a.kind === k)).map((k) => (
        <input key={k} type="hidden" name={k} value={typed[k]} />
      ))}
      <table className={s.anchors}>
        <thead>
          <tr>
            <th>Anchor text</th>
            <th>Kind</th>
            <th>Share of links</th>
            <th>Links built</th>
          </tr>
        </thead>
        <tbody>
          {anchors.map((a) => {
            const wait = fits(a.kind, committed, caps) ? 0 : linksUntil(a.kind, committed, caps);
            return (
              <tr key={a.kind} className={a.kind === next ? s.nextAnchor : undefined}>
                <td>
                  <code>{a.text}</code>
                </td>
                <td>{KIND[a.kind]}</td>
                <td>
                  {a.share}
                  {total > 0 && <span className={s.dim}> · now {Math.round((100 * c[a.kind]) / total)}%</span>}
                  {wait > 0 && (
                    <span className={s.dim}>
                      {' '}
                      · not yet: {wait} other {wait === 1 ? 'link' : 'links'} first
                    </span>
                  )}
                </td>
                <td>
                  <input
                    type="number"
                    name={a.kind}
                    min={0}
                    max={10000}
                    step={1}
                    inputMode="numeric"
                    defaultValue={typed[a.kind]}
                    aria-label={`${KIND[a.kind]} links built`}
                    className={s.countInput}
                  />
                  {c[a.kind] > typed[a.kind] && <span className={s.dim}> {c[a.kind]} found</span>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className={s.decide} style={{ marginTop: 0 }}>
        <span style={{ flex: '1 1 220px' }}>
          <strong>
            Next link ({nth}
            {ordinal(nth)}):
          </strong>{' '}
          {KIND[next].toLowerCase()}
          {nextText && (
            <>
              {' '}
              – <code>{nextText}</code>
            </>
          )}
        </span>
        <button type="submit" className={s.btnGo}>
          Save counts
        </button>
      </div>
    </form>
  );
}
