#!/usr/bin/env node
/**
 * scripts/apply-seo-review-2026-W49.mjs
 *
 * Applies the six on-site opportunities from the 2026-12-01 Cheatcode run
 * (run_1796108430811). The three link_target rows (#76–#78) are briefs for
 * the backlink agency and are left pending for Tom to hand over.
 *
 * Every draft was checked against the live page before use (see the
 * W46 lesson: drafts invent facts and links). Corrections:
 *  - #80 linked /notes/how-overseeding-transforms-patchy-lawns, which is an
 *    unpublished draft that 301s; linked its redirect target instead.
 *  - #87 linked /soil-aeration, which 404s (there is no aeration service);
 *    linked the aeration note /notes/overcome-poor-soil-aeration-for-thriving-land.
 *    Dropped the unsupported first-person "We'd rather tell you a field
 *    doesn't need harrowing…" line. The draft listed four links but put none
 *    in the copy; they are now in the closing paragraph.
 *  - #86/#89 listed links that the copy never used; they are now worked into it.
 *  - #88's rationale was weak title/meta, but the draft only added content;
 *    post 36's meta is rewritten as well ("Start Strong with Paddock
 *    Fertiliser Techniques" never said what the page answers).
 *  - #89: "scrub" added to the meta description, as the draft suggested.
 *  - #79 and #87 both land on post 29: the new title comes from #79, and its
 *    description also covers #87's "harrowing is harming" angle.
 *
 * #80 also renames post 7's H1 ("Effective Field Rotavating for Soil Health")
 * to match its "Rotavating Meaning" search title (Tom OK'd 2026-12-01).
 *
 * Insertions are anchored on heading text, not node index, and guarded by a
 * sentinel heading, so a re-run is a no-op. Dry-run by default.
 *
 *   Local mirror: NODE_ENV=production node_modules/.bin/tsx --env-file=.env.local scripts/apply-seo-review-2026-W49.mjs
 *   Prod:         NODE_ENV=production DATABASE_URL="$(grep -m1 '^DATABASE_URL_PROD=' .env.local | cut -d= -f2- | tr -d '"')" \
 *                   node_modules/.bin/tsx --env-file=.env.local \
 *                   scripts/apply-seo-review-2026-W49.mjs --execute
 *
 * Verify live (ISR, up to an hour after the run):
 *   /notes/recognise-signs-your-paddock-needs-harrowing  <title> "Harrowing Paddocks: How Often…" + "Signs Harrowing Is Harming"
 *   /notes/effective-field-rotavating-for-soil-health    "How to Rotavate a Lawn" + <h1> "Rotavating: What It Means…"
 *   /notes/spotting-and-fixing-paddock-drainage-issues   "Dealing With a Blocked Field Drain or Ditch"
 *   /notes/start-strong-with-paddock-fertiliser-techniques "When Fertiliser Won't Fix a Poor Paddock"
 *   /services/land-ditch-clearance                       "Scrub and Bramble Clearance on Boundaries and Ditch Banks"
 *   select status,count(*) from seo_opportunities group by 1 → only #76–#78 pending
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
    opp: [79, 87], collection: 'posts', slug: 'recognise-signs-your-paddock-needs-harrowing',
    meta: {
      metaTitle: 'Harrowing Paddocks: How Often and When Not to Harrow',
      metaDescription: 'How often to harrow a paddock, when to leave the ground alone, and the signs harrowing is harming it rather than helping. From a Hampshire contractor.',
    },
    inserts: [
      {
        sentinel: 'Signs Harrowing Is Harming Your Ground, Not Helping It',
        where: { before: 'Common Questions About Paddock Harrowing' },
        nodes: [
          h('h2', 'Signs Harrowing Is Harming Your Ground, Not Helping It'),
          p('Harrowing should leave a paddock looking better as the grass recovers. If the field looks worse after each pass, the problem is usually the conditions, the timing, or a job that harrowing can’t do. Watch for:'),
          ul([
            '**Ruts and smearing.** Wheel tracks that stay visible for days, or a slick surface where the tines have dragged mud around, mean the ground was too wet. Harrowing sodden ground smears the surface instead of opening it up.',
            '**More bare soil after each pass.** If the tines are tearing out living grass as well as dead material, the sward is too thin or too short to take it. Every new bare patch is room for thistles, docks and nettles.',
            '**Hard ground that stays hard.** Harrowing works the top layer. If you dig with a spade and find brick-like soil further down, or water still pools after the field has been harrowed, the compaction sits below where the harrow reaches. Repeating the harrowing won’t fix it.',
          ]),
          p('If you recognise any of these, stop harrowing that ground for now and work out what it needs. Wet, cut-up ground needs time to dry; see [managing wet, cut-up paddocks](/notes/managing-mud-in-horse-paddocks-during-winter-practical-affordable-solutions-that). Thin, bare ground usually needs [reseeding](/services/overseeding) more than surface work. Deep compaction needs [relieving properly](/notes/relieving-ground-compaction-in-horse-paddocks-how-we-restore-healthy-grazing-lan), through [soil aeration](/notes/overcome-poor-soil-aeration-for-thriving-land) or mole ploughing, before harrowing will do any good.'),
        ],
      },
      {
        sentinel: 'Is it normal for a paddock to look rough straight after harrowing?',
        where: { afterAnswerTo: 'Do I need to roll after harrowing?' },
        nodes: faq([[
          'Is it normal for a paddock to look rough straight after harrowing?',
          'Yes, to a point. Dead material gets pulled up and dung gets spread, so the field can look scruffy at first. It should green up evenly as the grass recovers. If bare soil keeps spreading, ruts stay put, or the same patches stay hard and wet, the harrowing isn’t suiting that ground. Stop and look at what’s underneath.',
        ]]),
      },
    ],
  },
  {
    opp: [80], collection: 'posts', slug: 'effective-field-rotavating-for-soil-health',
    // H1 said "Effective Field Rotavating for Soil Health" while the search
    // title promises "Rotavating Meaning". Slug is safe: slugField never
    // overwrites an existing slug, and autoDerive only fills blank meta.
    title: { from: 'Effective Field Rotavating for Soil Health', to: 'Rotavating: What It Means, How Deep to Go and When to Do It' },
    inserts: [
      {
        sentinel: 'Is it rotavating or rotovating?',
        where: { afterAnswerTo: 'Can you rotavate wet soil?' },
        nodes: faq([[
          'Is it rotavating or rotovating?',
          'Both spellings are used for the same job: breaking up topsoil with a powered machine that has rotating blades. ‘Rotavating’ comes from Rotavator, the original trade name. ‘Rotovating’ is a common variant, and you’ll see both on quotes and in guides.',
        ]]),
      },
      {
        sentinel: 'How to Rotavate a Lawn or Small Patch of Ground',
        where: { append: 'last' },
        nodes: [
          h('h2', 'How to Rotavate a Lawn or Small Patch of Ground'),
          p('To rotavate a lawn, deal with the existing grass and weeds first, then work the soil with a rotavator when it is moist but not wet, and rake the result into a fine, level tilth before sowing. Rotavating (often spelt rotovating) churns turf and topsoil together, so whatever is growing there gets mixed into the seedbed rather than removed. Skipping that first step is how most lawn and paddock renovations end up full of weeds. See [why rotavating can create a weed disaster](/notes/why-rotavating-a-paddock-can-create-a-weed-disaster-and-how-to-prevent-it).'),
          p('Rotavating is the right job when the old grass has failed and you are starting again. If the lawn is only thin or patchy, it is usually better to leave the ground intact and [overseed the patchy areas](/notes/how-overseeding-transforms-patchy-paddocks-and-football-fields) instead. For a full renovation from rough ground to a sown seedbed, our [East Meon paddock project](/notes/east-meon-paddock-creation-seeding) shows the spraying, rotavating and seeding sequence on a real job.'),
        ],
      },
    ],
  },
  {
    opp: [86], collection: 'posts', slug: 'spotting-and-fixing-paddock-drainage-issues',
    inserts: [
      {
        sentinel: 'Dealing With a Blocked Field Drain or Ditch',
        where: { before: 'Solutions For Improving Drainage' },
        nodes: [
          h('h2', 'Dealing With a Blocked Field Drain or Ditch'),
          p('If your paddock already has ditches, field drains or shallow channels and it still holds water, check whether they’re blocked before you change anything else. Soil, roots and debris build up over time, and once a drain is clogged the water has nowhere to go. It sits in the same patches after every spell of rain. Walk the line of any ditch or channel and follow it to where it’s meant to empty. Look for silt, roots or debris holding the water back along the way.'),
          p('A drain that’s simply clogged can often be cleared and brought back into use. If it was never installed properly, or it’s just out of date, clearing it won’t last. In that case the answer is usually new drainage, properly spaced and directed somewhere the water can run off safely; for heavy ground, see [fields that turn into swamps after rain](/notes/land-drainage-do-your-fields-just-turn-into-swamps-after-a-bit-of-rain). Where the ground itself is compacted, clearing the drains alone won’t fix it either, because the water can’t get down through the soil to reach them. That needs [relieving ground compaction](/notes/relieving-ground-compaction-in-horse-paddocks-how-we-restore-healthy-grazing-lan) first. If you’re not sure which problem you’ve got, that’s when an inspection pays for itself. We also offer [land and ditch clearance](/services/land-ditch-clearance) where an overgrown or blocked ditch is the cause.'),
        ],
      },
      {
        sentinel: 'Common Questions About Paddock Drainage',
        where: { append: 'last' },
        nodes: [
          h('h2', 'Common Questions About Paddock Drainage'),
          ...faq([
            ['How can I tell whether the problem is a blocked drain or compacted soil?',
              'Look at where the water sits. If you have ditches or field drains and the wet ground follows them, or the water backs up behind silt, roots or debris, a blockage is the likely culprit. If there’s no drainage system involved and the wet patches are where traffic is heaviest, such as gateways and tracks, compaction is the more likely cause. It can be both, and that’s often why surface fixes don’t hold.'],
            ['Can a blocked field drain be cleared, or does it need replacing?',
              'If it’s clogged with soil, roots or debris, clearing it is often enough to get it working again. If it was badly installed in the first place or is simply out of date, it will keep failing, and new drainage that’s properly spaced and has somewhere safe to run off is the better long-term fix.'],
          ]),
        ],
      },
    ],
  },
  {
    opp: [88], collection: 'posts', slug: 'start-strong-with-paddock-fertiliser-techniques',
    meta: {
      metaTitle: 'Paddock Fertiliser: Soil Testing, Timing and Application',
      metaDescription: 'When and how to fertilise a paddock: soil testing, lime first, organic vs inorganic, autumn and spring timing, and the problems fertiliser can’t fix.',
    },
    inserts: [
      {
        sentinel: 'When Fertiliser Won’t Fix a Poor Paddock',
        where: { before: 'How to Keep That Healthy Growth Going' },
        nodes: [
          h('h2', 'When Fertiliser Won’t Fix a Poor Paddock'),
          p('Fertiliser feeds grass. It doesn’t correct the ground the grass is growing in. If a paddock is thin, patchy or full of weeds, check whether nutrients are really the problem before spending money on product. The soil test is the first filter. If the pH is off, lime comes before anything else, and a [lime application](/notes/combating-acid-soil-with-lime-spreading) is what the report will usually point you to.'),
          p('The other common culprits are wet and tight ground. Waterlogged soil behaves differently from drier patches. After a soggy winter, sorting the [paddock’s drainage](/notes/spotting-and-fixing-paddock-drainage-issues) often has to happen before more nutrients go on. Compacted ground causes similar problems, and weeds such as [prostrate knotweed are a sign of it](/notes/prostrate-knotweed-in-horse-paddocks-a-warning-sign-of-soil-compaction). [Compaction needs dealing with in its own right](/notes/super-compacted-paddocks-are-stopping-your-grass-growing-heres-how-to-fix-it). If bald patches or weeds hang on after you’ve fertilised, treat that as a sign of a deeper soil problem or uneven application, not as a reason to put more fertiliser down.'),
        ],
      },
      {
        sentinel: 'Common Questions About Paddock Fertiliser',
        where: { append: 'last' },
        nodes: [
          h('h2', 'Common Questions About Paddock Fertiliser'),
          ...faq([
            ['Is lime the same as paddock fertiliser?',
              'No. Lime corrects soil pH. Fertiliser supplies nutrients such as nitrogen, phosphorus and potassium. If your soil test shows the pH is off, the report will usually tell you to lime before putting anything else down, otherwise the fertiliser won’t do the job you’re paying for.'],
            ['Will fertilising my paddock get rid of weeds?',
              'It helps the grass grow strong and consistent, which keeps weeds in check. It won’t clear weeds that are already established. If weeds are still creeping in after fertilising, look at the soil and the evenness of application first, and treat the weeds separately with [targeted weed control](/services/weed-control) if needed.'],
          ]),
        ],
      },
    ],
  },
  {
    opp: [89], collection: 'services', slug: 'land-ditch-clearance',
    meta: {
      metaDescription: 'Scrub, ditch, boundary and outfall clearance across Hampshire. Restore flow, dry out a flooding paddock and stop water backing up into the field each winter.',
    },
    inserts: [
      {
        sentinel: 'Scrub and Bramble Clearance on Boundaries and Ditch Banks',
        where: { append: 'last' },
        nodes: [
          h('h2', 'Scrub and Bramble Clearance on Boundaries and Ditch Banks'),
          p('Most ditch and boundary jobs in Hampshire start with scrub. Brambles and scrub creep off the hedge line and over the ditch until you can’t see the water, let alone dig it out. We clear that growth first, back to the boundary and off the banks, so the ditch can be re-profiled and the culverts and outfalls reached. It’s the same five-to-ten-year cycle as the silting. If the scrub is left, the ditch underneath stops working and the field next to it gets wetter; see [spotting paddock drainage issues](/notes/spotting-and-fixing-paddock-drainage-issues) and [fields that turn into swamps after rain](/notes/land-drainage-do-your-fields-just-turn-into-swamps-after-a-bit-of-rain).'),
          p('The best time is late autumn or early winter, once foliage has died back and before the ground gets too soft to work. What comes out is either spread locally or carted off, whichever you prefer, and we quote by the hour or by the metre. If the scrub is spread across open ground rather than sitting on a boundary or ditch line, that’s a [wood chipping & land clearance](/services/wood-chipping) job, where everything is chipped on site, as when [clearing an overgrown paddock in East Meon](/notes/clearing-overgrown-paddocks-east-meon).'),
          h('h2', 'Scrub and Ditch Clearance FAQs'),
          ...faq([
            ['Do you clear scrub on its own, or only as part of ditch work?',
              'Both. If it’s scrub and brambles along a boundary or over a ditch, we clear it here and usually dig out the ditch at the same visit. If it’s scrub, self-seeded trees or fallen timber across open ground, that’s our wood chipping & land clearance service, where the material is chipped on site.'],
            ['When is the best time of year for scrub and ditch clearance?',
              'Late autumn or early winter. The foliage has died back, so you can see what you’re clearing, and the ground is usually still firm enough to work before it goes soft.'],
            ['What happens to the scrub and spoil once it’s cleared?',
              'Your choice. It can be spread locally on site or carted off.'],
            ['How is scrub and ditch clearance priced?',
              'By the hour or by the metre, whichever is cleaner for the job. If it’s straightforward we’ll give you a figure on the phone. If it needs a visit, we come out at no cost.'],
          ]),
        ],
      },
    ],
  },
];

// ------------------------------------------------- opportunity closure
const RUN = 'run_1796108430811';
const CLOSE = [
  [79, 'completed', 'W49: post 29 meta → "Harrowing Paddocks: How Often and When Not to Harrow" (alt 1); description also carries #87’s harm angle.'],
  [80, 'completed', 'W49: post 7 +"How to Rotavate a Lawn" H2 + rotovating FAQ. Draft’s patchy-lawns link (unpublished, 301s) swapped for its target. H1 renamed to "Rotavating: What It Means, How Deep to Go and When to Do It" to match the search title (slug unchanged).'],
  [86, 'completed', 'W49: post 34 +"Dealing With a Blocked Field Drain or Ditch" (before Solutions) + 2 FAQs; links to ditch clearance, land drainage, compaction. "Paddock Wood" (Kent) deliberately not targeted, per the draft.'],
  [87, 'completed', 'W49: post 29 +"Signs Harrowing Is Harming Your Ground" + FAQ. Draft’s /soil-aeration link 404s → aeration note; unsupported first-person line dropped; links worked into the copy.'],
  [88, 'completed', 'W49: post 36 +"When Fertiliser Won’t Fix a Poor Paddock" + 2 FAQs, and meta rewritten (rationale was title/meta; draft had none).'],
  [89, 'completed', 'W49: /services/land-ditch-clearance +scrub section + 4 FAQs (all facts from the page body), "scrub" added to meta description.'],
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

async function main() {
  const { getPayload } = await import('payload');
  const { default: config } = await import('../src/payload/payload.config.ts');
  const payload = await getPayload({ config });
  console.log(EXECUTE ? '[execute] W49 Cheatcode opportunities' : '[dry-run] use --execute to write');

  // Every internal link we add must resolve to a published doc.
  const linkTargets = new Set();
  const walk = (n) => { if (n.type === 'link') linkTargets.add(n.fields.url); (n.children ?? []).forEach(walk); };
  PAGES.forEach((pg) => pg.inserts.forEach((i) => i.nodes.forEach(walk)));
  for (const url of linkTargets) {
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
