import { isDataForSeoConfigured } from '@/lib/dataforseo';
import { MAX_COMPETITORS } from '@/lib/cheatcode/market';
import { counts as linkCounts, type OwnLink } from '@/lib/cheatcode/ownLinks';
import { MONTHLY_LIMIT_USD, spentThisMonth } from '@/lib/cheatcode/market.server';
import { getPayloadClient } from '@/lib/cheatcode/persist';
import { dbOf } from '@/lib/cheatcode/store';
import { Section } from '@/components/admin-stats/Section';
import { PendingButton } from '@/components/admin-stats/PendingButton';
import s from '@/components/admin-stats/ui.module.css';
import { addCompetitorAction, decideGapAction, decideProspectAction, refreshMarketAction, removeCompetitorAction } from './actions';

const SHOW = 40;
const SHOW_LINKS = 100;

const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/London' });

/** DataForSEO's 0–100 difficulty in words. */
const hardness = (d: number) => (d < 15 ? 'easy' : d < 35 ? 'moderate' : d < 60 ? 'hard' : 'very hard');

type Run = { started_at: string; finished_at: string | null; cost_usd: number; own_links: number | null; errors: string[] };
type Site = { domain: string; rank: number; links_to: string[]; decided_at: string | null };
type Missed = {
  keyword: string;
  volume: number;
  difficulty: number | null;
  competitor: string;
  competitor_position: number | null;
  competitor_url: string | null;
};

async function load() {
  const db = dbOf(await getPayloadClient());
  const [competitors, own, prospects, approached, missed, [{ n: missedTotal }], [run], spent] = await Promise.all([
    db.read<{ domain: string }>('select domain from cheatcode.seo_competitors order by added_at, domain'),
    db.read<OwnLink>('select * from cheatcode.seo_own_links order by rank desc, domain, path limit 1000'),
    db.read<Site>("select * from cheatcode.seo_link_prospects where status = 'new' limit 500"),
    db.read<Site>("select * from cheatcode.seo_link_prospects where status = 'contacted' order by decided_at desc limit 200"),
    db.read<Missed>("select * from cheatcode.seo_keyword_gaps where status = 'new' order by volume desc, keyword limit $1", [SHOW]),
    db.read<{ n: number }>("select count(*) as n from cheatcode.seo_keyword_gaps where status = 'new'"),
    db.read<Run | undefined>('select * from cheatcode.seo_market_runs order by started_at desc limit 1'),
    spentThisMonth(db),
  ]);
  return { competitors, own, prospects, approached, missed, missedTotal, run, spent };
}

/**
 * Cheatcode's outside data (DataForSEO): the links we have, sites that link to competitors but
 * not to us, searches they show for and we don't, and the competitor list
 * both are built from.
 */
