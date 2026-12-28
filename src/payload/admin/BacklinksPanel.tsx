import Link from 'next/link';
import type { CSSProperties } from 'react';
import type { Payload } from 'payload';

import { skipBrief, tickOffLink, undoLink } from './backlinkActions';

/**
 * Backlinks panel — rendered above the SEO opportunities list
 * (`admin.components.beforeList`).
 *
 * For each backlink brief (`link_target` row) it shows where the agency
 * should send links, the keywords the page is chasing, the planned anchors,
 * and one tick-off slot per requested link. Ticking records a placement
 * (anchor, linking page, DA, date live); Cheatcode re-measures the page
 * 6–26 weeks after the latest one (lib/outcomes.ts).
 */

type Draft = {
  pageUrl?: string;
  leadQuery?: string;
  queries?: Array<{ query: string; impressions: number; position: number }>;
  linksRequested?: number;
  targetDa?: number;
  daBand?: { min: number; max: number };
  anchors?: Array<{ text: string; kind?: string; share?: number }>;
  anchorPlan?: string[];
  baseline?: { clicks: number; impressions: number; position: number; start: string; end: string; basis?: string };
};
type Placement = { id: string; anchor?: string | null; sourceUrl?: string | null; da?: number | null; liveAt: string };

/** Mirrors lib/outcomes.ts — kept in step by hand (two constants). */
const MIN_AGE_DAYS = 42;
const MAX_AGE_DAYS = 182;
const DAY = 86_400_000;

const box: CSSProperties = {
  border: '1px solid var(--theme-elevation-150)',
  borderRadius: 8,
  padding: '14px 16px',
  marginBottom: 12,
  background: 'var(--theme-elevation-0)',
};
const muted: CSSProperties = { color: 'var(--theme-elevation-500)', fontSize: 12 };
const chip: CSSProperties = {
  display: 'inline-block',
  padding: '2px 8px',
  margin: '0 6px 6px 0',
  borderRadius: 999,
  background: 'var(--theme-elevation-100)',
  fontSize: 12,
};
const input: CSSProperties = {
  padding: '5px 7px',
  fontSize: 13,
  border: '1px solid var(--theme-elevation-200)',
  borderRadius: 4,
  background: 'var(--theme-input-bg, var(--theme-elevation-0))',
  color: 'var(--theme-text)',
};
const btn: CSSProperties = {
  padding: '6px 12px',
  background: '#367c2b',
  color: '#fff',
  border: 0,
  borderRadius: 5,
  fontWeight: 600,
  fontSize: 13,
  cursor: 'pointer',
};
const label: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 3, fontSize: 11, color: 'var(--theme-elevation-500)' };
const KIND_LABEL: Record<string, string> = {
  exact: 'exact match',
  partial: 'partial match',
  branded: 'brand name',
  url: 'bare URL',
};
const linkBtn: CSSProperties = {
  background: 'none',
  border: 0,
  padding: 0,
  color: 'var(--theme-elevation-500)',
  textDecoration: 'underline',
  fontSize: 12,
  cursor: 'pointer',
};

const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const pathOf = (url?: string) => {
  try {
    return url ? new URL(url).pathname : '—';
  } catch {
    return url ?? '—';
  }
};
const hostOf = (url?: string | null) => {
  try {
    return url ? new URL(url).hostname.replace(/^www\./, '') : null;
  } catch {
    return url ?? null;
  }
};

