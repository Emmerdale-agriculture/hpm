/**
 * Which search phrases can be used as link text. The word lists are this
 * site's subject and area.
 */

/**
 * Words that make a search phrase read as a sentence or question rather than
 * link text ("harrowing is harming this ground", "what is harrowing"). A
 * link with that anchor looks unnatural on the linking page.
 */
const SENTENCE_WORDS = new Set([
  'is', 'are', 'was', 'were', 'be', 'this', 'that', 'these', 'those', 'my', 'your', 'our', 'i', 'we', 'you', 'it', 'me',
  'do', 'does', 'did', 'can', 'should', 'will', 'would', 'why', 'how', 'what', 'when', 'where', 'who', 'which',
]);
/** Filler that carries no topic, so it never needs corroborating. */
const FILLER_WORDS = new Set(['a', 'an', 'the', 'to', 'for', 'of', 'in', 'on', 'and', 'or', 'with', 'near', 'uk']);
/**
 * Words allowed in an anchor without corroboration: the service area and
 * generic commercial modifiers ("… contractors", "… services").
 */
const FREE_WORDS = new Set([
  'hampshire', 'wiltshire', 'berkshire', 'sussex', 'dorset', 'surrey',
  // The business's own subject: never a stray word on this site.
  'paddock', 'paddocks', 'field', 'fields', 'grass', 'grassland', 'pasture', 'pastures', 'land', 'grazing',
  'horse', 'horses', 'equestrian', 'equine', 'management', 'maintenance', 'care',
  // Service vocabulary (stems match plurals/-ing forms). NOT 'wood': the wood
  // chipping page gets it from its slug, and elsewhere it's usually a place
  // (Paddock Wood, Kent).
  'mole', 'plough', 'ploughing', 'pipe', 'laying', 'drain', 'drainage', 'ditch', 'harrow', 'harrowing', 'topping',
  'flail', 'flailing', 'mow', 'mowing', 'rotavate', 'rotavating', 'rotovating', 'seed', 'seeding', 'overseeding',
  'weed', 'weeds', 'spray', 'spraying', 'fertiliser', 'lime', 'rolling', 'stone', 'burying', 'hedge', 'cutting',
  'chipping', 'clearance', 'manure', 'sweeping',
  'service', 'services', 'contractor', 'contractors', 'company', 'companies', 'hire', 'cost', 'costs', 'price', 'prices',
]);
const MAX_ANCHOR_WORDS = 5;


/**
 * Light stem: drop a plural/-ing/-age/-ed ending and a final -e, keeping
 * short words whole. "drainage"→"drain", "mosses"→"moss", "weeds"→"weed",
 * "rotavating"→"rotavat". Enough to match a word to its slug/query
 * siblings; not a linguistic stemmer.
 */
const stem = (w: string) => {
  let x = w;
  if (/(sses|ches|shes|xes)$/.test(x)) x = x.slice(0, -2); // mosses→moss, ditches→ditch
  else if (/[^sui]s$/.test(x) && x.length > 3) x = x.slice(0, -1); // weeds→weed; not moss/grass/plus
  else if (/(ing|age)$/.test(x) && x.length >= 7) x = x.slice(0, -3); // drainage→drain; not spring/manage
  else if (/ed$/.test(x) && x.length >= 6) x = x.slice(0, -2);
  // Final -e, so rotavate/rotavat(ing) and horse/hors(es) meet. No
  // truncation: a 5-letter cut matched hedgehog to hedge(-cutting).
  if (x.length > 4 && x.endsWith('e')) x = x.slice(0, -1);
  return x;
};

/**
 * Exact vocabulary match, allowing only regular inflections of a listed word
 * (paddocks, mowing, ditches). Deliberately NOT a 5-letter stem match: that
 * let unrelated words through, including towns (Chippenham ~ chipping,
 * Hampstead ~ hampshire).
 */
const isFree = (w: string) => {
  if (FREE_WORDS.has(w)) return true;
  const bases = [w.replace(/es$/, ''), w.replace(/s$/, ''), w.replace(/ing$/, ''), w.replace(/ing$/, 'e')];
  return bases.some((b) => b !== w && FREE_WORDS.has(b));
};
const words = (t: string) => t.toLowerCase().match(/[a-z0-9]+/g) ?? [];
/** Order-, plural- and filler-insensitive identity: variants of one phrase share it. */
const bagOf = (t: string) =>
  words(t)
    .filter((w) => !FILLER_WORDS.has(w))
    .map(stem)
    .sort()
    .join(' ');

/**
 * Can this search phrase be link text? Rejects sentence-like phrases, long
 * ones, and any with a topic word nothing else about the page backs up — the
 * page's slug or another of its queries. That last rule is what catches
 * "blocked drain paddock wood": "wood" is Paddock Wood, a town in Kent, and
 * appears nowhere else on a drainage page. Rejected phrases still count
 * for targeting; they just aren't used as anchors.
 */
export function usableAnchor(query: string, c: { path: string; queries: { query: string }[] }): boolean {
  const ws = words(query);
  if (ws.length === 0 || ws.length > MAX_ANCHOR_WORDS) return false;
  if (ws.some((w) => SENTENCE_WORDS.has(w))) return false;
  const support = new Set<string>(words(c.path.replace(/[-/]/g, ' ')).map(stem));
  const self = new Set(bagOf(query).split(' ').filter(Boolean));
  for (const q of c.queries) {
    // A variant of the phrase itself can't vouch for it: same words reordered
    // or pluralised, or one word added/dropped ("blocked drains paddock wood",
    // "… paddock wood kent"). Skip any query sharing at least half the
    // smaller phrase's words.
    const other = bagOf(q.query).split(' ').filter(Boolean);
    const shared = other.filter((x) => self.has(x)).length;
    if (shared > 0 && shared * 2 >= Math.min(self.size, other.length)) continue;
    for (const w of words(q.query)) support.add(stem(w));
  }
  return ws.every((w) => FILLER_WORDS.has(w) || isFree(w) || support.has(stem(w)));
}
