import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { configuredSiteUrl, getConnectedEmail, GSC_LAG_DAYS, gscQuery, gscQueryAll, gscWindow, listSites } from '@/lib/gsc';
import { DOMAIN } from '@/lib/cheatcode/config';
import { adminStatsGuard } from '@/components/admin-stats/guard';
import { SubNav } from '@/components/admin-stats/SubNav';
import { AdminTable, Tile } from '@/components/admin-stats/ui';
import { Section } from '@/components/admin-stats/Section';
import { TimeSeriesChart } from '@/components/admin-stats/TimeSeriesChart';
import { QuerySections } from '@/components/admin-stats/QuerySections';
import { PageSections } from '@/components/admin-stats/PageSections';
import { Delta, fmtNumber, fmtPct, fmtPosition, pathOf, type Totals } from '@/components/admin-stats/format';
import s from '@/components/admin-stats/ui.module.css';
import styles from './admin-stats.module.css';

export const metadata: Metadata = {
  title: 'Google performance — HPM Admin',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

const RANGE_DAYS = 28;
const CHART_DAYS = 90;

const NONE: Totals = { clicks: 0, impressions: 0, ctr: 0, position: 0 };

/**
 * How Google sees the site: one set of reads, the long lists folded. Each
 * read stands alone, so one Google refuses blanks only its own part.
 */
export default async function SeoPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  // Set by the Google callback.
  const connectError = typeof sp.gsc_error === 'string' ? sp.gsc_error : null;
  const connectBanner = connectError && (
    <section className={styles.error}>
      <h2>Google didn&rsquo;t connect</h2>
      <pre>{connectError}</pre>
    </section>
  );

  const { block } = await adminStatsGuard('/admin-stats');
  if (block) {
    return (
      <>
        {connectBanner}
        {block}
      </>
    );
  }

  const { start: startDate, end: endDate } = gscWindow(RANGE_DAYS);
  const before = gscWindow(RANGE_DAYS, 1);
  const chart = gscWindow(CHART_DAYS);
  const now = { startDate, endDate };
  const prev = { startDate: before.start, endDate: before.end };

  // Settled, not all: one refused read blanks its own part of the page.
  const reads = await Promise.allSettled([
    gscQuery({ ...now, dimensions: [], rowLimit: 1 }),
    gscQuery({ ...prev, dimensions: [], rowLimit: 1 }),
    gscQuery({ startDate: chart.start, endDate: chart.end, dimensions: ['date'], rowLimit: 1000 }),
    gscQueryAll({ ...now, dimensions: ['query'] }),
    gscQueryAll({ ...prev, dimensions: ['query'] }),
    gscQueryAll({ ...now, dimensions: ['page'] }),
    gscQueryAll({ ...prev, dimensions: ['page'] }),
  ]);
  const [totalsNow, totalsPrev, byDay, queries, queriesPrev, pages, pagesPrev] = reads.map((r) =>
    r.status === 'fulfilled' ? r.value : null,
  );
  const errors = [
    ...new Set(
      reads.flatMap((r) => (r.status === 'rejected' ? [r.reason instanceof Error ? r.reason.message : String(r.reason)] : [])),
    ),
  ];
  // On an error (typically a 403 property mismatch), list the properties this
  // account can see, so the right GSC_SITE_URL is obvious.
  const [connectedEmail, sites] = await Promise.all([
    getConnectedEmail().catch(() => null),
    errors.length ? listSites().catch(() => null) : null,
  ]);

  const t = totalsNow && (totalsNow[0] ?? NONE);
  const p = totalsPrev && (totalsPrev[0] ?? NONE);
  const tile = (key: keyof Totals, label: string, fmt: (n: number) => string) => (
    <Tile
      value={t ? fmt(t[key]) : '—'}
      label={label}
      hint={
        t && p ? (
          <>
            <Delta now={t[key]} before={p[key]} invert={key === 'position'} /> was {fmt(p[key])}
          </>
        ) : (
          'could not be read'
        )
      }
    />
  );
  const series = (byDay ?? [])
    .map((r) => ({ date: r.keys?.[0] ?? '', clicks: r.clicks, impressions: r.impressions }))
    .filter((d) => d.date)
    .sort((a, b) => a.date.localeCompare(b.date));

  return (
    <main className={s.page}>
      <SubNav active="/admin-stats" />
      <h1 className={s.h1}>Google performance</h1>
      <p className={s.sub}>
        How the site does in Google search: the last {RANGE_DAYS} days ({startDate} → {endDate}) against the{' '}
        {RANGE_DAYS} before. Google runs {GSC_LAG_DAYS} days behind.
      </p>

      {sp.gsc_connected === '1' && <section className={styles.successBanner}>Connected to Google ✓</section>}
      {connectBanner}
      {errors.length > 0 && <GscErrors errors={errors} sites={sites} />}

      <div className={s.metricGrid}>
        {tile('clicks', 'Clicks', fmtNumber)}
        {tile('impressions', 'Times shown', fmtNumber)}
        {tile('ctr', 'Click rate', fmtPct)}
        {tile('position', 'Average position', fmtPosition)}
      </div>

      <div className={s.sectionLabel}>Clicks and times shown each day, last {CHART_DAYS} days</div>
      {byDay ? <TimeSeriesChart data={series} /> : <div className={s.empty}>Could not be read.</div>}

      <div className={s.twoCol}>
        <div>
          <div className={s.sectionLabel}>Top 10 searches</div>
          <AdminTable head={['Search', 'Clicks', 'Position']}>
            {(queries ?? []).slice(0, 10).map((r) => (
              <tr key={r.keys?.[0]}>
                <td>{r.keys?.[0] ?? '—'}</td>
                <td>{fmtNumber(r.clicks)}</td>
                <td>{fmtPosition(r.position)}</td>
              </tr>
            ))}
            {!queries?.length && <tr><td colSpan={3}>{queries ? 'None yet.' : 'Could not be read.'}</td></tr>}
          </AdminTable>
        </div>
        <div>
          <div className={s.sectionLabel}>Top 10 pages</div>
          <AdminTable head={['Page', 'Clicks', 'Position']}>
            {(pages ?? []).slice(0, 10).map((r) => {
              const url = r.keys?.[0] ?? '';
              return (
                <tr key={url}>
                  <td><a href={url} target="_blank" rel="noopener">{pathOf(url)}</a></td>
                  <td>{fmtNumber(r.clicks)}</td>
                  <td>{fmtPosition(r.position)}</td>
                </tr>
              );
            })}
            {!pages?.length && <tr><td colSpan={3}>{pages ? 'None yet.' : 'Could not be read.'}</td></tr>}
          </AdminTable>
        </div>
      </div>

      <div className={s.sectionLabel}>More detail</div>
      <QuerySections now={queries} prev={queriesPrev} days={RANGE_DAYS} />
      <Suspense
        fallback={
          <>
            <Section id="pages-loading" title="All pages" figure="Loading…" />
            <Section id="visits-loading" title="All visits, by page" figure="Loading…" />
          </>
        }
      >
        <PageSections rows={pages} prev={pagesPrev} startDate={startDate} endDate={endDate} days={RANGE_DAYS} />
      </Suspense>

      {/* No prefetch: this route starts the Google sign-in. */}
      <p className={s.metricHint}>
        {connectedEmail ? `Connected as ${connectedEmail}. ` : ''}
        <Link href="/admin-stats/auth/connect" prefetch={false}>Reconnect Google</Link>
      </p>
    </main>
  );
}

