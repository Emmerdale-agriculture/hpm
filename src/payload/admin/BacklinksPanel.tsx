import type { Payload } from 'payload';

import { BacklinkBriefs, type BriefRow, type Draft, type Placement } from './BacklinkBriefs';

const DAY = 86_400_000;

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
      <div style={{ marginTop: 16 }}>
        <strong>Backlinks</strong>
        <p>Couldn&apos;t load backlink briefs: {err instanceof Error ? err.message : String(err)}</p>
      </div>
    );
  }

  const rows: BriefRow[] = docs.map((d) => {
    const draft = (d.draftContent ?? {}) as Draft;
    return {
      id: Number(d.id),
      week: String(d.weekIdentified),
      status: String(d.status),
      draft,
      requested: Math.max(1, Number(draft.linksRequested ?? 1)),
      placements: (d.placements as Placement[] | undefined) ?? [],
    };
  });
  return <BacklinkBriefs initial={rows} now={Date.now()} embedded={embedded} />;
}
