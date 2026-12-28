/**
 * What Cheatcode reads from and writes to the CMS: the opportunities, the
 * list of pages the site has, and the unpublished post an article draft
 * lands in. Everything goes through Payload's Local API.
 */

import { getPayload, type Payload, type Where } from 'payload';
import config from '@payload-config';
import { HUBS } from './config';
import { markdownToLexical } from './markdownLexical';
import { normalisePath } from './pageContext';
import type { NewArticleDraft, Opportunity, OpportunityType } from './types';

export type { Payload };

export async function getPayloadClient(): Promise<Payload> {
  return getPayload({ config });
}

/** A page Cheatcode may link to or collide with. */
export type SiteDoc = {
  path: string;
  title: string;
  kind: 'note' | 'service' | 'hub';
  id?: number;
  collection?: 'posts' | 'services';
};

export type SiteDocs = {
  docs: SiteDoc[];
  /** Paths of commentary posts: ours, but not the paddock business. Never a target, never linked to. */
  commentary: Set<string>;
};

/** Every published page: the hubs, service pages and articles. */
export async function loadSiteDocs(payload: Payload): Promise<SiteDocs> {
  const published: Where = { _status: { equals: 'published' } };
  const [posts, services] = await Promise.all([
    payload.find({ collection: 'posts', where: published, limit: 1000, depth: 0, sort: '-publishedAt', select: { title: true, slug: true, category: true } }),
    payload.find({ collection: 'services', where: published, limit: 200, depth: 0, select: { title: true, slug: true } }),
  ]);
  const commentary = new Set(posts.docs.filter((p) => p.category === 'commentary').map((p) => `/notes/${p.slug}`));
  return {
    commentary,
    docs: [
      ...HUBS.map((h) => ({ path: h.path, title: h.title, kind: h.topic ? ('service' as const) : ('hub' as const) })),
      ...services.docs.map((d) => ({ path: `/services/${d.slug}`, title: String(d.title), kind: 'service' as const, id: Number(d.id), collection: 'services' as const })),
      ...posts.docs
        .filter((d) => d.category !== 'commentary')
        .map((d) => ({ path: `/notes/${d.slug}`, title: String(d.title), kind: 'note' as const, id: Number(d.id), collection: 'posts' as const })),
    ],
  };
}

export async function findExistingOpportunity(
  payload: Payload,
  key: { weekIdentified: string; query: string; type: OpportunityType },
): Promise<number | null> {
  const res = await payload.find({
    collection: 'seo-opportunities',
    where: { and: [{ weekIdentified: { equals: key.weekIdentified } }, { query: { equals: key.query } }, { type: { equals: key.type } }] },
    limit: 1,
    depth: 0,
  });
  return res.docs[0] ? Number(res.docs[0].id) : null;
}

/**
 * How long a decided search stays off the pending list. Long enough for a
 * shipped change to be recrawled and show in Search Console; short enough
 * that a fix which didn't work comes back. Without it the same searches were
 * raised every month: 38 of the first 66 opportunities were repeats.
 */
export const COOLDOWN_DAYS = 120;

/**
 * A prior row that holds a search back: any type, still open, or decided
 * within the cooldown whatever its outcome.
 */
export async function findActivePrior(payload: Payload, query: string, now = Date.now()): Promise<number | null> {
  const res = await payload.find({
    collection: 'seo-opportunities',
    where: { query: { equals: query } },
    sort: '-createdAt',
    limit: 50,
    depth: 0,
    select: { status: true, createdAt: true, decidedAt: true },
  });
  const hit = res.docs.find((d) => holdsQuery(d, now));
  return hit ? Number(hit.id) : null;
}

/**
 * The cooldown rule, pure so it can be tested. The rest runs from the
 * decision, not from when the row was raised: a change shipped two months
 * after it was suggested still needs its full time to be recrawled.
 * Superseded rows only count when they carry a decision, or rows Cheatcode
 * held back itself would renew their own suppression forever.
 */
export function holdsQuery(r: { status?: string | null; createdAt: string; decidedAt?: string | null }, now = Date.now()): boolean {
  if (r.status === 'pending' || r.status === 'approved') return true;
  const recent = Date.parse(r.decidedAt ?? r.createdAt) > now - COOLDOWN_DAYS * 86_400_000;
  return recent && (r.status !== 'superseded' || Boolean(r.decidedAt));
}

export async function insertOpportunity(
  payload: Payload,
  opp: Opportunity,
  args: {
    runId: string;
    status: 'pending' | 'superseded';
    docs: SiteDoc[];
    decidedAt?: string;
    notes?: string;
    relatedPost?: number;
  },
): Promise<number> {
  const target = opp.targetUrl ? docFor(opp.targetUrl, args.docs) : null;
  try {
    const created = await payload.create({
      collection: 'seo-opportunities',
      depth: 0,
      data: {
        query: opp.query,
        type: opp.type,
        intent: opp.intent,
        status: args.status,
        weekIdentified: opp.weekIdentified,
        metrics: opp.metrics,
        analytics: opp.analytics ?? undefined,
        rationale: opp.rationale,
        targetUrl: opp.targetUrl,
        targetPage: target ? { relationTo: target.collection!, value: target.id! } : undefined,
        draftContent: opp.draftContent ?? undefined,
        relatedQueries: opp.relatedQueries,
        competingPages: opp.competingPages,
        relatedPost: args.relatedPost,
        deferred: Boolean(opp.deferred),
        agentRunId: args.runId,
        notes: args.notes,
        decidedAt: args.decidedAt,
      },
    });
    return Number(created.id);
  } catch (err) {
    // Another run got there first: the unique key makes this a no-op.
    const id = await findExistingOpportunity(payload, opp).catch(() => null);
    if (id) return id;
    throw err;
  }
}

/** The CMS document behind one of our addresses, if it has one. */
export function docFor(url: string, docs: SiteDoc[]): SiteDoc | null {
  const path = normalisePath(url);
  return docs.find((d) => d.path === path && d.id !== undefined && d.collection) ?? null;
}

/**
 * Put an article in the CMS as an unpublished post. A taken slug gets a
 * numeric suffix rather than failing.
 */
export async function createDraftPost(payload: Payload, draft: NewArticleDraft): Promise<number> {
  for (let n = 1; n <= 5; n++) {
    const slug = n === 1 ? draft.slug : `${draft.slug}-${n}`;
    const taken = await payload.find({ collection: 'posts', where: { slug: { equals: slug } }, limit: 1, depth: 0, draft: true, select: { slug: true } });
    if (taken.docs.length) continue;
    const created = await payload.create({
      collection: 'posts',
      draft: true,
      depth: 0,
      data: {
        title: draft.title,
        slug,
        excerpt: draft.metaDescription.slice(0, 280) || undefined,
        category: 'paddock',
        seoSource: 'agent',
        _status: 'draft',
        seo: { metaTitle: draft.title.length <= 60 ? draft.title : undefined, metaDescription: draft.metaDescription || undefined },
        content: [{ blockType: 'richText', content: markdownToLexical(draft.bodyMarkdown) as never }],
      },
    });
    return Number(created.id);
  }
  throw new Error(`no free slug for ${draft.slug}`);
}

/** Absolute URL for a site path, on the origin Search Console reports. */
export function absoluteUrl(origin: string, path: string): string {
  return `${origin.replace(/\/+$/, '')}${normalisePath(path)}`;
}
