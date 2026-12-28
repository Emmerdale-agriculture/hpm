import type { CollectionConfig } from 'payload';

/**
 * SeoOpportunities — ideas from Cheatcode's monthly review, and the link agency's briefs.
 *
 * Populated by /api/cron/seo-agent. Nothing is published by itself;
 * everything lands here as `pending`, reviewed at /admin-stats/cheatcode.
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
      'The raw records behind the Cheatcode page (/admin-stats/cheatcode), which is the easier place to review them.',
  },
  access: {
    read: ({ req }) => Boolean(req.user),
    create: ({ req }) => Boolean(req.user),
    update: ({ req }) => Boolean(req.user),
    delete: ({ req }) => Boolean(req.user),
  },
  defaultSort: '-weekIdentified',
  // Two runs at once can't save the same idea twice.
  indexes: [{ fields: ['weekIdentified', 'query', 'type'], unique: true }],
  hooks: {
    beforeChange: [
      // The rest between ideas and the outcome review both run from
      // decidedAt, so it always matches the latest decision: stamped when a
      // row becomes completed or rejected, cleared when it is reopened.
      // Superseded rows are left alone on purpose: a date there means "covered
      // by another row's draft", which only Cheatcode's clustering claims.
      ({ data, originalDoc }) => {
        const status = data?.status ?? originalDoc?.status;
        if (!originalDoc) {
          return (status === 'completed' || status === 'rejected') && !data.decidedAt ? { ...data, decidedAt: new Date().toISOString() } : data;
        }
        if (originalDoc.status === status) return data;
        if (status === 'completed' || status === 'rejected') {
          const setByHand = data.decidedAt && data.decidedAt !== originalDoc.decidedAt;
          return setByHand ? data : { ...data, decidedAt: new Date().toISOString() };
        }
        if (status === 'pending') return { ...data, decidedAt: null };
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
    { name: 'targetUrl', type: 'text', admin: { description: 'The address the search lands on, as Google reports it.' } },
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
          'Proposed changes — schema varies by type. meta_rewrite: { alternatives: [{title,meta,rationale}] }. on_page_tweak: { newH2, newH2Body, internalLinksToAdd, faqAdditions }. new_article: { title, metaDescription, slug, bodyMarkdown }. link_target: { pageUrl, leadQuery, queries, linksRequested, targetDa, daBand, anchors }.',
      },
    },
    { name: 'relatedQueries', type: 'json', admin: { description: 'Other wordings of the same search this draft covers.' } },
    { name: 'competingPages', type: 'json', admin: { description: 'Other pages of ours Google shows for the same search.' } },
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
