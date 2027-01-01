#!/usr/bin/env node
/**
 * scripts/apply-seo-review-2027-W01.mjs
 *
 * Applies the three on-site ideas kept from the 2027-01-01 Cheatcode run
 * (run_1798786824949). #102, #109 and the link briefs #111-#113 were
 * rejected on 2027-01-01.
 *
 * Changes made to the drafts after checking them against the live pages:
 *  - #106 said an autumn cut is the safer choice on wet ground, while the page
 *    recommends January or February. Now: Jan/Feb for most ground, earlier
 *    only where it lies wet all winter. The draft listed a wood-chipping link
 *    it never used; it is now in the copy. Its /pricing link is left out:
 *    hedge work is quoted per job.
 *  - #110 warned about cuttings lying in clumps, while the page says the flail
 *    topper chops them small. Now limited to heavy, overgrown cuts. Two
 *    headings on the page with no text under them are removed.
 *  - #103 linked "Ploughing" to /services/field-ploughing, which redirects to
 *    /services/rotavating. Link dropped; harrowing is linked instead.
 *
 * Insertions are anchored on heading text and guarded by a sentinel heading,
 * so a re-run is a no-op. Dry-run by default.
 *
 *   Prod: NODE_ENV=production DATABASE_URL="$(grep -m1 '^DATABASE_URL_PROD=' .env.local | cut -d= -f2- | tr -d '"')" \
 *           node_modules/.bin/tsx --env-file=.env.local \
 *           scripts/apply-seo-review-2027-W01.mjs --execute
 *
 * Verify live (ISR, up to an hour after the run):
 *   /services/hedge-cutting    "Hedge Cutting on Hampshire Chalk and Clay"
 *   /services/paddock-topping  "What Topping a Paddock Involves"; no "Paddock Mowing" heading
 *   /notes/effective-field-rotavating-for-soil-health  "Rotovate, Plough or Harrow"
 */

const EXECUTE = process.argv.includes('--execute');
// --mirror: local-mirror test runs only; tolerates link targets the stale mirror lacks.
const MIRROR = process.argv.includes('--mirror');

// ------------------------------------------------------------ node helpers
const text = (str, format = 0) => ({
  mode: 'normal', text: str, type: 'text', style: '', detail: 0, format, version: 1,
});
const link = (url, anchor) => ({
  type: 'link',
  fields: { url, newTab: false, linkType: 'custom' },
  format: '', indent: 0, version: 3, direction: 'ltr',
  children: [text(anchor)],
});
// Inline markup: [anchor](/url) and **bold**.
const inline = (s) => {
  const out = [];
  const re = /\[([^\]]+)\]\(([^)]+)\)|\*\*([^*]+)\*\*/g;
  let last = 0; let m;
  while ((m = re.exec(s))) {
    if (m.index > last) out.push(text(s.slice(last, m.index)));
    out.push(m[1] ? link(m[2], m[1]) : text(m[3], 1));
    last = re.lastIndex;
  }
  if (last < s.length) out.push(text(s.slice(last)));
  return out;
};
const p = (s) => ({ type: 'paragraph', format: '', indent: 0, version: 1, direction: 'ltr', children: inline(s) });
const h = (tag, s) => ({ tag, type: 'heading', format: '', indent: 0, version: 1, direction: 'ltr', children: [text(s)] });
const ul = (items) => ({
  tag: 'ul', type: 'list', start: 1, format: '', indent: 0, version: 1, listType: 'bullet', direction: 'ltr',
  children: items.map((s, i) => ({ type: 'listitem', value: i + 1, format: '', indent: 0, version: 1, direction: 'ltr', children: inline(s) })),
});
const faq = (pairs) => pairs.flatMap(([q, a]) => [h('h3', q), p(a)]);

const nodeText = (n) => (n.children ?? []).map((c) => c.text ?? nodeText(c)).join('');

