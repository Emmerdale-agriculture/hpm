'use server';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { revalidatePath, revalidateTag } from 'next/cache';
import { gscQueryAll, gscWindow } from '@/lib/gsc';
import { cleanDomain, isOurs, MAX_COMPETITORS } from '@/lib/cheatcode/market';
import { refreshMarket } from '@/lib/cheatcode/market.server';
import { getPayloadClient, type Payload } from '@/lib/cheatcode/persist';
import { dbOf } from '@/lib/cheatcode/store';
import { groupByQuery } from '@/lib/cheatcode/triage';
import { writeArticleFor } from '@/lib/cheatcode/writeArticle';

/**
 * Every button on the Cheatcode page. The decision is bound to each button
 * (`formAction`), never read from the button's name or value: a server action
 * may not receive those, and a click would then do nothing.
 */

const PAGE = '/admin-stats/cheatcode';
const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

async function authed() {
  const payload = await getPayloadClient();
  const { user } = await payload.auth({ headers: await headers() });
  if (!user) redirect(`/admin/login?redirect=${encodeURIComponent(PAGE)}`);
  return { payload, user };
}

/** What each button does, and the statuses it applies to. */
const DECISIONS = {
  approve: { to: 'approved', from: ['pending'] },
  complete: { to: 'completed', from: ['pending', 'approved'] },
  reject: { to: 'rejected', from: ['pending', 'approved'] },
  reopen: { to: 'pending', from: ['completed', 'rejected'] },
} as const;

/**
 * The search's figures as they stand today, to be the "before" of the later
 * check: weeks can pass between raising an idea and acting on it. Null when
 * Google can't be read or has nothing for it; the figures from when it was
 * raised then stay.
 */
async function figuresNow(query: string) {
  const { start, end } = gscWindow(28);
  try {
    const rows = await gscQueryAll({
      startDate: start,
      endDate: end,
      dimensions: ['query', 'page'],
      filters: [{ dimension: 'query', expression: query }],
    });
    const [r] = groupByQuery(rows);
    if (!r) return null;
    return {
      metrics: { impressions: r.impressions, clicks: r.clicks, ctr: r.ctr, position: r.position },
      note: `“Before” figures retaken when marked done (${start} to ${end}).`,
    };
  } catch (err) {
    console.error('[cheatcode] could not retake figures', message(err));
    return null;
  }
}

const joinNotes = (...parts: Array<string | null | undefined>) => parts.filter(Boolean).join('\n') || undefined;

/** The review decision on one idea. The collection stamps or clears decidedAt. */
export async function decideOpportunityAction(decision: keyof typeof DECISIONS, formData: FormData) {
  const { payload } = await authed();
  const id = Number(formData.get('id'));
  const rule = Object.hasOwn(DECISIONS, decision) ? DECISIONS[decision] : null;
  const row = rule && Number.isInteger(id) ? await payload.findByID({ collection: 'seo-opportunities', id, depth: 0, disableErrors: true }) : null;
  // A second click, or a page left open: the row has already moved on.
  if (rule && row && row.type !== 'link_target' && (rule.from as readonly string[]).includes(row.status)) {
    const typed = String(formData.get('note') ?? '').trim().slice(0, 2000);
    const now = decision === 'complete' ? await figuresNow(row.query) : null;
    const notes = joinNotes(row.notes, typed, now?.note);
    await payload.update({
      collection: 'seo-opportunities',
      id,
      depth: 0,
      data: { status: rule.to, notes, ...(now ? { metrics: now.metrics } : {}) },
    });
  }
  revalidatePath(PAGE);
}

/**
 * "Write the article": draft it now for an idea that has none. It lands as an
 * unpublished post and the row returns to To review. A failure is written on
 * the row, because a plain form has nowhere else to show it.
 */
export async function writeArticleAction(formData: FormData) {
  const { payload } = await authed();
  const id = Number(formData.get('id'));
  if (!Number.isInteger(id)) return;
  let error: string | null = null;
  try {
    const result = await writeArticleFor(payload, id);
    if (!result.ok) error = result.error;
  } catch (err) {
    error = message(err);
  }
  if (error) {
    console.error('[cheatcode] write article failed', { id, error });
    await noteOn(payload, id, `Write attempt failed ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC: ${error}`);
  }
  revalidatePath(PAGE);
}

async function noteOn(payload: Payload, id: number, note: string) {
  const row = await payload.findByID({ collection: 'seo-opportunities', id, depth: 0, disableErrors: true });
  if (!row) return;
  // An older failure is replaced; "Held back" notes stay first, where the page looks for them.
  const kept = (row.notes ?? '').split('\n').filter((l) => !l.startsWith('Write attempt failed') && !l.startsWith('Publishing failed'));
  await payload.update({ collection: 'seo-opportunities', id, depth: 0, data: { notes: joinNotes(...kept, note) } });
}

