/**
 * Write one article on request, from the review page.
 *
 * The monthly run drafts at most two articles; the rest are saved "deferred"
 * with no draft, and a draft can also fail (budget, time limit, no usable
 * model output). Those rows used to be dead ends: the recommendation was on
 * screen with nothing to press. This drafts the article for one such row,
 * puts it in the CMS as an unpublished post, and returns the row to
 * "To review".
 */

import { draftArticle } from './generate';
import { SpendBudget } from './llm';
import { createDraftPost, holdsQuery, loadSiteDocs, type Payload, type SiteDoc } from './persist';

/** Per-article spend cap. One Opus draft is roughly $0.20-0.40. */
const WRITE_BUDGET_USD = 1;
/** The draft call must return inside this, leaving time to save within the 300s function limit. */
const WRITE_WINDOW_MS = 200_000;

export type WriteArticleRow = {
  type: string;
  status: string;
  relatedPost?: unknown;
  notes?: string | null;
};

/** The agent's own "on cooldown" stamp: another row already owns the query. */
export function isHeldBack(r: Pick<WriteArticleRow, 'status' | 'notes'>): boolean {
  return r.status === 'superseded' && (r.notes ?? '').startsWith('Held back');
}

/**
 * Can this row have its article written on request? Only an article
 * recommendation with no post yet, that is still open or that the agent
 * shelved without a draft. A held-back row is not offered: the article for
 * that query belongs to the earlier row it names.
 */
export function canWriteArticle(r: WriteArticleRow): boolean {
  if (r.type !== 'new_article' || r.relatedPost) return false;
  if (r.status === 'pending' || r.status === 'approved') return true;
  return r.status === 'superseded' && !isHeldBack(r);
}

export type WriteArticleResult = { ok: true; postId: number } | { ok: false; error: string };

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

export async function writeArticleFor(payload: Payload, id: number): Promise<WriteArticleResult> {
  const row = await payload.findByID({ collection: 'seo-opportunities', id, depth: 0, disableErrors: true });
  if (!row) return { ok: false, error: 'Opportunity not found.' };
  // Re-checked here, not just on the page: a second click must not write a second article.
  if (!canWriteArticle(row)) return { ok: false, error: 'This row already has an article, or is not an article recommendation.' };

  // An old shelved row can outlive a later one for the same search that did
  // get its article: writing here would make a second article on one topic.
  const others = await payload.find({
    collection: 'seo-opportunities',
    where: { and: [{ query: { equals: row.query } }, { id: { not_equals: id } }] },
    limit: 50,
    depth: 0,
    select: { status: true, createdAt: true, decidedAt: true },
  });
  const holder = others.docs.find((r) => holdsQuery(r));
  if (holder) return { ok: false, error: `#${holder.id} already covers this search (open, or decided within the cooldown).` };

  let docs: SiteDoc[];
  try {
    ({ docs } = await loadSiteDocs(payload));
  } catch (err) {
    return { ok: false, error: message(err) };
  }

  const draft = await draftArticle(
    {
      row: {
        query: row.query,
        page: row.targetUrl ?? undefined,
        clicks: Number(row.metrics?.clicks ?? 0),
        impressions: Number(row.metrics?.impressions ?? 0),
        ctr: Number(row.metrics?.ctr ?? 0),
        position: Number(row.metrics?.position ?? 0),
      },
      intent: row.intent ?? 'informational',
      // The stored rationale carries Cheatcode's own "Deferred: …" line; the writer only needs the reason.
      rationale: (row.rationale ?? '').split('\n').filter((l) => !l.startsWith('Deferred')).join('\n'),
      existingNotes: docs.filter((d) => d.kind === 'note').map((d) => d.title),
      siteMap: docs.map((d) => ({ path: d.path, title: d.title })),
    },
    new SpendBudget(WRITE_BUDGET_USD, Date.now() + WRITE_WINDOW_MS),
  );
  if (!draft) return { ok: false, error: 'Claude returned no usable draft (timeout, refusal, or missing API key). Try again.' };

  let postId: number;
  try {
    postId = await createDraftPost(payload, draft);
  } catch (err) {
    return { ok: false, error: `Draft written but the post could not be saved: ${message(err)}` };
  }

  // Back to "To review", holding the search like any other drafted row.
  try {
    await payload.update({
      collection: 'seo-opportunities',
      id,
      depth: 0,
      data: {
        draftContent: draft,
        relatedPost: postId,
        status: 'pending',
        deferred: false,
        notes: `Article written on request ${new Date().toISOString().slice(0, 10)}.`,
      },
    });
  } catch (err) {
    return { ok: false, error: `Post ${postId} created, but the opportunity was not updated: ${message(err)}` };
  }
  return { ok: true, postId };
}