// ------------------------------------------------------------------- edits
// Each insert: where = { before: headingText } | { afterAnswerTo: h3Text } | { append: 'last' }
const PAGES = [
  {
    opp: [106], collection: 'services', slug: 'hedge-cutting',
    inserts: [
      {
        sentinel: 'Hedge Cutting on Hampshire Chalk and Clay',
        where: { before: 'What it costs' },
        nodes: [
          h('h2', 'Hedge Cutting on Hampshire Chalk and Clay'),
          p('I cut paddock, field and roadside hedges across Hampshire and the surrounding counties, and the ground beside the hedge often decides when to book. Chalk downland drains freely, so there is usually more choice of dates through the season. Heavy clay and low-lying ground can turn soft after a wet spell. January or February still suits most hedges, but if your ground lies wet all winter, book earlier in the season while it will still carry a tractor. Mine is a compact on grass tyres with a light footprint, but on waterlogged ground it is still better to wait than to rut the grazing.'),
          p('When you get in touch, tell me roughly where you are, what the ground is like in winter and which side of the hedge I can drive along. A photo of the gateway helps too, as does a note of any ditch, soft spot or overhead cable near the hedge. If the boundary needs clearing rather than a trim, that is a [wood chipping and land clearance](/services/wood-chipping) job. Hedges are one part of [year-round paddock maintenance](/paddock-maintenance), and it helps to plan the jobs together.'),
        ],
      },
      {
        sentinel: 'Hedge Cutting FAQs',
        where: { append: 'last' },
        nodes: [
          h('h2', 'Hedge Cutting FAQs'),
          ...faq([
            ['Do I need to move my horses while the hedge is being cut?',
              'Yes. Move them to another field or bring them in before work starts, because a flail is noisy and can throw debris. Before you turn them back out, walk the hedge line and pick up any stray thorny pieces, especially after hawthorn or blackthorn has been cut.'],
            ['Can you cut my neighbour’s side of the hedge as well?',
              'Yes, if your neighbour agrees and there is access for the tractor on their side. Please speak to them before the job is booked, and check who owns the hedge if you are not sure. If access is only possible from your side, say so when you ask for a quote.'],
          ]),
        ],
      },
    ],
  },
  {
    opp: [110], collection: 'services', slug: 'paddock-topping',
    removeEmptyHeadings: ['Paddock Mowing', 'Paddock Topping & Mowing Services'],
    inserts: [
      {
        sentinel: 'What Topping a Paddock Involves',
        where: { before: 'When to Top Your Paddock (and When Not To)' },
        nodes: [
          h('h2', 'What Topping a Paddock Involves'),
          p('Topping a paddock means cutting off the tall, stemmy grass, seed heads and weed tops while leaving the leafy growth underneath to carry on. It isn’t the same as mowing a lawn or cutting for hay: the cut is set high enough to even up the rough patches horses leave, without scalping the sward. Ordinary toppings are chopped small and can be left to break down. On a badly overgrown paddock the cut can be heavy enough to lie in clumps and smother the grass beneath, so it’s worth asking about [flail collecting](/services/flail-collecting).'),
          p('Before we start, move the horses out, open up the gateway and walk the ground for loose wire, stones, branches and old fence posts hidden in the long grass. Point out any drain covers, soft spots or low branches too. Check for ragwort as well: it stays poisonous once cut and horses are more likely to eat it wilted, so it needs dealing with before a routine top. Our note on [why we flail large ragwort before spraying](/notes/why-we-flail-large-ragwort-before-spraying-hampshire-paddock-management) covers the heavier infestations. If you’re working out a budget, see [our pricing](/pricing), or [send us the paddock size, location and a couple of photos](/contact) for a quote.'),
        ],
      },
      {
        sentinel: 'Do horses need to come off the paddock while it’s being topped?',
        where: { afterAnswerTo: 'Will topping get rid of docks, thistles and buttercups?' },
        nodes: faq([
          ['Do horses need to come off the paddock while it’s being topped?',
            'Yes. Move them to another paddock or stable them before the tractor arrives, as machinery can throw debris and spook horses. Before they go back out, check that there are no heavy clumps of cut grass and no cut ragwort or other poisonous plants lying in the field.'],
          ['Can you top a small paddock?',
            'Yes, from a quarter of an acre upwards. We run compact tractors on grass tyres, including a 37 hp John Deere 2038R for tight spaces. Let us know about narrow gateways or awkward access when you ask for a quote.'],
        ]),
      },
    ],
  },
  {
    opp: [103], collection: 'posts', slug: 'effective-field-rotavating-for-soil-health',
    inserts: [
      {
        sentinel: 'Rotovate, Plough or Harrow: Which Does Your Ground Need?',
        where: { before: 'Soil Types That Benefit Most From Field Rotavating' },
        nodes: [
          h('h2', 'Rotovate, Plough or Harrow: Which Does Your Ground Need?'),
          p('To rotovate is to break up the top layer of soil with powered, spinning blades, leaving it loose and crumbly enough to seed into. Rotovation suits ground you want to start again, such as a worn-out paddock due a full reseed, rather than grass you want to keep. Ploughing turns the soil over and buries the surface growth, but leaves it rough, so it needs working down before you can sow. [Harrowing](/services/harrowing) is much lighter: it drags through the surface to pull out dead grass and spread droppings, and leaves the existing sward in place.'),
          p('If the grass is thin but mostly sound, [overseeding](/services/overseeding) is usually a better first step than rotovating, because you keep the cover you already have. If the field is full of stone, look at [stone burying](/services/stone-burying), which puts the stone beneath the finished seedbed instead of mixing it through the top. Not sure which one fits? [Tell me about your ground](/contact), including what’s growing there now, how wet it lies and what you want to use it for.'),
        ],
      },
    ],
  },
];