/** "Publish as written": put the idea's draft post live and mark the idea done. */
export async function publishArticleAction(formData: FormData) {
  const { payload } = await authed();
  const id = Number(formData.get('id'));
  const row = Number.isInteger(id) ? await payload.findByID({ collection: 'seo-opportunities', id, depth: 0, disableErrors: true }) : null;
  const linked = row?.relatedPost;
  const postId = typeof linked === 'object' ? linked?.id : linked;
  if (!row || !postId || (row.status !== 'pending' && row.status !== 'approved')) {
    revalidatePath(PAGE);
    return;
  }
  try {
    // The newest saved draft, so edits made in the CMS go live too.
    const post = await payload.findByID({ collection: 'posts', id: postId, depth: 0, draft: true });
    if (post._status !== 'published') {
      await payload.update({
        collection: 'posts',
        id: postId,
        depth: 0,
        draft: false,
        data: { _status: 'published', publishedAt: post.publishedAt ?? new Date().toISOString() },
      });
    }
  } catch (err) {
    console.error('[cheatcode] publish failed', { id, postId, error: message(err) });
    await noteOn(payload, id, `Publishing failed: ${message(err)}`);
    revalidatePath(PAGE);
    return;
  }
  const now = await figuresNow(row.query);
  await payload.update({
    collection: 'seo-opportunities',
    id,
    depth: 0,
    data: {
      status: 'completed',
      notes: joinNotes(row.notes, `Published ${new Date().toISOString().slice(0, 10)} from Cheatcode.`, now?.note),
      ...(now ? { metrics: now.metrics } : {}),
    },
  });
  // The post's own hook clears its page and the sitemap; the lists are ours to clear.
  revalidateTag('posts');
  revalidatePath('/notes');
  revalidatePath('/notes/tag/[tag]', 'page');
  revalidatePath(PAGE);
}

// ---- Backlinks -------------------------------------------------------------

const PATH = /^\/[\w\-/]{0,299}$/;

export async function markBacklinkDoneAction(formData: FormData) {
  const { payload, user } = await authed();
  const path = String(formData.get('path') ?? '');
  if (!PATH.test(path)) return;
  const note = String(formData.get('note') ?? '').trim().slice(0, 1000) || null;
  await dbOf(payload).run(
    `insert into cheatcode.seo_backlinks_done (path, note, done_at, done_by) values ($1, $2, now(), $3)
     on conflict (path) do update set note = excluded.note, done_at = excluded.done_at, done_by = excluded.done_by`,
    [path, note, user.email ?? null],
  );
  revalidatePath(PAGE);
}

export async function undoBacklinkDoneAction(formData: FormData) {
  const { payload } = await authed();
  await dbOf(payload).run('delete from cheatcode.seo_backlinks_done where path = $1', [String(formData.get('path') ?? '')]);
  revalidatePath(PAGE);
}

/** How many links a page has had, per kind of link text. */
export async function saveBacklinkCountsAction(formData: FormData) {
  const { payload } = await authed();
  const path = String(formData.get('path') ?? '');
  if (!PATH.test(path)) return;
  const n = (k: string) => {
    const v = Math.floor(Number(formData.get(k) ?? 0));
    return Number.isFinite(v) ? Math.min(10_000, Math.max(0, v)) : 0;
  };
  await dbOf(payload).run(
    `insert into cheatcode.seo_backlink_counts (path, brand, url, partial, exact, updated_at) values ($1, $2, $3, $4, $5, now())
     on conflict (path) do update set brand = excluded.brand, url = excluded.url, partial = excluded.partial,
       exact = excluded.exact, updated_at = excluded.updated_at`,
    [path, n('brand'), n('url'), n('partial'), n('exact')],
  );
  revalidatePath(PAGE);
}

// ---- Competitor data -------------------------------------------------------

/** Sites to approach: contacted, not for us, or back on the list. */
export async function decideProspectAction(status: string, formData: FormData) {
  const { payload } = await authed();
  if (status !== 'new' && status !== 'contacted' && status !== 'dismissed') return;
  await dbOf(payload).run(
    `update cheatcode.seo_link_prospects set status = $2, decided_at = case when $2 = 'new' then null else now() end where domain = $1`,
    [String(formData.get('domain') ?? ''), status],
  );
  revalidatePath(PAGE);
}

/** Searches we miss: take one off the list for good. */
export async function decideGapAction(formData: FormData) {
  const { payload } = await authed();
  await dbOf(payload).run("update cheatcode.seo_keyword_gaps set status = 'dismissed', decided_at = now() where keyword = $1", [
    String(formData.get('keyword') ?? ''),
  ]);
  revalidatePath(PAGE);
}

export async function addCompetitorAction(formData: FormData) {
  const { payload } = await authed();
  const domain = cleanDomain(String(formData.get('domain') ?? ''));
  if (!domain || isOurs(domain)) return;
  await dbOf(payload).run(
    `insert into cheatcode.seo_competitors (domain)
     select $1::text where (select count(*) from cheatcode.seo_competitors) < $2::int
     on conflict (domain) do nothing`,
    [domain, MAX_COMPETITORS],
  );
  revalidatePath(PAGE);
}

export async function removeCompetitorAction(formData: FormData) {
  const { payload } = await authed();
  await dbOf(payload).run('delete from cheatcode.seo_competitors where domain = $1', [String(formData.get('domain') ?? '')]);
  revalidatePath(PAGE);
}

/** Refresh the DataForSEO lists now. What went wrong is kept on the run and shown there. */
export async function refreshMarketAction() {
  const { payload } = await authed();
  try {
    await refreshMarket(dbOf(payload));
  } catch (err) {
    console.error('[cheatcode] refresh failed', message(err));
  }
  revalidatePath(PAGE);
}
