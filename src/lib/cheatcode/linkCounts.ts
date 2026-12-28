/**
 * How many links each page has, from the three places we hear of them:
 * typed in, found by DataForSEO, and ticked off as delivered by the agency.
 * They overlap, so the highest of each kind is used, never the sum. Links
 * ordered but not live yet are counted separately, so the next order allows
 * for them. The arithmetic is pure; loadLinkState reads it all.
 */

import { HOME_PATH, NO_LINKS, type AnchorKind, type LinkCounts } from './backlinks';
import { anchorKindOf } from './linkTargets';
import { HOME_GOAL_SEARCHES } from './config';
import { anchorKind, foundCounts, mergeCounts, type OwnLink } from './ownLinks';
import { normalisePath } from './pageContext';
import { holdsQuery, type Payload } from './persist';
import { dbOf, loadDone, loadTypedCounts, type DoneRow } from './store';
import type { LinkTargetDraft } from './types';

export type Brief = {
  id: number;
  path: string;
  status: string;
  weekIdentified: string;
  createdAt: string;
  decidedAt: string | null;
  requested: number;
  anchors: LinkTargetDraft['anchors'];
  anchorPlan: string[];
  placements: { anchor: string | null }[];
};

export const isOpen = (b: Pick<Brief, 'status'>) => b.status === 'pending' || b.status === 'approved';

type SearchesOf = (path: string) => string[];

function kindOf(b: Brief, anchor: string | null, searchesOf: SearchesOf): AnchorKind {
  const text = (anchor ?? '').trim();
  const planned = b.anchors.find((a) => a.text.toLowerCase() === text.toLowerCase());
  return planned ? anchorKindOf(planned.kind) : anchorKind(text, searchesOf(b.path));
}

function add(m: Map<string, LinkCounts>, path: string, kind: AnchorKind) {
  const c = { ...(m.get(path) ?? NO_LINKS) };
  c[kind] += 1;
  m.set(path, c);
}

/** Links the agency has put live, per page. */
export function placedCounts(briefs: Brief[], searchesOf: SearchesOf): Map<string, LinkCounts> {
  const out = new Map<string, LinkCounts>();
  for (const b of briefs) for (const p of b.placements) add(out, b.path, kindOf(b, p.anchor, searchesOf));
  return out;
}

/** Links per page once every open brief is delivered. `except` leaves one week's briefs out: they are being redone. */
export function withOrdered(live: Map<string, LinkCounts>, briefs: Brief[], searchesOf: SearchesOf, except?: string): Map<string, LinkCounts> {
  const out = new Map(live);
  for (const b of briefs) {
    if (!isOpen(b) || b.weekIdentified === except) continue;
    for (let i = b.placements.length; i < b.requested; i++) add(out, b.path, kindOf(b, b.anchorPlan[i] ?? null, searchesOf));
  }
  return out;
}

/**
 * The earlier brief that keeps a page off a new one. An open brief always
 * does; after that a page rests for the cooldown, except the home page,
 * which is meant to have about half of every month's links. This week's own
 * briefs don't count, so running twice gives the same answer.
 */
export function briefHolding(briefs: Brief[], path: string, week: string, now = Date.now()): number | null {
  const hit = briefs.find(
    (b) => b.path === path && b.weekIdentified !== week && (path === HOME_PATH ? isOpen(b) : holdsQuery(b, now)),
  );
  return hit?.id ?? null;
}

export async function loadBriefs(payload: Payload): Promise<Brief[]> {
  const res = await payload.find({
    collection: 'seo-opportunities',
    where: { type: { equals: 'link_target' } },
    sort: '-createdAt',
    limit: 1000,
    depth: 0,
  });
  return res.docs.map((d) => {
    const draft = (d.draftContent ?? {}) as Partial<LinkTargetDraft>;
    return {
      id: Number(d.id),
      path: normalisePath(draft.pageUrl ?? d.query.replace(/^links → /, '')),
      status: d.status,
      weekIdentified: d.weekIdentified,
      createdAt: d.createdAt,
      decidedAt: d.decidedAt ?? null,
      requested: Math.max(1, Number(draft.linksRequested ?? 1)),
      anchors: draft.anchors ?? [],
      anchorPlan: draft.anchorPlan ?? [],
      placements: (d.placements ?? []).map((p) => ({ anchor: p.anchor ?? null })),
    };
  });
}

export type LinkState = {
  typed: Map<string, LinkCounts>;
  /** Links live now, from all three sources. */
  live: Map<string, LinkCounts>;
  briefs: Brief[];
  done: DoneRow[];
  searchesOf: SearchesOf;
};

export async function loadLinkState(payload: Payload, searches: Record<string, string[]>): Promise<LinkState> {
  const db = dbOf(payload);
  const [typed, own, done, briefs] = await Promise.all([
    loadTypedCounts(db),
    db.read<Pick<OwnLink, 'path' | 'anchor' | 'dofollow' | 'spam'>>('select path, anchor, dofollow, spam from cheatcode.seo_own_links'),
    loadDone(db),
    loadBriefs(payload),
  ]);
  const searchesOf = (path: string) => [...(path === HOME_PATH ? HOME_GOAL_SEARCHES : []), ...(searches[path] ?? [])];
  const live = mergeCounts(mergeCounts(typed, foundCounts(own, searchesOf)), placedCounts(briefs, searchesOf));
  return { typed, live, briefs, done, searchesOf };
}
