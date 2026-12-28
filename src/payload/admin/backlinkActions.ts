'use server';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getPayload } from 'payload';
import config from '@payload-config';

import { earliestLive, pageTotals, windowBefore } from '@/lib/cheatcode/linkBrief';

/**
 * Server actions behind the Backlinks panel on the SEO opportunities list.
 *
 * Status follows the placements: the first link placed moves a brief to
 * `approved` (in progress), the last one to `completed` (the collection hook
 * stamps decidedAt). Cheatcode's outcome review keys link targets off the
 * latest placement's liveAt, not the status change.
 */

const LIST = '/admin/collections/seo-opportunities';
const CHEATCODE = '/admin-stats/cheatcode';

type Placement = { id?: string; anchor?: string | null; sourceUrl?: string | null; da?: number | null; liveAt: string };

async function authed() {
  const payload = await getPayload({ config });
  const h = await headers();
  const { user } = await payload.auth({ headers: h });
  if (!user) redirect(`/admin/login?redirect=${encodeURIComponent(LIST)}`);
  // Go back to the page the user was on (keeps the list's filters/sort).
  const ref = h.get('referer');
  let back = LIST;
  try {
    if (ref) {
      const u = new URL(ref);
      if (u.pathname.startsWith(LIST)) back = `${u.pathname}${u.search}`;
      else if (u.pathname === CHEATCODE) back = `${CHEATCODE}#links-agency`;
    }
  } catch {
    /* default */
  }
  return { payload, user, back };
}

async function loadLinkTarget(payload: Awaited<ReturnType<typeof getPayload>>, id: number) {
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
 * Retake the whole-page baseline when the EARLIEST live date changes (first
 * tick, an earlier-dated link ticked later, or the earliest one undone), so
 * the "before" window is always the 28 settled days before any link was live
 * and the outcome is a clean before/after (traffic here is seasonal).
 * Returns new draftContent, or undefined to leave it alone (no change, no
 * links left, or GSC failed: the existing baseline stands).
 */
async function rebaseline(
  draftContent: unknown,
  before: Array<{ liveAt?: string | null }>,
  after: Array<{ liveAt?: string | null }>,
): Promise<Record<string, unknown> | undefined> {
  const draft = draftContent as Record<string, unknown> | null;
  const was = earliestLive(before);
  const now = earliestLive(after);
  if (!draft || typeof draft.pageUrl !== 'string' || !now || now === was) return undefined;
  const first = new Date(now);
  if (first.getTime() > Date.now()) return undefined;
  try {
    const t = (await pageTotals(windowBefore(first), [draft.pageUrl])).get(draft.pageUrl);
    return t ? { ...draft, baseline: { ...t, basis: 'first-link' } } : undefined;
  } catch {
    return undefined;
  }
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

export async function tickOffLink(formData: FormData): Promise<void> {
  const { payload, back } = await authed();
  const id = Number(formData.get('id'));
  const { doc, requested, placements } = await loadLinkTarget(payload, id);

  const daRaw = Number(formData.get('da'));
  const dateRaw = String(formData.get('liveAt') ?? '');
  const liveAt = /^\d{4}-\d{2}-\d{2}$/.test(dateRaw) ? new Date(`${dateRaw}T12:00:00Z`) : new Date();
  const next: Placement[] = [
    ...placements,
    {
      anchor: String(formData.get('anchor') ?? '').trim() || null,
      sourceUrl: cleanUrl(formData.get('sourceUrl')),
      da: Number.isFinite(daRaw) && daRaw > 0 ? Math.round(daRaw) : null,
      liveAt: liveAt.toISOString(),
    },
  ];
  const draftContent = await rebaseline(doc.draftContent, placements, next);
  await payload.update({
    collection: 'seo-opportunities',
    id: doc.id,
    data: { placements: next, status: statusFor(next.length, requested), ...(draftContent ? { draftContent } : {}) },
  });
  redirect(back);
}

export async function undoLink(formData: FormData): Promise<void> {
  const { payload, back } = await authed();
  const id = Number(formData.get('id'));
  const placementId = String(formData.get('placementId') ?? '');
  const { doc, requested, placements } = await loadLinkTarget(payload, id);
  const next = placements.filter((p) => p.id !== placementId);
  if (next.length !== placements.length) {
    const draftContent = await rebaseline(doc.draftContent, placements, next);
    await payload.update({
      collection: 'seo-opportunities',
      id: doc.id,
      // Back to in-progress; a later tick re-completes it. decidedAt is left
      // as it was: outcomes for link targets key off liveAt instead.
      data: { placements: next, status: statusFor(next.length, requested), ...(draftContent ? { draftContent } : {}) },
    });
  }
  redirect(back);
}

export async function skipBrief(formData: FormData): Promise<void> {
  const { payload, user, back } = await authed();
  const id = Number(formData.get('id'));
  const { doc } = await loadLinkTarget(payload, id);
  const stamp = `Skipped from the Backlinks panel by ${user?.email ?? 'admin'} on ${new Date().toISOString().slice(0, 10)}.`;
  await payload.update({
    collection: 'seo-opportunities',
    id: doc.id,
    data: { status: 'rejected', notes: doc.notes ? `${doc.notes}\n${stamp}` : stamp },
  });
  redirect(back);
}