// ------------------------------------------------- opportunity closure
const RUN = 'run_1798786824949';
const CLOSE = [
  [106, 'completed', 'W01: /services/hedge-cutting +"Hedge Cutting on Hampshire Chalk and Clay" and 2 FAQs. Draft’s autumn advice reconciled with the page’s Jan/Feb advice.'],
  [110, 'completed', 'W01: /services/paddock-topping +"What Topping a Paddock Involves" and 2 FAQs; two empty headings removed.'],
  [103, 'completed', 'W01: rotavating note +"Rotovate, Plough or Harrow". Draft’s ploughing link dropped (redirects to rotavating).'],
];

// ------------------------------------------------------------------- main
// GOTCHA (post 70, 2026-09-01): payload.update() merges onto the LATEST
// version; a newer draft silently unpublishes the page. Always draft:false
// and re-assert _status for docs that were published when read.
const publishGuard = (doc) => (doc?._status === 'published' ? { _status: 'published' } : {});
const bodyHas = (blocks, needle) => JSON.stringify(blocks ?? []).includes(JSON.stringify(needle).slice(1, -1));

// Find a heading by exact text across richText blocks → [blockIdx, nodeIdx].
function findHeading(content, str) {
  const hits = [];
  content.forEach((b, bi) => {
    if (b.blockType !== 'richText') return;
    b.content.root.children.forEach((n, ni) => {
      if (n.type === 'heading' && nodeText(n).trim() === str) hits.push([bi, ni]);
    });
  });
  if (hits.length !== 1) throw new Error(`heading "${str}" found ${hits.length}× (need exactly 1)`);
  return hits[0];
}

function applyInsert(content, { where, nodes }) {
  let bi; let at;
  if (where.before) [bi, at] = findHeading(content, where.before);
  else if (where.afterAnswerTo) {
    let hi; [bi, hi] = findHeading(content, where.afterAnswerTo);
    const kids = content[bi].content.root.children;
    if (kids[hi + 1]?.type !== 'paragraph') throw new Error(`no answer paragraph after "${where.afterAnswerTo}"`);
    at = hi + 2;
  } else {
    bi = content.map((b) => b.blockType).lastIndexOf('richText');
    if (bi === -1) throw new Error('no richText block');
    at = content[bi].content.root.children.length;
  }
  const b = content[bi];
  const kids = [...b.content.root.children];
  kids.splice(at, 0, ...nodes);
  content[bi] = { ...b, content: { ...b.content, root: { ...b.content.root, children: kids } } };
  return `block ${bi} @${at}`;
}

// Pages built in code, not in the CMS.
const STATIC_PAGES = new Set(['/contact', '/pricing', '/paddock-maintenance']);

/** Drop a heading only if nothing but another heading (or the end) follows it. */
function removeEmptyHeading(content, str) {
  const [bi, hi] = findHeading(content, str);
  const b = content[bi];
  const kids = [...b.content.root.children];
  if (kids[hi + 1] && kids[hi + 1].type !== 'heading') throw new Error(`heading "${str}" has text under it now: check by hand`);
  kids.splice(hi, 1);
  content[bi] = { ...b, content: { ...b.content, root: { ...b.content.root, children: kids } } };
}
const hasHeading = (content, str) =>
  content.some((b) => b.blockType === 'richText' && b.content.root.children.some((n) => n.type === 'heading' && nodeText(n).trim() === str));

