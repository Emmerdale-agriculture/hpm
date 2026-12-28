import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import type { MetaRewriteDraft, NewArticleDraft, OnPageTweakDraft, PageShare } from '@/lib/cheatcode/types';
import { getPayloadClient } from '@/lib/cheatcode/persist';
import { canWriteArticle } from '@/lib/cheatcode/writeArticle';
import { requireLogin } from '@/components/admin-stats/guard';
import { SubNav } from '@/components/admin-stats/SubNav';
import { ago, StatusPill } from '@/components/admin-stats/ui';
import { PendingButton } from '@/components/admin-stats/PendingButton';
import { Section } from '@/components/admin-stats/Section';
import s from '@/components/admin-stats/ui.module.css';
import type { SeoOpportunity } from '../../../../payload-types';
import { decideOpportunityAction, publishArticleAction, writeArticleAction } from './actions';
import { BacklinksSection } from './BacklinksSection';
import { MarketSections } from './MarketSections';

export const metadata: Metadata = {
  title: 'Cheatcode — HPM Admin',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';
// "Write the article" and "Refresh now" are server actions on this page.
export const maxDuration = 300;

type Row = SeoOpportunity;


/** The most of each list we read. The count beside it is the full one. */
const LIMIT = 100;

/** Decided already. Folded: you come here for what is left to do. */
const DECIDED = [
  { id: 'done', title: 'Done', status: 'completed' },
  { id: 'rejected', title: 'Rejected', status: 'rejected' },
  { id: 'held', title: 'Held back or merged', status: 'superseded' },
] as const;

const TYPE_LABEL: Record<string, string> = {
  meta_rewrite: 'Title / description',
  on_page_tweak: 'On-page addition',
  new_article: 'New article',
};

function pathOf(url: string | null): string {
  if (!url) return '—';
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}

type NoteState = { id: number; slug: string; published: boolean; publishedAt: string | null };

/** Rows from before December 2026 hold a bare slug. */
const linkPath = (l: { path?: string; slug?: string }) => l.path ?? `/${(l.slug ?? '').replace(/^\/+/, '')}`;

function Draft({ type, draft, note, writable }: { type: string; draft: unknown; note: NoteState | null; writable: boolean }) {
  if (!draft && writable) return <p className={s.dim}>Not written yet.</p>;
  if (!draft) return <p className={s.dim}>No draft (budget or time limit, deferred, or the model returned nothing usable).</p>;
  if (type === 'meta_rewrite') {
    const d = draft as MetaRewriteDraft;
    return (
      <ol>
        {d.alternatives.map((a, i) => (
          <li key={i} style={{ marginBottom: 8 }}>
            <strong>{a.title}</strong> <span className={s.dim}>({a.title.length})</span>
            <br />
            {a.meta} <span className={s.dim}>({a.meta.length})</span>
            <br />
            <em className={s.dim}>{a.rationale}</em>
          </li>
        ))}
      </ol>
    );
  }
  if (type === 'on_page_tweak') {
    const d = draft as OnPageTweakDraft;
    return (
      <div>
        <h4 style={{ margin: '8px 0 4px' }}>{d.newH2}</h4>
        <p style={{ whiteSpace: 'pre-wrap', marginTop: 0 }}>{d.newH2Body}</p>
        {(d.faqAdditions ?? []).length > 0 && (
          <>
            <strong>FAQs</strong>
            <ul>
              {d.faqAdditions.map((f, i) => (
                <li key={i}>
                  <strong>{f.question}</strong> {f.answer}
                </li>
              ))}
            </ul>
          </>
        )}
        {(d.internalLinksToAdd ?? []).length > 0 && (
          <>
            <strong>Links to add</strong>
            <ul>
              {d.internalLinksToAdd.map((l, i) => (
                <li key={i}>
                  “{l.anchor}” → <a href={linkPath(l)}>{linkPath(l)}</a> <span className={s.dim}>({l.reason})</span>
                </li>
              ))}
            </ul>
          </>
        )}
        <p className={s.dim}>{d.rationale}</p>
      </div>
    );
  }
  const d = draft as NewArticleDraft;
  return (
    <p>
      <strong>{d.title}</strong> · /notes/{d.slug}
      <br />
      <span className={s.dim}>{d.metaDescription}</span>
      <br />
      {!note ? (
        <span className={s.dim}>The draft post isn’t there; the text is kept on the row.</span>
      ) : note.published ? (
        <>
          <strong>Published{note.publishedAt ? ` ${new Date(note.publishedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/London' })}` : ''}.</strong>{' '}
          <a href={`/notes/${note.slug}`}>View it</a> · <Link href={`/admin/collections/posts/${note.id}`}>Edit</Link>
        </>
      ) : (
        <>
          <strong>Written, not published.</strong> <Link href={`/admin/collections/posts/${note.id}`}>Read and edit the draft</Link>
        </>
      )}
    </p>
  );
}

export default async function CheatcodePage() {
  await requireLogin('/admin-stats/cheatcode');
  const payload = await getPayloadClient();
  // The link agency's briefs are rows too, but they live under Backlinks.
  const read = async (statuses: Row['status'][]) => {
    try {
      const r = await payload.find({
        collection: 'seo-opportunities',
        where: { and: [{ status: { in: statuses } }, { type: { not_equals: 'link_target' } }] },
        sort: '-createdAt',
        limit: LIMIT,
        depth: 0,
      });
      return { data: r.docs, count: r.totalDocs, error: null };
    } catch (err) {
      return { data: [] as Row[], count: 0, error: err instanceof Error ? err.message : String(err) };
    }
  };
  const [open, ...decided] = await Promise.all([read(['pending', 'approved']), ...DECIDED.map((d) => read([d.status]))]);

  const postIdOf = (r: Row) => (r.relatedPost && typeof r.relatedPost === 'object' ? r.relatedPost.id : (r.relatedPost ?? null));
  const postIds = [open, ...decided].flatMap((q) => q.data.flatMap((r) => postIdOf(r) ?? []));
  const posts = postIds.length
    ? await payload
        .find({
          collection: 'posts',
          where: { id: { in: postIds } },
          pagination: false,
          depth: 0,
          select: { slug: true, _status: true, publishedAt: true },
        })
        .then((r) => r.docs)
        .catch(() => [])
    : [];
  const notes = new Map(
    posts.map((p): [number, NoteState] => [
      p.id,
      { id: p.id, slug: p.slug ?? '', published: p._status === 'published', publishedAt: p.publishedAt ?? null },
    ]),
  );
  const noteOf = (r: Row) => notes.get(postIdOf(r) ?? -1) ?? null;

  return (
    <main className={s.page}>
      <SubNav active="/admin-stats/cheatcode" />
      <h1 className={s.h1}>Cheatcode</h1>
      <p className={s.sub}>
        Search ideas from the monthly run (1st of the month, 07:00 UTC). Deciding on one rests that search for 120 days; done
        ones are measured again in the email after 6 weeks.
      </p>

      <div className={s.sectionLabel}>To review{open.count ? ` (${open.count})` : ''}</div>
      {open.error && <p className={s.blocked}>Could not read these: {open.error}</p>}
      {!open.error && open.data.length === 0 && <div className={s.empty}>Nothing to review.</div>}
      {open.data.map((r) => (
        <section key={r.id} className={`${s.card} ${s.opp}`}>
          <h2 style={{ margin: 0, fontSize: 17 }}>
            “{r.query}” <StatusPill status={r.status} />
          </h2>
          <Opportunity r={r} note={noteOf(r)} />
        </section>
      ))}

      <div className={s.sectionLabel}>More</div>
      <Suspense fallback={<Section id="links-loading" title="Backlinks" figure="Loading…" />}>
        <BacklinksSection />
      </Suspense>
      <Suspense fallback={<Section id="sites-loading" title="Sites to approach" figure="Loading…" />}>
        <MarketSections />
      </Suspense>
      {DECIDED.map((d, i) => {
        const { data, error, count } = decided[i];
        const rows = data;
        // A shelved article idea can still be written, and only from here.
        const toWrite = d.status === 'superseded' ? rows.filter(canWriteArticle).length : 0;
        return (
          <Section
            key={d.id}
            id={d.id}
            title={d.title}
            figure={error ? 'could not be read' : `${count}${toWrite ? ` · ${toWrite} could still be written` : ''}`}
            warn={Boolean(error)}
          >
            {error && <p className={s.blocked}>Could not read these: {error}</p>}
            {!error && rows.length === 0 && <div className={s.empty}>None.</div>}
            {count > LIMIT && <p className={s.metricHint}>The latest {LIMIT}.</p>}
            {rows.map((r) => (
              <Section
                key={r.id}
                id={`idea-${r.id}`}
                title={r.query}
                figure={`${TYPE_LABEL[r.type] ?? r.type} · ${ago(r.createdAt)}${toWrite && canWriteArticle(r) ? ' · could be written' : ''}`}
              >
                <div className={s.opp}>
                  <Opportunity r={r} note={noteOf(r)} />
                </div>
              </Section>
            ))}
          </Section>
        );
      })}
    </main>
  );
}

/** One idea: what it is based on, the draft, and the buttons its status allows. */
function Opportunity({ r, note }: { r: Row; note: NoteState | null }) {
  const competing = (r.competingPages as PageShare[] | null) ?? [];
  const related = (r.relatedQueries as Array<{ query: string }> | null) ?? [];
  const open = r.status === 'pending' || r.status === 'approved';
  const writable = canWriteArticle(r);
  const publishable = r.type === 'new_article' && open && note !== null && !note.published;
  return (
    <>
      <p className={s.dim} style={{ margin: '4px 0' }}>
        #{r.id} · {TYPE_LABEL[r.type] ?? r.type} · {r.intent ?? '—'} · {r.weekIdentified} · raised {ago(r.createdAt)}
      </p>
      <p style={{ margin: '4px 0' }}>
        {r.targetUrl ? <a href={r.targetUrl}>{pathOf(r.targetUrl)}</a> : r.type === 'new_article' ? 'New page' : 'Page not recorded'} · pos{' '}
        {Number(r.metrics?.position ?? 0).toFixed(1)} · {r.metrics?.impressions ?? 0} impr · {r.metrics?.clicks ?? 0} clicks · CTR{' '}
        {(Number(r.metrics?.ctr ?? 0) * 100).toFixed(1)}%
      </p>
      {related.length > 0 && <p style={{ margin: '4px 0' }}>Also covers: {related.map((q) => q.query).join(', ')}</p>}
      {competing.length > 0 && (
        <p className={s.warnLine}>
          ⚠ Split: Google also shows {competing.map((p) => `${pathOf(p.page)} (${p.impressions} impr)`).join(', ')}
        </p>
      )}
      <p className={s.why}>{r.rationale}</p>
      <Draft type={r.type} draft={r.draftContent} note={note} writable={writable} />
      {(writable || publishable) && (
        <form className={s.decide}>
          <input type="hidden" name="id" value={r.id} />
          {writable && (
            <>
              <PendingButton formAction={writeArticleAction} className={s.btnGo} pendingLabel="Writing… a minute or two">
                Write the article
              </PendingButton>
              <span className={s.dim}>Saved as an unpublished post for you to read before it goes live.</span>
            </>
          )}
          {publishable && (
            <PendingButton formAction={publishArticleAction} className={s.btnGo} pendingLabel="Publishing…">
              Publish as written
            </PendingButton>
          )}
        </form>
      )}
      {r.notes && <p style={{ whiteSpace: 'pre-wrap' }}><strong>Notes:</strong> {r.notes}</p>}

      {r.status !== 'superseded' && (
        <form className={s.decide}>
          <input type="hidden" name="id" value={r.id} />
          <input name="note" placeholder="Note (optional)" aria-label="Note (optional)" className={s.decideNote} />
          {r.status === 'pending' && r.type !== 'new_article' && (
            <button type="submit" formAction={decideOpportunityAction.bind(null, 'approve')} className={s.btnGo}>
              Approve
            </button>
          )}
          {(r.status === 'pending' || r.status === 'approved') && (
            <>
              <PendingButton formAction={decideOpportunityAction.bind(null, 'complete')} className={s.btnGo} pendingLabel="Saving…">
                Mark done
              </PendingButton>
              <button type="submit" formAction={decideOpportunityAction.bind(null, 'reject')} className={s.btnStop}>
                Reject
              </button>
            </>
          )}
          {(r.status === 'completed' || r.status === 'rejected') && (
            <button type="submit" formAction={decideOpportunityAction.bind(null, 'reopen')} className={s.btnStop}>
              Reopen
            </button>
          )}
        </form>
      )}
    </>
  );
}
