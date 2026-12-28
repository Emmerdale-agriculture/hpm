import s from './ui.module.css';

/** The small pieces the /admin-stats pages share. */

const TONE: Record<string, string> = {
  pending: s.pillPending,
  approved: s.pillApproved,
  completed: s.pillApproved,
  rejected: s.pillStopped,
};

/** A status as a coloured pill. */
export function StatusPill({ status }: { status: string }) {
  return <span className={`${s.pill} ${TONE[status] ?? ''}`}>{status}</span>;
}

/** One number, what it means, and how it compares. */
export function Tile({ value, label, hint }: { value: React.ReactNode; label: string; hint?: React.ReactNode }) {
  return (
    <div className={s.metric}>
      <div className={s.metricValue}>{value}</div>
      <div className={s.metricLabel}>{label}</div>
      {hint ? <div className={s.metricHint}>{hint}</div> : null}
    </div>
  );
}

/** A table that scrolls sideways on a phone instead of stretching the page. */
export function AdminTable({ head, children }: { head: string[]; children: React.ReactNode }) {
  return (
    <div className={s.tableWrap}>
      <table className={s.table}>
        <thead>
          <tr>
            {head.map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

/** "9m ago", "3h ago", "17 Sept". */
export function ago(iso: string): string {
  const mins = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  if (mins < 60 * 24) return `${Math.round(mins / 60)}h ago`;
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Europe/London' });
}