async function main() {
  const { getPayload } = await import('payload');
  const { default: config } = await import('../src/payload/payload.config.ts');
  const payload = await getPayload({ config });
  console.log(EXECUTE ? '[execute] 2027-W01 Cheatcode opportunities' : '[dry-run] use --execute to write');

  // Every internal link we add must resolve to a published doc.
  const linkTargets = new Set();
  const walk = (n) => { if (n.type === 'link') linkTargets.add(n.fields.url); (n.children ?? []).forEach(walk); };
  PAGES.forEach((pg) => pg.inserts.forEach((i) => i.nodes.forEach(walk)));
  for (const url of linkTargets) {
    if (STATIC_PAGES.has(url)) continue;
    const m = url.match(/^\/(notes|services)\/([^/#?]+)$/);
    if (!m) throw new Error(`unexpected link shape ${url}`);
    const col = m[1] === 'notes' ? 'posts' : 'services';
    const { docs } = await payload.find({ collection: col, where: { slug: { equals: m[2] } }, limit: 1, depth: 0, draft: false });
    if (docs[0]?._status !== 'published') {
      // Fatal when writing; on a dry-run it's usually just a stale mirror.
      if (EXECUTE && !MIRROR) throw new Error(`link target not published: ${url}`);
      console.log(`  ⚠ link target not published here (stale mirror?): ${url}`);
    }
  }
  console.log(`  ${linkTargets.size} link targets checked`);

  let changes = 0;
  for (const pg of PAGES) {
    console.log(`\n#${pg.opp.join('/#')} ${pg.collection}/${pg.slug}:`);
    const { docs } = await payload.find({ collection: pg.collection, where: { slug: { equals: pg.slug } }, limit: 1, depth: 0, draft: false });
    const doc = docs[0];
    if (!doc) { console.log('  [missing] — skipping'); continue; }
    if (doc._status !== 'published') { console.error(`  ✗ ${doc._status} — skipping`); continue; }

    const data = {};
    const content = [...(doc.content ?? [])];
    let contentDirty = false;
    // Bottom one first, so each is still followed by a heading when checked.
    for (const str of [...(pg.removeEmptyHeadings ?? [])].reverse()) {
      if (!hasHeading(content, str)) { console.log(`  [unchanged] no "${str}" heading`); continue; }
      removeEmptyHeading(content, str);
      contentDirty = true;
      console.log(`  [remove] empty heading "${str}"`);
    }
    for (const ins of pg.inserts) {
      if (bodyHas(content, ins.sentinel)) { console.log(`  [unchanged] has "${ins.sentinel}"`); continue; }
      const where = applyInsert(content, ins);
      contentDirty = true;
      console.log(`  [insert] "${ins.sentinel}" at ${where} (+${ins.nodes.length} nodes)`);
    }
    if (contentDirty) data.content = content;

    if (pg.title && doc.title !== pg.title.to) {
      if (doc.title !== pg.title.from) throw new Error(`${pg.slug} title is "${doc.title}", expected "${pg.title.from}" — edited since; check by hand`);
      console.log(`  [title/H1] "${doc.title}"\n      → "${pg.title.to}"`);
      data.title = pg.title.to;
    } else if (pg.title) console.log('  [unchanged] title');

    if (pg.meta) {
      const seo = { ...(doc.seo ?? {}) };
      let dirty = false;
      for (const [k, v] of Object.entries(pg.meta)) {
        const max = k === 'metaTitle' ? 60 : 160;
        if (v.length > max) throw new Error(`${k} too long (${v.length}): ${v}`);
        if (seo[k] !== v) { console.log(`  [${k}] "${seo[k] ?? ''}"\n      → "${v}" (${v.length})`); seo[k] = v; dirty = true; }
      }
      if (dirty) data.seo = seo; else console.log('  [unchanged] meta');
    }

    if (!Object.keys(data).length) continue;
    changes += 1;
    if (!EXECUTE) continue;
    await payload.update({ collection: pg.collection, id: doc.id, draft: false, data: { ...data, ...publishGuard(doc) } });
    const c = await payload.findByID({ collection: pg.collection, id: doc.id, depth: 0, draft: false });
    const ok = c._status === doc._status
      && pg.inserts.every((i) => bodyHas(c.content, i.sentinel))
      && (pg.removeEmptyHeadings ?? []).every((s) => !hasHeading(c.content, s))
      && Object.entries(pg.meta ?? {}).every(([k, v]) => c.seo?.[k] === v)
      && (!pg.title || c.title === pg.title.to)
      && (!pg.title || c.slug === pg.slug);
    console.log(ok ? '      ✓ written and re-read' : '      ✗ RE-READ FAILED — inspect this doc');
  }

  console.log(`\nOpportunities from ${RUN}:`);
  for (const [id, status, notes] of CLOSE) {
    const opp = await payload.findByID({ collection: 'seo-opportunities', id, depth: 0 }).catch(() => null);
    if (!opp) { console.log(`  [missing] #${id} — skipping (stale mirror?)`); continue; }
    if (opp.agentRunId !== RUN) throw new Error(`#${id} belongs to ${opp.agentRunId}, not ${RUN}`);
    if (opp.status === status) { console.log(`  [unchanged] #${id} already ${status}`); continue; }
    changes += 1;
    console.log(`  [${status}] #${id} "${opp.query}" (was ${opp.status})`);
    if (EXECUTE) {
      await payload.update({ collection: 'seo-opportunities', id, data: { status, notes, decidedAt: new Date().toISOString() } });
      const c = await payload.findByID({ collection: 'seo-opportunities', id, depth: 0 });
      console.log(c.status === status ? '      ✓ written and re-read' : '      ✗ RE-READ FAILED');
    }
  }

  console.log(`\n${changes} change(s) ${EXECUTE ? 'applied' : 'pending'}.`);
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
