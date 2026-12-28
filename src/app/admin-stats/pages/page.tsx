import type { Metadata } from 'next';
import Link from 'next/link';

import { gscQuery, gscWindow, type GscRow } from '@/lib/gsc';
import { fetchGa4PageMetrics, isGa4Configured } from '@/lib/ga4';
import { adminStatsGuard } from '@/components/admin-stats/guard';
import { SubNav } from '@/components/admin-stats/SubNav';
import styles from '../admin-stats.module.css';

export const metadata: Metadata = {
  title: 'Pages — HPM Admin',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

const RANGE_DAYS = 28;

function fmtNumber(n: number) {
  return n.toLocaleString('en-GB');
}
function pct(n: number) {
  return `${(n * 100).toFixed(2)}%`;
}
function fmtPosition(n: number) {
  return n.toFixed(1);
}
function fmtSeconds(s: number) {
  if (s < 60) return `${s.toFixed(0)}s`;
  const m = Math.floor(s / 60);
  const rem = Math.round(s - m * 60);
  return `${m}m ${rem}s`;
}

function pathOf(url: string): string {
  try {
    return new URL(url).pathname || url;
  } catch {
    return url;
  }
}

type Row = GscRow & { keys?: string[] };

export default async function PagesPage() {
  const { block } = await adminStatsGuard('/admin-stats/pages');
  if (block) return block;

  const { start: startDate, end: endDate } = gscWindow(RANGE_DAYS);
  const { start: prevStart, end: prevEnd } = gscWindow(RANGE_DAYS, 1);

  let rows: Row[] = [];
  let prev: Row[] = [];
  let ga4Map: Awaited<ReturnType<typeof fetchGa4PageMetrics>> = new Map();
  let ga4Tried = false;
  let ga4Err: string | null = null;
  let errMsg: string | null = null;

  const ga4Configured = isGa4Configured();

  try {
    const queries = [
      gscQuery({ startDate, endDate, dimensions: ['page'], rowLimit: 200 }),
      gscQuery({ startDate: prevStart, endDate: prevEnd, dimensions: ['page'], rowLimit: 200 }),
    ] as const;
    if (ga4Configured) {
      ga4Tried = true;
    }
    const [a, b] = await Promise.all(queries);
    rows = a;
    prev = b;
  } catch (err) {
    errMsg = err instanceof Error ? err.message : String(err);
  }

  if (ga4Configured) {
    try {
      ga4Map = await fetchGa4PageMetrics(startDate, endDate);
    } catch (err) {
      ga4Err = err instanceof Error ? err.message : String(err);
    }
  }

  // Build prev-position lookup (by URL) for delta column
  const prevByUrl = new Map(prev.map((r) => [r.keys?.[0] ?? '', r]));

  const sorted = [...rows].sort((a, b) => b.clicks - a.clicks);

  return (
    <main className={styles.page}>
      <SubNav active="/admin-stats/pages" />
      <header className={styles.head}>
        <div>
          <h1>Pages</h1>
          <p className={styles.range}>
            Last {RANGE_DAYS} days &middot; {startDate} → {endDate}
          </p>
        </div>
      </header>

      {errMsg && (
        <section className={styles.error}>
          <h2>Couldn&apos;t load pages</h2>
          <pre>{errMsg}</pre>
        </section>
      )}

      {!ga4Configured && (
        <section className={styles.notice}>
          <strong>Tip:</strong> set <code>GA4_PROPERTY_ID</code> in env to add
          GA4 sessions, engaged sessions, and avg session duration columns.
        </section>
      )}

      {ga4Tried && ga4Err && (
        <section className={styles.error}>
          <h2>GA4 join failed</h2>
          <pre>{ga4Err}</pre>
          <p>
            Common cause: the connected Google account doesn&apos;t have access to
            GA4 property <code>{process.env.GA4_PROPERTY_ID}</code>. Grant Viewer
            in GA4 admin or re-connect with the right account.
          </p>
        </section>
      )}

      <section className={styles.tableSection}>
        <div className={styles.tableHeader}>
          <h2>
            Page health
            <span className={styles.badge}>{sorted.length} rows</span>
          </h2>
          <Link href="/admin-stats/export/pages.csv">CSV ↓</Link>
        </div>
        <p className={styles.tableNote}>
          Every URL Google has shown for this site in the last {RANGE_DAYS} days,
          ordered by clicks. Δ pos shows movement vs prior {RANGE_DAYS}d
          {ga4Map.size > 0 ? '. GA4 columns reflect the same window.' : '.'}
        </p>
        <div className={styles.tableScroll}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Page</th>
                <th className={styles.num}>Clicks</th>
                <th className={styles.num}>Impr.</th>
                <th className={styles.num}>CTR</th>
                <th className={styles.num}>Pos.</th>
                <th className={styles.num}>Δ pos</th>
                {ga4Map.size > 0 && (
                  <>
                    <th className={styles.num}>Sessions</th>
                    <th className={styles.num}>Engaged</th>
                    <th className={styles.num}>Avg dur</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {sorted.map((r) => {
                const url = r.keys?.[0] ?? '';
                const path = pathOf(url);
                const before = prevByUrl.get(url);
                const delta = before ? r.position - before.position : null;
                const ga = ga4Map.get(path);
                return (
                  <tr key={url}>
                    <td>
                      <a href={url} target="_blank" rel="noopener">
                        {path}
                      </a>
                    </td>
                    <td className={styles.num}>{fmtNumber(r.clicks)}</td>
                    <td className={styles.num}>{fmtNumber(r.impressions)}</td>
                    <td className={styles.num}>{pct(r.ctr)}</td>
                    <td className={styles.num}>{fmtPosition(r.position)}</td>
                    <td
                      className={`${styles.num} ${
                        delta == null
                          ? styles.deltaFlat
                          : delta < -0.5
                            ? styles.deltaUp
                            : delta > 0.5
                              ? styles.deltaDown
                              : styles.deltaFlat
                      }`}
                    >
                      {delta == null ? '—' : delta > 0 ? `+${delta.toFixed(1)}` : delta.toFixed(1)}
                    </td>
                    {ga4Map.size > 0 && (
                      <>
                        <td className={styles.num}>
                          {ga ? fmtNumber(ga.sessions) : '—'}
                        </td>
                        <td className={styles.num}>
                          {ga ? fmtNumber(ga.engagedSessions) : '—'}
                        </td>
                        <td className={styles.num}>
                          {ga ? fmtSeconds(ga.avgSessionDuration) : '—'}
                        </td>
                      </>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
