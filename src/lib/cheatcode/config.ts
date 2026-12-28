/**
 * Everything about Cheatcode that belongs to THIS site: who we are, what may
 * be claimed, which searches and pages matter. The rest of src/lib/cheatcode
 * is general; to build it on another site, this is the file to rewrite.
 * (The agency's DA band and link numbers are in Admin → Cheatcode settings.)
 */

// --- the site -----------------------------------------------------------

export const DOMAIN = 'hampshirepaddockmanagement.com';
/** Fixed, not from the environment: this goes in the link agency's brief, where a preview address would waste real links. */
export const ORIGIN = `https://${DOMAIN}`;
/** Ours too: a link from here is not one to win, and it is not a competitor. */
export const SISTER_DOMAINS = ['emmerdaleagriculture.com'];
export const BRAND_NAME = 'Hampshire Paddock Management';
/** What the site adds to every <title>; drafts must leave it out. */
export const TITLE_SUFFIX = /\s*[|–-]\s*Hampshire Paddock Management\s*$/i;
export const PAGE_USER_AGENT = 'HPM-Cheatcode/1.0 (+internal)';
/** Mixed into the key that signs the Google sign-in state. Any unique text. */
export const OAUTH_STATE_LABEL = 'hpm/gsc-oauth-state/v1';

/** People looking for us, or for the owner's other businesses, by name. */
export const BRAND = /\b(emmerdale|hampshire paddock management|hpm|lumenira|clickasnap|videscape|oswald)\b/i;

// --- what the drafts may say (Tom to check) -----------------------------

export const BUSINESS = `Hampshire Paddock Management (hampshirepaddockmanagement.com) is a paddock and land management contractor working in Hampshire and the surrounding counties. Horse owners, smallholders and landowners hire it for paddock topping, harrowing, rolling, spraying and weed control, fertiliser, overseeding, mole ploughing, hedge cutting, flailing, manure sweeping and similar machine work. Tom Oswald, the owner, runs the machinery himself. Page families: /services/<job> (what the job involves, timing, machinery), /notes/<slug> articles, /paddock-maintenance (the overview page), /pricing and /contact.

Claims you must get right:
- Services: only those in the site map you are given. There is no fencing service.
- Machinery: a service page's facts panel is the complete list of machines for that job. Never name a machine, depth, width or timing the page doesn't give.
- Spraying is done by a PA1/PA2 qualified operator. Make no other claim about qualifications, insurance or guarantees unless the page you are given states it.
- Never invent prices, price bands, statistics, customer quotes, case studies or regulations. Prices may be cited only when the page you are given states them.
- Geography is Hampshire and the surrounding counties. Never write as if the business is national.`;

export const VOICE = `Voice: plain British English, practical, written by someone who does the work. No hype, no superlatives, no "in today's world" openings.`;

/** Where a reader should end up: the enquiry form. */
export const LEAD_PATH = '/contact';

// --- which searches count -------------------------------------------------

/**
 * Impression floors for the monthly review. 30 suits this site's traffic; the
 * sister site, with fewer searches per page, uses 10 and 20.
 */
export const MIN_IMPRESSIONS = 30;
export const MIN_IMPRESSIONS_META = 30;

/**
 * Towns that only turn up in rank-checker searches, lower case. Start empty;
 * add one when Search Console shows it on oddly worded searches, never clicked.
 */
export const CHECKER_PLACES: string[] = [];

/** Place names kept out of link phrases (one is added back in the descriptive anchor). */
export const PLACES = [
  'hampshire', 'berkshire', 'wiltshire', 'dorset', 'surrey', 'sussex', 'basingstoke', 'winchester', 'andover', 'alton', 'alresford',
  'petersfield', 'romsey', 'southampton', 'portsmouth', 'fareham', 'newbury', 'reading', 'salisbury', 'farnham', 'fleet', 'hook',
  'kent', 'paddock wood', 'east meon', 'meon', 'new forest', 'uk',
];
export const HOME_AREA = 'Hampshire';

