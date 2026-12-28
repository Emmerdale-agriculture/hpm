/**
 * Shared types for Cheatcode's monthly review.
 *
 * Pipeline: GSC rows → grouped per query → triaged by position band →
 * classified (Haiku) → collision check → cooldown gates → clustered per page
 * → drafted (Opus, grounded in the live page) → saved as seo-opportunities →
 * digest email. The link agency's brief (link_target) is raised per page.
 */

export type Intent = 'transactional' | 'navigational' | 'commercial' | 'informational' | 'local';

/** Raised per search. */
export type QueryOpportunityType = 'meta_rewrite' | 'on_page_tweak' | 'new_article';

/** `link_target` is raised per PAGE: one the link agency should point links at (linkTargets.ts). */
export type OpportunityType = QueryOpportunityType | 'link_target';

export type PageShare = { page: string; impressions: number; position: number };

/** One GSC query, keyed to the page that holds most of its impressions. */
export type QueryRow = {
  query: string;
  page?: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
  /**
   * Other site URLs Google served for this query with meaningful volume.
   * Non-empty means the query is split between pages: cannibalisation.
   */
  otherPages?: PageShare[];
};

export type Classification = {
  intent: Intent;
  skip: boolean;
  rationale: string;
};

export type MetaRewriteDraft = {
  alternatives: Array<{ title: string; meta: string; rationale: string }>;
};

export type OnPageTweakDraft = {
  newH2: string;
  newH2Body: string;
  /** `path` is a full site path from the site map, e.g. "/services/hedge-cutting". */
  internalLinksToAdd: Array<{ anchor: string; path: string; reason: string }>;
  faqAdditions: Array<{ question: string; answer: string }>;
  rationale: string;
};

export type NewArticleDraft = {
  title: string;
  metaDescription: string;
  slug: string;
  bodyMarkdown: string;
};

/** GA4 engagement for an opportunity's target page (same window as GSC). */
export type PageAnalytics = {
  sessions: number;
  engagedSessions: number;
  engagementRate: number;
  avgSessionDuration: number;
  keyEvents: number;
};

const LOW_ENGAGEMENT_RATE = 0.35;
const MIN_SESSIONS_TO_JUDGE = 10;

/** Enough visits to judge, and most of them leave without doing anything. */
export function lowEngagement(a: PageAnalytics): boolean {
  return a.sessions >= MIN_SESSIONS_TO_JUDGE && a.engagementRate < LOW_ENGAGEMENT_RATE;
}

/**
 * The brief for the backlink agency: which page, how many links, the DA to
 * aim for (from the band in Cheatcode settings), and anchor text drawn from
 * the queries the page is already being shown for.
 */
export type LinkTargetDraft = {
  pageUrl: string;
  /** Best usable search phrase for the page: a label for the brief, not what outcomes measure (see baseline). */
  leadQuery: string;
  queries: Array<{ query: string; impressions: number; clicks: number; position: number }>;
  linksRequested: number;
  targetDa: number;
  daBand: { min: number; max: number };
  anchors: Array<{ text: string; kind: 'exact' | 'partial' | 'branded' | 'url'; share: number }>;
  /** One anchor per requested link, rotated monthly so the mix holds over time. */
  anchorPlan?: string[];
  /**
   * Whole-page Search Console totals (every query, page dimension) over the
   * brief's window. Outcomes compare the page's totals against this: the
   * holistic view, so no single query (or a junk one) decides the verdict.
   * Absent on briefs made before 2026-12-01 unless backfilled.
   */
  baseline?: PageBaseline;
};

export type PageBaseline = {
  clicks: number;
  impressions: number;
  /** Impression-weighted average position across all the page's queries. */
  position: number;
  start: string;
  end: string;
  /** 'brief' = taken when the brief was written; 'first-link' = the 28 days before its first link went live. */
  basis?: 'brief' | 'first-link';
  /**
   * Whole-site totals over the same window. Outcomes scale the page's
   * baseline by the site's own change, so seasonal swings (traffic here
   * drops hard Nov–Apr) don't read as the links working or failing.
   */
  site?: { clicks: number; impressions: number };
};