export async function BacklinksPanel({ payload, embedded = false }: { payload: Payload; /** Inside the Cheatcode page, which has its own heading. */ embedded?: boolean }) {
  let docs: Array<Record<string, unknown>> = [];
  try {
    const res = await payload.find({
      collection: 'seo-opportunities',
      where: {
        and: [
          { type: { equals: 'link_target' } },
          { status: { in: ['pending', 'approved', 'completed'] } },
          { createdAt: { greater_than: new Date(Date.now() - 365 * DAY).toISOString() } },
        ],
      },
      sort: '-createdAt',
      limit: 50,
      depth: 0,
    });
    docs = res.docs as unknown as Array<Record<string, unknown>>;
  } catch (err) {
    return (
      <div style={{ ...box, marginTop: 16 }}>
        <strong>Backlinks</strong>
        <p style={muted}>Couldn&apos;t load backlink briefs: {err instanceof Error ? err.message : String(err)}</p>
      </div>
    );
  }

  const now = Date.now();
  const rows = docs.map((d) => {
    const draft = (d.draftContent ?? {}) as Draft;
    const placements = ((d.placements as Placement[] | undefined) ?? []).slice().sort((a, b) => a.liveAt.localeCompare(b.liveAt));
    const requested = Math.max(1, Number(draft.linksRequested ?? 1));
    const lastLive = placements.length ? placements[placements.length - 1].liveAt : null;
    return { d, draft, placements, requested, lastLive };
  });
  const open = rows.filter((r) => r.d.status !== 'completed');
  // Completed briefs stay visible while Cheatcode is still measuring them.
  const measuring = rows.filter(
    (r) => r.d.status === 'completed' && (!r.lastLive || now - Date.parse(r.lastLive) < MAX_AGE_DAYS * DAY),
  );
  const linksOpen = open.reduce((n, r) => n + Math.max(0, r.requested - r.placements.length), 0);
  const today = new Date().toISOString().slice(0, 10);

  return (
    <details open={embedded || open.length > 0} style={{ margin: embedded ? '12px 0 0' : '16px 0 24px' }}>
      <summary style={{ cursor: 'pointer', fontSize: embedded ? 15 : 18, fontWeight: 600, marginBottom: 10 }}>
        {embedded ? 'Orders' : 'Backlinks'}{' '}
        <span style={{ ...muted, fontSize: 13, fontWeight: 400 }}>
          {open.length
            ? `${linksOpen} link${linksOpen === 1 ? '' : 's'} still to place across ${open.length} brief${open.length === 1 ? '' : 's'}`
            : 'nothing waiting'}
          {measuring.length ? ` · ${measuring.length} being measured` : ''} ·{' '}
          <Link href="/admin-stats/backlinks">new campaign / copy brief →</Link>
          {!embedded && (
            <>
              {' '}
              · <Link href="/admin-stats/cheatcode#links">all of Cheatcode →</Link>
            </>
          )}
        </span>
      </summary>

      <p style={{ ...muted, marginTop: 0 }}>
        Send each link to the page shown, at about the target DA, using the planned anchor. When the agency reports a
        link live, tick it off with the page it sits on. Cheatcode re-measures the whole target page (all its searches, not
        one keyword) {MIN_AGE_DAYS / 7}–{Math.round(MAX_AGE_DAYS / 7)} weeks after the latest link went live and reports it in
        the monthly digest under
        &ldquo;Did past changes work?&rdquo;.
      </p>

      {open.length === 0 && measuring.length === 0 && <p style={muted}>No backlink briefs yet.</p>}

      {open.map(({ d, draft, placements, requested }) => {
        const id = Number(d.id);
        const queries = draft.queries ?? [];
        const plan = draft.anchorPlan?.length ? draft.anchorPlan : (draft.anchors ?? []).map((a) => a.text);
        const slots = Array.from({ length: Math.max(0, requested - placements.length) }, (_, i) => placements.length + i);
        return (
          <div key={id} style={box}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
              <div>
                <div style={{ fontSize: 15, fontWeight: 600 }}>
                  <a href={draft.pageUrl} target="_blank" rel="noopener">
                    {pathOf(draft.pageUrl)}
                  </a>
                </div>
                <div style={muted}>
                  {placements.length}/{requested} live · target DA <strong>{draft.targetDa ?? '—'}</strong>
                  {draft.daBand ? ` (band ${draft.daBand.min}–${draft.daBand.max})` : ''} · {String(d.weekIdentified)} ·{' '}
                  <Link href={`/admin/collections/seo-opportunities/${id}`}>#{id}</Link>
                </div>
                {draft.baseline && (
                  <div style={muted}>
                    Starting point (whole page, all searches, {draft.baseline.start} → {draft.baseline.end}
                    {draft.baseline.basis === 'first-link' ? ', the 28 days before the first link' : ''}):{' '}
                    {draft.baseline.clicks} clicks · {draft.baseline.impressions} impressions · avg position{' '}
                    {draft.baseline.position.toFixed(1)}
                  </div>
                )}
              </div>
              <form action={skipBrief}>
                <input type="hidden" name="id" value={id} />
                <button type="submit" style={linkBtn} title="Mark this brief rejected; it won't be re-raised for 120 days">
                  Skip this brief
                </button>
              </form>
            </div>

            {queries.length > 0 && (
              <div style={{ marginTop: 10 }}>
                <div style={{ ...muted, marginBottom: 4 }}>Keywords this page ranks for</div>
                {queries.slice(0, 8).map((q) => (
                  <span key={q.query} style={chip}>
                    {q.query} <span style={muted}>· pos {q.position.toFixed(1)} · {q.impressions} imp</span>
                  </span>
                ))}
              </div>
            )}

            {(draft.anchors ?? []).length > 0 && (
              <div style={{ marginTop: 10 }}>
                <div style={{ ...muted, marginBottom: 4 }}>
                  Anchor text mix for this page
                  {!(draft.anchors ?? []).some((a) => a.kind === 'exact' || a.kind === 'partial')
                    ? ' (none of its search phrases reads as link text, so brand name and URL only)'
                    : ''}
                </div>
                {(draft.anchors ?? []).map((a) => (
                  <span key={a.text} style={chip}>
                    &ldquo;{a.text}&rdquo;{' '}
                    <span style={muted}>
                      · {KIND_LABEL[a.kind ?? ''] ?? a.kind}
                      {typeof a.share === 'number' ? ` · ${a.share}%` : ''}
                    </span>
                  </span>
                ))}
              </div>
            )}

            {placements.length > 0 && (
              <ul style={{ listStyle: 'none', padding: 0, margin: '10px 0 0' }}>
                {placements.map((p, i) => (
                  <li key={p.id} style={{ display: 'flex', gap: 10, alignItems: 'center', fontSize: 13, padding: '3px 0' }}>
                    <span style={{ color: '#367c2b', fontWeight: 700 }}>✓</span>
                    <span>
                      Link {i + 1}: {p.anchor ? <>&ldquo;{p.anchor}&rdquo;</> : <em>no anchor recorded</em>}
                      {p.sourceUrl ? (
                        <>
                          {' '}on{' '}
                          <a href={p.sourceUrl} target="_blank" rel="noopener noreferrer">
                            {hostOf(p.sourceUrl)}
                          </a>
                        </>
                      ) : null}
                      {p.da ? ` · DA ${p.da}` : ''} · live {fmtDate(p.liveAt)}
                    </span>
                    <form action={undoLink}>
                      <input type="hidden" name="id" value={id} />
                      <input type="hidden" name="placementId" value={p.id} />
                      <button type="submit" style={linkBtn}>
                        undo
                      </button>
                    </form>
                  </li>
                ))}
              </ul>
            )}

            {slots.map((slot) => {
              const planned = plan[slot % Math.max(1, plan.length)] ?? '';
              const kind = (draft.anchors ?? []).find((a) => a.text === planned)?.kind;
              return (
                <form
                  key={slot}
                  action={tickOffLink}
                  style={{
                    marginTop: 10,
                    paddingTop: 10,
                    borderTop: '1px solid var(--theme-elevation-100)',
                  }}
                >
                  <input type="hidden" name="id" value={id} />
                  <div style={{ fontSize: 14, marginBottom: 6 }}>
                    <strong>Link {slot + 1}</strong> — anchor text:{' '}
                    {planned ? (
                      <strong>&ldquo;{planned}&rdquo;</strong>
                    ) : (
                      <em>none planned, agency&apos;s choice</em>
                    )}
                    {kind ? <span style={muted}> ({KIND_LABEL[kind] ?? kind})</span> : null}
                  </div>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
                    <label style={label}>
                      Anchor actually used
                      <input style={{ ...input, width: 240 }} name="anchor" defaultValue={planned} />
                    </label>
                    <label style={label}>
                      Page the link is on (optional)
                      <input style={{ ...input, width: 240 }} name="sourceUrl" placeholder="https://…" />
                    </label>
                    <label style={label}>
                      DA
                      <input style={{ ...input, width: 70 }} name="da" type="number" min={0} max={100} />
                    </label>
                    <label style={label}>
                      Live on
                      <input style={{ ...input, width: 140 }} name="liveAt" type="date" defaultValue={today} />
                    </label>
                    <button type="submit" style={btn}>
                      Tick off
                    </button>
                  </div>
                </form>
              );
            })}
          </div>
        );
      })}

      {measuring.length > 0 && (
        <div style={{ ...box, background: 'transparent' }}>
          <div style={{ fontWeight: 600, marginBottom: 6 }}>All links placed, being measured</div>
          {measuring.map(({ d, draft, placements, lastLive }) => {
            const from = lastLive ? new Date(Date.parse(lastLive) + MIN_AGE_DAYS * DAY).toISOString() : null;
            return (
              <div key={String(d.id)} style={{ fontSize: 13, padding: '3px 0' }}>
                <Link href={`/admin/collections/seo-opportunities/${String(d.id)}`}>{pathOf(draft.pageUrl)}</Link>{' '}
                <span style={muted}>
                  · {placements.length} link{placements.length === 1 ? '' : 's'}
                  {lastLive ? `, last live ${fmtDate(lastLive)}` : ''}
                  {from ? ` · first verdict in the digest after ${fmtDate(from)}` : ''}
                  {draft.baseline
                    ? ' · judged on the whole page (all searches) against its starting point'
                    : draft.leadQuery
                      ? ` · judged on “${draft.leadQuery}”`
                      : ''}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </details>
  );
}