function GscErrors({ errors, sites }: { errors: string[]; sites: Awaited<ReturnType<typeof listSites>> | null }) {
  return (
    <section className={styles.error}>
      <h2>Some of this couldn&rsquo;t be read from Google</h2>
      {errors.map((e) => <pre key={e}>{e}</pre>)}
      <p>
        <code>GSC_SITE_URL</code> is currently set to <code>{configuredSiteUrl() || '(unset)'}</code>.
      </p>
      {sites && sites.length > 0 && (
        <>
          <p>
            The connected account can access these properties. Set <code>GSC_SITE_URL</code> to exactly one of them (then
            redeploy):
          </p>
          <ul style={{ margin: '0.5rem 0 1rem 1.25rem', lineHeight: 1.8 }}>
            {sites.map((x) => (
              <li key={x.siteUrl}>
                <code>{x.siteUrl}</code> <span className={styles.deltaFlat}>({x.permissionLevel})</span>
              </li>
            ))}
          </ul>
        </>
      )}
      {sites && sites.length === 0 && (
        <p>
          This Google account has access to <strong>no</strong> Search Console properties. Connect with an account that owns{' '}
          <code>{DOMAIN}</code>, or add this account as a user in Search Console → Settings → Users and
          permissions.
        </p>
      )}
      <p>
        If the error mentions <code>invalid_grant</code> the refresh token has expired:{' '}
        <Link href="/admin-stats/auth/connect" prefetch={false}>re-connect</Link>.
      </p>
    </section>
  );
}
