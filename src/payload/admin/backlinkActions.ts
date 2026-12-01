'use server';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getPayload } from 'payload';
import config from '@payload-config';

import { pageTotals, windowBefore } from '@/app/api/cheatcode/lib/link-brief';

/**
 * Server actions behind the Backlinks panel on the SEO opportunities list.
 *
 * Status follows the placements: the first link placed moves a brief to
 * `approved` (in progress), the last one to `completed` (the collection hook
 * stamps decidedAt). Cheatcode's outcome review keys link targets off the
 * latest placement's liveAt, not the status change.
 */

const LIST = '/admin/collections/seo-opportunities';

type Placement = { id?: string; anchor?: string | null; sourceUrl?: string | null; da?: number | null; liveAt: string };

async function authed() {
  const payload = await getPayload({ config });
  const h = await headers();
  const { user } = await payload.auth({ headers: h });
  if (!user) redirect(`/admin/login?redirect=${encodeURIComponent(LIST)}`);
  // Go back to the list the user was on (keeps their filters/sort).
  const ref = h.get('referer');
  let back = LIST;
  try {
    if (ref) {
      const u = new URL(ref);
      if (u.pathname.startsWith(LIST)) back = `${u.pathname}${u.search}`;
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
  // First link live: retake the whole-page baseline for the 28 days before
  // it, so the outcome is a clean before/after rather than a comparison with
  // whenever the brief happened to be written (traffic here is seasonal).
  // On any GSC failure the brief's own baseline stands.
  let draftContent: Record<string, unknown> | undefined;
  const draft = doc.draftContent as Record<string, unknown> | null;
  if (placements.length === 0 && draft && typeof draft.pageUrl === 'string' && liveAt.getTime() <= Date.now()) {
    try {
      const range = windowBefore(liveAt);
      const t = (await pageTotals(range, [draft.pageUrl])).get(draft.pageUrl);
      if (t) draftContent = { ...draft, baseline: { ...t, basis: 'first-link' } };
    } catch {
      /* keep the brief's baseline */
    }
  }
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
    await payload.update({
      collection: 'seo-opportunities',
      id: doc.id,
      // Back to in-progress; a later tick re-completes it. decidedAt is left
      // as it was: outcomes for link targets key off liveAt instead.
      data: { placements: next, status: statusFor(next.length, requested) },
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