export type DraftContent = MetaRewriteDraft | OnPageTweakDraft | NewArticleDraft | LinkTargetDraft;

export type Opportunity = {
  query: string;
  type: OpportunityType;
  intent: Intent;
  weekIdentified: string;
  metrics: { impressions: number; clicks: number; ctr: number; position: number; expectedCtr?: number };
  rationale: string;
  targetUrl?: string;
  draftContent: DraftContent | null;
  /** Same-page variants folded into this opportunity. */
  relatedQueries?: Array<{ query: string; impressions: number; position: number }>;
  /** Other URLs on the site Google shows for the primary query. */
  competingPages?: PageShare[];
  /** new_article past the per-run cap: persisted with no draft. */
  deferred?: boolean;
  /** GA4 for the target page; null when GA4 is off or had no row for it. */
  analytics?: PageAnalytics | null;
};

export type LinkTargetOpportunity = Opportunity & { type: 'link_target'; draftContent: LinkTargetDraft };

export type OutcomeCheck = {
  id: number;
  query: string;
  type: OpportunityType;
  decidedAt: string;
  before: { impressions: number; clicks: number; position: number };
  /** null = no impressions in this run's window (confirmed by an exact lookup). */
  now: { impressions: number; clicks: number; position: number } | null;
  verdict: 'improved' | 'flat' | 'worse' | 'gone';
  /** link_target only: links ticked off; decidedAt is then the latest one's liveAt. */
  linksLive?: number;
  /** link_target only: judged on whole-page totals (baseline), not one search. */
  wholePage?: boolean;
  /** Whole-page only: site-wide impressions now ÷ then (the seasonal adjustment applied). */
  siteFactor?: number;
};

export type LinkBriefSummary = {
  linksTotal: number;
  averageTargetDa: number | null;
  daBand: { min: number; max: number };
  /** Would have had links, but GA4 shows it losing visitors: fix it first. */
  fixFirst: Array<{ path: string; sessions: number; engagementRate: number }>;
  /** Would have had links, but another of our pages holds its main search. */
  rivals: Array<{ path: string; rival: string; query: string }>;
  /** Set when a campaign made with the button already covers this month. */
  coveredBy?: string;
};

export type AgentRunSummary = {
  runId: string;
  weekIdentified: string;
  dryRun: boolean;
  gscRange: { start: string; end: string };
  counts: {
    rowsFromGsc: number;
    /** Searches that look like rank checkers, left out before triage. */
    automatedSkipped: number;
    candidates: number;
    classified: number;
    metaRewrites: number;
    onPageTweaks: number;
    newArticles: number;
    deferred: number;
    heldBack: number;
    linkTargets: number;
  };
  /** Pending opportunities raised by this run (cluster leads only). */
  opportunities: Opportunity[];
  /** Queries that qualified but sit inside the cooldown. */
  heldBack: Array<{ query: string; type: OpportunityType; priorId: number }>;
  outcomes: OutcomeCheck[];
  linkBrief: LinkBriefSummary | null;
  /** Open agency briefs and how many of their links are ticked off. */
  linksInProgress: Array<{ id: number; path: string; placed: number; requested: number; weekIdentified: string }>;
  spendUsd: number;
  errors: string[];
};

/** ISO-week label, e.g. "2026-W17". UTC week, ISO 8601. */
export function isoWeekLabel(d: Date = new Date()): string {
  // ISO week: Monday is day 1; week 1 contains the first Thursday.
  const date = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((date.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${date.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

/** Position-expected CTR benchmarks (industry aggregate), positions 1–5. */
const POSITION_CTR: Record<number, number> = {
  1: 0.28,
  2: 0.15,
  3: 0.10,
  4: 0.07,
  5: 0.05,
};

export function expectedCtrForPosition(position: number): number | undefined {
  return POSITION_CTR[Math.round(position)];
}