// --- pages -----------------------------------------------------------------

/**
 * Hard-coded pages worth linking to. Services and notes are read from the CMS.
 * `topic` marks one that covers a subject itself, so an article idea on it
 * becomes an addition to the page.
 */
export const HUBS: { path: string; title: string; topic?: boolean }[] = [
  { path: '/contact', title: 'Get in touch for a quote' },
  { path: '/services', title: 'All services' },
  { path: '/paddock-maintenance', title: 'Paddock maintenance: the year-round overview', topic: true },
  { path: '/pricing', title: 'Pricing' },
  { path: '/notes', title: 'Notes: articles and guides' },
  { path: '/carbide-mole-plough', title: 'Carbide mole plough', topic: true },
];

/** Never worth a link from another site. */
export const PRIVATE_PATHS =
  /^\/(contact|privacy|privacy-policy|terms|cookies|cookie-policy|thank-you|thanks|admin|admin-stats|api|preview)(\/|$)/i;

/** Kinds of page that share a lead rate until a page has visits of its own. */
export type PageType = 'home' | 'services' | 'notes' | 'other';
export const PAGE_TYPE_LABEL: Record<PageType, string> = {
  home: 'the home page',
  services: 'service pages',
  notes: 'articles',
  other: 'other pages',
};
export function pageType(path: string): PageType {
  if (path === '/') return 'home';
  if (path === '/notes' || path.startsWith('/notes/')) return 'notes';
  if (path === '/services' || path.startsWith('/services/') || path === '/paddock-maintenance') return 'services';
  return 'other';
}

export function whoLinks(path: string): string {
  const type = pageType(path);
  if (type === 'home')
    return 'Anyone writing about the business as a whole: rural and equestrian directories, suppliers, partners, local press.';
  if (type === 'notes')
    return 'Writers who need the answer: equestrian and smallholding bloggers, horse and farming press, forum threads asking the same question.';
  if (type === 'services')
    return 'Local and trade sites: livery yards, riding and pony clubs, smallholder groups, machinery dealers, Hampshire business and village sites.';
  return 'General rural and equestrian directories and resource pages.';
}

// --- backlinks -------------------------------------------------------------

/**
 * The searches the home page is meant to win, main one first (three at most).
 * Set by hand: they are the two main business terms it already shows for,
 * plus the broader "paddock services".
 */
export const HOME_GOAL_SEARCHES = ['paddock maintenance', 'paddock management', 'paddock services'] as const;
/** Share of all links that should go to the home page. */
export const HOME_LINK_SHARE = 1 / 2;
/** The GA4 event the contact form fires when an enquiry is sent. */
export const LEAD_EVENT = 'generate_lead';

// --- competitor data (DataForSEO) -------------------------------------------

export const LOCATION_CODE = 2826; // United Kingdom
export const LANGUAGE_CODE = 'en';

/** Words that make a search ours to want. */
export const TRADE =
  /\b(paddocks?|pastures?|fields?|grass(land)?|topping|harrow(ing)?|hedges?|hedge ?cutting|flail(ing)?|mow(ing|er)?|rotavat(e|ing)|rotovat(e|ing)|mole plough(ing)?|plough(ing)?|drainage|ditch(es|ing)?|overseed(ing)?|reseed(ing)?|fertili[sz]ers?|muck|manure|dung|spraying|ragwort|weeds?|roll(ing)?|stone bury(ing)?|wood ?chipping|land clearance|scrub|agricultural contractors?|acres?)\b/i;
/** The trade's words, but not its customers: jobs, machines for sale, livery, sport, and work we don't do. */
export const NOT_OURS =
  /\b(jobs?|vacanc(y|ies)|salary|for sale|second ?hand|used|parts|toys?|games?|football|cricket|golf|livery|livestock|puppies|ponies|hay|haylage|straw|silage|fencing|lawn ?mowers?|artificial|festival|camping|parking)\b/i;
