import type { CollectionConfig } from 'payload';

/**
 * SeoOpportunities — drafts produced by the weekly Cheatcode SEO agent.
 *
 * Populated by the cron at /api/cheatcode. The agent never publishes;
 * everything lands here as `pending` for Tom to review and act on.
 *
 * Uniqueness: weekIdentified + query + type — re-running the same
 * week's data must not create duplicates.
 */
export const SeoOpportunities: CollectionConfig = {
  slug: 'seo-opportunities',
  labels: { singular: 'SEO opportunity', plural: 'SEO opportunities' },
  admin: {
    useAsTitle: 'query',
    defaultColumns: ['query', 'type', 'status', 'weekIdentified', 'metrics.impressions', 'metrics.position'],
    group: 'Cheatcode',
    components: {
      // Where to send the agency's links + per-link tick-off.
      beforeList: ['@/payload/admin/BacklinksPanel#BacklinksPanel'],
    },
    description:
      'Weekly opportunities surfaced by the agent. Review pending rows and apply the suggested changes by hand.',
  },
  access: {
    read: ({ req }) => Boolean(req.user),
    create: ({ req }) => Boolean(req.user),
    update: ({ req }) => Boolean(req.user),
    delete: ({ req }) => Boolean(req.user),
  },
  defaultSort: '-weekIdentified',
  hooks: {
    beforeChange: [
      // The outcome check only re-measures rows with decidedAt, and nobody
      // remembered to fill it by hand: stamp it when a row is first marked
      // completed or rejected. Superseded rows are left alone on purpose —
      // findActivePriorOpportunity treats decidedAt on those as "a real
      // decision", which only the agent's clustering should claim.
      ({ data, originalDoc }) => {
        const status = data?.status ?? originalDoc?.status;
        const changed = !originalDoc || originalDoc.status !== status;
        if (changed && (status === 'completed' || status === 'rejected') && !data?.decidedAt && !originalDoc?.decidedAt) {
          return { ...data, decidedAt: new Date().toISOString() };
        }
        return data;
      },
    ],
  },
  fields: [
    { name: 'query', type: 'text', required: true, index: true },
    {
      name: 'type',
      type: 'select',
      required: true,
      options: [
        { label: 'Meta rewrite', value: 'meta_rewrite' },
        { label: 'On-page tweak', value: 'on_page_tweak' },
        { label: 'New article', value: 'new_article' },
        { label: 'Backlink target', value: 'link_target' },
      ],
    },
    {
      name: 'intent',
      type: 'select',
      options: [
        { label: 'Transactional', value: 'transactional' },
        { label: 'Navigational', value: 'navigational' },
        { label: 'Commercial', value: 'commercial' },
        { label: 'Informational', value: 'informational' },
        { label: 'Local', value: 'local' },
      ],
    },
    {
      name: 'status',
      type: 'select',
      required: true,
      defaultValue: 'pending',
      options: [
        { label: 'Pending review', value: 'pending' },
        { label: 'Approved', value: 'approved' },
        { label: 'Rejected', value: 'rejected' },
        { label: 'Completed', value: 'completed' },
        { label: 'Superseded', value: 'superseded' },
      ],
      admin: { position: 'sidebar' },
    },
    {
      name: 'weekIdentified',
      type: 'text',
      required: true,
      index: true,
      admin: { description: 'ISO week, e.g. 2026-W17.' },
    },
    {
      name: 'metrics',
      type: 'group',
      fields: [
        { name: 'impressions', type: 'number' },
        { name: 'clicks', type: 'number' },
        { name: 'ctr', type: 'number', admin: { description: 'Decimal, e.g. 0.034 = 3.4%.' } },
        { name: 'position', type: 'number' },
        { name: 'expectedCtr', type: 'number', admin: { description: 'Position-expected CTR benchmark.' } },
      ],
    },
    {
      name: 'analytics',
      type: 'json',
      admin: {
        description:
          'GA4 for the target page over the same window as the GSC metrics: { sessions, engagedSessions, engagementRate, avgSessionDuration, keyEvents }. Empty when GA4 had no data for the page.',
      },
    },
    {
      name: 'rationale',
      type: 'textarea',
      admin: { description: 'Why the agent flagged this.' },
    },
    {
      name: 'targetPage',
      type: 'relationship',
      relationTo: ['pages', 'posts', 'services'],
      admin: { description: 'For meta_rewrite, on_page_tweak and link_target.' },
    },
    {
      name: 'draftContent',
      type: 'json',
      admin: {
        description:
          'Proposed changes — schema varies by type. meta_rewrite: { alternatives: [{title,meta,rationale}] }. on_page_tweak: { newH2, newH2Body, internalLinksToAdd, faqAdditions }. new_article: { title, metaDescription, slug, bodyMarkdown, suggestedInternalLinks }. link_target: { pageUrl, leadQuery, queries, linksRequested, targetDa, daBand, anchors }.',
      },
    },
    {
      name: 'relatedPost',
      type: 'relationship',
      relationTo: 'posts',
      admin: { description: 'For new_article — the draft Post created alongside this opportunity.' },
    },
    {
      name: 'deferred',
      type: 'checkbox',
      defaultValue: false,
      admin: {
        description:
          'For new_article — true when the row was queued past the per-week generation cap and has no draft yet. Read-only signal for the digest.',
        readOnly: true,
        position: 'sidebar',
      },
    },
    {
      name: 'placements',
      type: 'array',
      labels: { singular: 'Link placed', plural: 'Links placed' },
      admin: {
        condition: (data) => data?.type === 'link_target',
        description:
          'link_target only: one row per backlink the agency has put live. Ticked off from the Backlinks panel above the list. Cheatcode re-measures the page 6–26 weeks after the latest liveAt.',
      },
      fields: [
        { name: 'anchor', type: 'text', admin: { description: 'Anchor text actually used.' } },
        { name: 'sourceUrl', type: 'text', admin: { description: 'The page the link sits on.' } },
        { name: 'da', type: 'number', admin: { description: 'DA of the linking site, as the agency reported it.' } },
        { name: 'liveAt', type: 'date', required: true },
      ],
    },
    { name: 'notes', type: 'textarea' },
    {
      name: 'decidedAt',
      type: 'date',
      admin: { date: { pickerAppearance: 'dayAndTime' } },
    },
    {
      name: 'agentRunId',
      type: 'text',
      admin: { readOnly: true, description: 'Internal — links opportunities back to a single agent run.' },
    },
  ],
  timestamps: true,
};