export async function MarketSections() {
  let data: Awaited<ReturnType<typeof load>>;
  try {
    data = await load();
  } catch (err) {
    return (
      <Section id="market" title="Links we have, sites to approach, competitors" figure="could not be read" warn>
        <p className={s.blocked}>Could not read these: {err instanceof Error ? err.message : String(err)}</p>
      </Section>
    );
  }
  const ready = isDataForSeoConfigured();
  const { competitors, own, approached, missed, missedTotal, run, spent } = data;
  const newSites = data.prospects.sort((a, b) => b.links_to.length - a.links_to.length || b.rank - a.rank);
  const linking = new Set(own.map((l) => l.domain));
  // Runs before this list existed have no figure for it.
  const linksRead = run?.own_links != null;
  const waiting = run ? 'None found.' : ready ? 'Nothing yet: press Refresh links and competitors, above.' : 'Nothing yet: DataForSEO isn’t connected.';

  return (
    <>
      {/* Not folded: inside Competitors, at the foot of the page, nobody found it. */}
      {ready && (
        <form className={s.decide} style={{ margin: '16px 0 12px' }}>
          <PendingButton formAction={refreshMarketAction} className={s.btnGo} pendingLabel="Refreshing… up to a minute">
            Refresh links and competitors
          </PendingButton>
          <span className={s.dim}>
            {run ? `Last refreshed ${fmtDate(run.started_at)} for $${run.cost_usd.toFixed(2)}. ` : ''}
            Runs by itself on the 2nd of each month.
            {` $${spent.toFixed(2)} spent this month; it stops at $${MONTHLY_LIMIT_USD}.`}
          </span>
        </form>
      )}
      {run?.errors.map((e) => (
        <p key={e} className={s.blocked}>
          Last refresh: {e}
        </p>
      ))}
      <Section
        id="own-links"
        title="Links we have"
        figure={own.length || linksRead ? `${linking.size} ${linking.size === 1 ? 'site links' : 'sites link'} to us` : 'not run yet'}
      >
        <p className={s.metricHint}>
          Links from other sites that DataForSEO has found, strongest site first (out of 1,000). One line per site and page.
          Those that count are added to the link counts under Backlinks. It misses some and new ones can take weeks to show.
        </p>
        {own.length === 0 && <div className={s.empty}>{linksRead ? 'None found.' : ready ? 'Nothing yet: press Refresh links and competitors, above.' : waiting}</div>}
        {own.slice(0, SHOW_LINKS).map((l) => (
          <div key={`${l.domain} ${l.path}`} className={s.marketRow}>
            <span className={s.marketText}>
              <a href={l.url_from} target="_blank" rel="noopener noreferrer nofollow">
                {l.domain}
              </a>{' '}
              → {l.path}{' '}
              <span className={s.dim}>
                · {l.anchor ? `“${l.anchor}”` : 'no words'} · strength {l.rank}
                {l.first_seen && ` · first seen ${fmtDate(l.first_seen)}`}
                {!linkCounts(l) && ` · not counted: ${l.dofollow ? 'looks like spam' : 'nofollow, so Google gives it little weight'}`}
              </span>
            </span>
          </div>
        ))}
        {own.length > SHOW_LINKS && <p className={s.metricHint}>The strongest {SHOW_LINKS} of {own.length}.</p>}
      </Section>

      <Section id="sites" title="Sites to approach" figure={run ? `${newSites.length} to try · ${approached.length} contacted` : 'not run yet'}>
        <p className={s.metricHint}>
          They link to a competitor but not to us, so they already link to businesses like ours. Those linking to the most
          competitors come first, then the stronger site (strength is out of 1,000).
        </p>
        {newSites.length === 0 && <div className={s.empty}>{competitors.length === 0 ? 'Add a competitor below first.' : waiting}</div>}
        {newSites.slice(0, SHOW).map((p) => (
          <form key={p.domain} className={s.marketRow}>
            <input type="hidden" name="domain" value={p.domain} />
            <span className={s.marketText}>
              <a href={`https://${p.domain}`} target="_blank" rel="noopener noreferrer nofollow">
                {p.domain}
              </a>{' '}
              <span className={s.dim}>
                · strength {p.rank} · links to {p.links_to.join(', ')}
              </span>
            </span>
            <button type="submit" formAction={decideProspectAction.bind(null, 'contacted')} className={s.btnGo}>
              Contacted
            </button>
            <button type="submit" formAction={decideProspectAction.bind(null, 'dismissed')} className={s.btnStop}>
              Not for us
            </button>
          </form>
        ))}
        {newSites.length > SHOW && <p className={s.metricHint}>The best {SHOW}. Deciding on one brings up the next.</p>}
        {approached.length > 0 && (
          <Section id="sites-contacted" title="Contacted" figure={approached.length}>
            {approached.map((p) => (
              <form key={p.domain} action={decideProspectAction.bind(null, 'new')} className={s.marketRow}>
                <input type="hidden" name="domain" value={p.domain} />
                <span className={s.marketText}>
                  {p.domain} {p.decided_at && <span className={s.dim}>· {fmtDate(p.decided_at)}</span>}
                  {linking.has(p.domain) && <strong> · links to us now</strong>}
                </span>
                <button type="submit" className={s.btnStop}>
                  Undo
                </button>
              </form>
            ))}
          </Section>
        )}
      </Section>

      <Section id="missed" title="Searches we miss" figure={run ? `${missedTotal} found` : 'not run yet'}>
        <p className={s.metricHint}>
          A competitor is in Google’s top 30 for these and we haven’t shown up at all in 90 days. Searches a month are for the
          whole UK.
        </p>
        {missed.length === 0 && <div className={s.empty}>{competitors.length === 0 ? 'Add a competitor below first.' : waiting}</div>}
        {missed.map((g) => (
          <form key={g.keyword} action={decideGapAction} className={s.marketRow}>
            <input type="hidden" name="keyword" value={g.keyword} />
            <span className={s.marketText}>
              <strong>{g.keyword}</strong>{' '}
              <span className={s.dim}>
                · {g.volume.toLocaleString('en-GB')} a month
                {g.difficulty !== null && ` · ${hardness(g.difficulty)} to rank for`} ·{' '}
                {g.competitor_url && /^https?:\/\//.test(g.competitor_url) ? (
                  <a href={g.competitor_url} target="_blank" rel="noopener noreferrer nofollow">
                    {g.competitor}
                  </a>
                ) : (
                  g.competitor
                )}
                {g.competitor_position !== null && ` is number ${g.competitor_position}`}
              </span>
            </span>
            <button type="submit" className={s.btnStop}>
              Not for us
            </button>
          </form>
        ))}
        {missedTotal > SHOW && <p className={s.metricHint}>The biggest {SHOW}.</p>}
      </Section>

      <Section
        id="market"
        title="Competitors"
        figure={!ready ? 'DataForSEO not connected' : run?.errors.length ? 'last refresh had a problem' : `${competitors.length} watched`}
        warn={!ready || Boolean(run?.errors.length)}
      >
        <p className={s.metricHint}>
          Sites to approach and Searches we miss are built from these sites, the next time you refresh. Pick ones after the
          same customers; a big general site brings in links and searches that have nothing to do with us. Up to {MAX_COMPETITORS}.
        </p>
        {competitors.map((c) => (
          <form key={c.domain} action={removeCompetitorAction} className={s.marketRow}>
            <input type="hidden" name="domain" value={c.domain} />
            <span className={s.marketText}>{c.domain}</span>
            <button type="submit" className={s.btnStop}>
              Remove
            </button>
          </form>
        ))}
        {competitors.length < MAX_COMPETITORS && (
          <form action={addCompetitorAction} className={s.decide}>
            <input name="domain" required placeholder="example.co.uk" aria-label="Competitor’s website" autoCapitalize="none" autoCorrect="off" inputMode="url" className={s.decideNote} />
            <button type="submit" className={s.btnGo}>
              Add
            </button>
          </form>
        )}
        {!ready && (
          <p className={s.metricHint}>
            To switch this on, open an account at dataforseo.com, add credit, then put the API login and password (its API Access
            page) into Vercel as DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD and redeploy.
          </p>
        )}
      </Section>
    </>
  );
}
