'use server';

import { headers } from 'next/headers';
import { after } from 'next/server';
import { getPayload } from 'payload';
import config from '@payload-config';

import { earliestLive, pageTotals, windowBefore } from '@/lib/cheatcode/linkBrief';
import { dbOf } from '@/lib/cheatcode/store';

/**
 * Server actions behind the Backlinks panel on the SEO opportunities list.
 *
 * Status follows the placements: the first link placed moves a brief to
 * `approved` (in progress), the last one to `completed` (the collection hook
 * stamps decidedAt). Cheatcode's outcome review keys link targets off the
 * latest placement's liveAt, not the status change.
 *
 * They answer with what was saved and never revalidate or redirect: either
 * would load the whole page again, Google figures and all.
 */

type Placement = { id?: string; anchor?: string | null; sourceUrl?: string | null; da?: number | null; liveAt: string };

export type Saved = {
  status: string;
  placements: Array<{ id: string; anchor?: string | null; sourceUrl?: string | null; da?: number | null; liveAt: string }>;
  /** The "before" figures are being taken again from Search Console. */
  remeasuring: boolean;
};
export type SaveResult = { ok: true; saved?: Saved } | { ok: false; error: string };

type PayloadClient = Awaited<ReturnType<typeof getPayload>>;

/** Run a save for a signed-in user, turning any failure into words for the form. */
async function save(work: (payload: PayloadClient, email: string) => Promise<Saved | undefined>): Promise<SaveResult> {
  try {
    const payload = await getPayload({ config });
    const { user } = await payload.auth({ headers: await headers() });
    if (!user) return { ok: false, error: 'you have been signed out. Sign in again, then retry.' };
    return { ok: true, saved: await work(payload, user.email ?? 'admin') };
  } catch (err) {
    console.error('[backlinks] save failed:', err);
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

async function loadLinkTarget(payload: PayloadClient, id: number) {
  const doc = await payload.findByID({ collection: 'seo-opportunities', id, depth: 0 });
  if (doc.type !== 'link_target') throw new Error(`#${id} is not a backlink target`);
  const requested = Number((doc.draftContent as { linksRequested?: unknown } | null)?.linksRequested ?? 0) || 1;
  const placements = ((doc as { placements?: Placement[] }).placements ?? []).map((p) => ({
    id: p.id,
    anchor: p.anchor ?? null,
    sourceUrl: p.sourceUrl ?? null,
    da: p.da ?? null,
    liveAt: p.liveAt,
  }));
  return { doc, requested, placements };
}

/**
 * The window the whole-page baseline should cover: the 28 settled days before
 * the EARLIEST live link, so the outcome is a clean before/after (traffic here
 * is seasonal). Null when the one stored already does, or there is no link.
 */
function baselineDue(draftContent: unknown, placements: Array<{ liveAt?: string | null }>) {
  const draft = draftContent as { pageUrl?: unknown; baseline?: { start?: string; end?: string; basis?: string } } | null;
  const first = earliestLive(placements);
  if (!first || typeof draft?.pageUrl !== 'string' || Date.parse(first) > Date.now()) return null;
  const range = windowBefore(new Date(first));
  const b = draft.baseline;
  if (b?.basis === 'first-link' && b.start === range.start && b.end === range.end) return null;
  return { pageUrl: draft.pageUrl, first, range };
}

/**
 * Take the baseline again once the answer has gone back: Search Console can
 * need many seconds. Only the baseline is written, and only if the earliest
 * link is still the one it was taken for, so a tick made meanwhile is safe.
 * If Google fails the old baseline stands and the next tick tries again.
 */
function rebaselineLater(payload: PayloadClient, id: number, due: ReturnType<typeof baselineDue>): boolean {
  if (!due) return false;
  after(async () => {
    try {
      const t = (await pageTotals(due.range, [due.pageUrl])).get(due.pageUrl);
      if (!t) return;
      await dbOf(payload).run(
        `update public.seo_opportunities set draft_content = jsonb_set(draft_content, '{baseline}', $2::jsonb)
         where id = $1 and (select min(live_at) from public.seo_opportunities_placements where _parent_id = $1) = $3::timestamptz`,
        [id, JSON.stringify({ ...t, basis: 'first-link' }), due.first],
      );
    } catch (err) {
      console.error(`[backlinks] baseline for #${id} not retaken:`, err);
    }
  });
  return true;
}

/** Store a brief's links and its matching status. */
async function savePlacements(payload: PayloadClient, id: number, draftContent: unknown, next: Placement[], requested: number): Promise<Saved> {
  const doc = await payload.update({
    collection: 'seo-opportunities',
    id,
    data: { placements: next, status: statusFor(next.length, requested) },
    depth: 0,
  });
  return {
    status: doc.status,
    placements: (doc.placements ?? []).map((p) => ({ id: String(p.id), anchor: p.anchor, sourceUrl: p.sourceUrl, da: p.da, liveAt: p.liveAt })),
    remeasuring: rebaselineLater(payload, id, baselineDue(draftContent, next)),
  };
}

const statusFor = (placed: number, requested: number) => (placed >= requested ? 'completed' : 'approved');

function cleanUrl(raw: FormDataEntryValue | null): string | null {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    return u.toString();
  } catch {
    return null;
  }
}

export async function tickOffLink(formData: FormData): Promise<SaveResult> {
  return save(async (payload) => {
    const { doc, requested, placements } = await loadLinkTarget(payload, Number(formData.get('id')));
    const daRaw = Number(formData.get('da'));
    const dateRaw = String(formData.get('liveAt') ?? '');
    const liveAt = /^\d{4}-\d{2}-\d{2}$/.test(dateRaw) ? new Date(`${dateRaw}T12:00:00Z`) : new Date();
    const link: Placement = {
      anchor: String(formData.get('anchor') ?? '').trim() || null,
      sourceUrl: cleanUrl(formData.get('sourceUrl')),
      da: Number.isFinite(daRaw) && daRaw > 0 ? Math.round(daRaw) : null,
      liveAt: liveAt.toISOString(),
    };
    return savePlacements(payload, doc.id, doc.draftContent, [...placements, link], requested);
  });
}

export async function undoLink(formData: FormData): Promise<SaveResult> {
  return save(async (payload) => {
    const placementId = String(formData.get('placementId') ?? '');
    const { doc, requested, placements } = await loadLinkTarget(payload, Number(formData.get('id')));
    // Back to in-progress; a later tick re-completes it. decidedAt is left
    // as it was: outcomes for link targets key off liveAt instead.
    return savePlacements(payload, doc.id, doc.draftContent, placements.filter((p) => p.id !== placementId), requested);
  });
}

export async function skipBrief(formData: FormData): Promise<SaveResult> {
  return save(async (payload, email) => {
    const { doc } = await loadLinkTarget(payload, Number(formData.get('id')));
    const stamp = `Skipped from the Backlinks panel by ${email} on ${new Date().toISOString().slice(0, 10)}.`;
    await payload.update({
      collection: 'seo-opportunities',
      id: doc.id,
      data: { status: 'rejected', notes: doc.notes ? `${doc.notes}\n${stamp}` : stamp },
    });
    return undefined;
  });
}
