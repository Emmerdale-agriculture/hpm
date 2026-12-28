/**
 * Prompts and output schemas for Cheatcode.
 *
 * The system prompts are static strings (cached across a run); everything
 * that varies goes in the user turn. Page content is wrapped in tags and
 * labelled as data: it is our own site, but a note body can quote anything.
 */

import * as z from 'zod/v4';
import { BUSINESS, VOICE } from './config';

// --- classifier -------------------------------------------------------

export const CLASSIFY_SYSTEM = `${BUSINESS}

You classify one Google search query that brings impressions to the site.

INTENT:
- transactional: wants to hire now ("paddock topping near me", "hedge cutting contractor")
- local: service intent with a place ("paddock maintenance basingstoke")
- navigational: looking for a specific brand or site
- commercial: comparing before deciding ("cost of paddock topping", "flail vs rotary topper")
- informational: wants to learn ("how often should you top a paddock", "what is ragwort")

SKIP (skip=true) when acting on the query has no realistic path to an enquiry for paddock or land work:
- bare dictionary lookups ("rotavation meaning", "what does harrowing mean")
- garden scale with no land-work angle (lawns, houseplants, artificial grass)
- places well outside Hampshire and its surrounding counties
- jobs, careers, or machinery and hay for sale
- work the business doesn't do, such as fencing
- other businesses' brand names
Do NOT skip how-to and problem-solving questions a landowner researches before hiring ("why is my paddock waterlogged"); those lead to enquiries.

Give a one-sentence rationale.`;

export const ClassificationSchema = z.object({
  intent: z.enum(['transactional', 'navigational', 'commercial', 'informational', 'local']),
  skip: z.boolean(),
  rationale: z.string(),
});

// --- meta rewrite -----------------------------------------------------

export const META_SYSTEM = `${BUSINESS}

${VOICE}

You write title tags and meta descriptions to lift click-through for a page that already ranks in the top five for a query but earns fewer clicks than that position should. Produce three materially different alternatives.

Rules:
- Title: at most 50 characters. The site appends " | Hampshire Paddock Management" itself, so never include the brand.
- Meta description: 120–155 characters, ending on a complete sentence. No ellipses.
- Every claim must be supported by the page you are given. Re-wording the current pitch will not move CTR: change the angle (the question the searcher has, what they get, a concrete detail from the page).
- If several queries are listed, they share this one listing: write for the primary without making it read badly for the others.`;

export const MetaDraftSchema = z.object({
  alternatives: z
    .array(z.object({ title: z.string(), meta: z.string(), rationale: z.string() }))
    .min(1)
    .max(3),
});

// --- on-page tweak ----------------------------------------------------

export const ONPAGE_SYSTEM = `${BUSINESS}

${VOICE}

You suggest one surgical content addition for a page that ranks 6–20 for a query but is not winning. It must be insertable without restructuring the page. You are given the page's live headings, the questions it already answers, the internal links already on it, and its body.

Rules:
- Ground every factual claim (machinery, timings, methods, seasons) in the page body or facts panel, or in plainly common knowledge for UK paddock and land work. If you would need a specific number the page doesn't give, write around it.
- Never propose an H2 or FAQ the page already covers, even reworded. Fill the gap the existing headings leave for this query. Return an empty faqAdditions list rather than repeat a question.
- Internal links: only paths exactly as listed in the site map, and never one the page already links to. Prefer links that move a reader toward an enquiry (/contact).
- If the figures say most visitors leave without engaging, answer the query in the first two sentences; do not add length for its own sake.
- If several queries are listed, they are variants Google already serves this page for: one addition should serve them all.
- If another URL on this site also ranks for the query, say in the rationale which page should own it and whether one needs a link to the other. Two pages splitting a query is often the real problem, and more copy won't fix it.`;

export const OnPageDraftSchema = z.object({
  newH2: z.string(),
  newH2Body: z.string().describe('1–2 paragraphs, markdown'),
  internalLinksToAdd: z.array(z.object({ anchor: z.string(), path: z.string(), reason: z.string() })).max(4),
  faqAdditions: z.array(z.object({ question: z.string(), answer: z.string() })).max(3),
  rationale: z.string(),
});

// --- new article ------------------------------------------------------

export const ARTICLE_SYSTEM = `${BUSINESS}

${VOICE}

You draft a /notes article for a query the site barely ranks for. Tom will review and edit before publishing, so aim for a solid first draft, not polish.

Rules:
- 700–1,200 words of markdown. Start with the body (no H1: the title is separate). Use ## and ### only.
- Answer the searcher's question early, then the practical detail a landowner needs before hiring.
- Link to relevant site paths from the site map using markdown links, including at least one to /contact.
- End with a short, soft paragraph inviting the reader to get in touch with Hampshire Paddock Management. No hard sell.
- metaDescription: 120–155 characters, a complete sentence. slug: lower-case, hyphenated, keyword-led, at most 60 characters.
- Do not duplicate an existing article listed; if the topic is already covered, write the angle it misses.`;

export const ArticleDraftSchema = z.object({
  title: z.string(),
  metaDescription: z.string(),
  slug: z.string(),
  bodyMarkdown: z.string(),
});
