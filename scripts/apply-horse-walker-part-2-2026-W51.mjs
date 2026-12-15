#!/usr/bin/env node
/**
 * scripts/apply-horse-walker-part-2-2026-W51.mjs
 *
 * Publishes Part 2 of the horse walker repair series to /notes: the rebuild
 * that follows Part 1's diagnosis (/notes/horse-walker-repair-hydraulic-failure-diagnosis).
 *
 *   1. Uploads seven photos from SOURCE_DIR with EXIF rotation baked in.
 *      Idempotent: an existing media doc with the same filename is reused.
 *   2. Creates (or rewrites in place) the post: category case-study,
 *      tags [equipment], primaryTag equipment, finished cabinet as hero.
 *   3. Turns Part 1's closing "Part 2 to Follow / Next: rebuilding…" section
 *      into a live link to this post. Guarded so re-runs don't repeat it, and
 *      written with draft:false + explicit _status (post-70 unpublish trap).
 *
 * Tom's notes are the only source of facts: tank/reservoir and pump rebuilt;
 * drive couplings, control valve and hoses replaced so no contaminated oil or
 * debris was left in the circuit; hydraulic drive motor on the walker replaced.
 * The electric motor in the cabinet is the original one (Part 1 found it
 * sound), so the copy says "the hydraulic motor", never "the electric motor".
 *
 * Idempotent. Dry-run by default; pass --execute to write.
 *
 *   Prod (dry-run first, then add --execute):
 *     DATABASE_URL="$(grep -m1 '^DATABASE_URL_PROD=' .env.local | cut -d= -f2- | tr -d '"')" \
 *       node_modules/.bin/tsx --env-file=.env.local --env-file=.env.vercel \
 *       scripts/apply-horse-walker-part-2-2026-W51.mjs --execute
 *
 * .env.vercel is needed for the S3 (media storage) keys.
 *
 * Photos default to ~/photos/horse-walker-part2; override with
 * HORSE_WALKER_PHOTOS=/some/dir.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { getPayload } from 'payload';
import config from '../src/payload/payload.config.ts';

const EXECUTE = process.argv.includes('--execute');
const SOURCE_DIR = process.env.HORSE_WALKER_PHOTOS ?? path.join(os.homedir(), 'photos/horse-walker-part2');

const SLUG = 'horse-walker-repair-hydraulic-system-rebuild';
const PART1_SLUG = 'horse-walker-repair-hydraulic-failure-diagnosis';

const PHOTOS = [
  {
    src: 'Control cabinet and reservoir.jpeg',
    name: 'horse-walker-rebuilt-hydraulic-power-pack-cabinet.jpg',
    alt: 'Horse walker control cabinet after the rebuild, with a new black hydraulic control valve and hoses on the top shelf and the refurbished pale grey oil tank below',
    caption: 'The cabinet after the rebuild: new control valve and hoses on top, rebuilt tank and pump underneath.',
  },
  {
    src: 'contorl valve.jpeg',
    name: 'horse-walker-new-hydraulic-control-valve-hoses.jpg',
    alt: 'New black hydraulic control valve with operating lever and adjuster knob, connected with new hydraulic hoses and fittings',
    caption: 'The new control valve, plumbed in with new hoses and fittings.',
  },
  {
    src: 'Hydraulic tank and pump.jpeg',
    name: 'horse-walker-rebuilt-hydraulic-tank-and-pump.jpg',
    alt: 'Rebuilt and repainted horse walker hydraulic oil tank with the electric motor mounted on top, a filler cap and an oil level gauge on the front',
    caption: 'The rebuilt tank and pump, with the original electric motor back on top.',
  },
  {
    src: 'new motor.jpeg',
    name: 'horse-walker-new-hydraulic-drive-motor.jpg',
    alt: 'New black hydraulic drive motor fitted beneath the gearbox at the centre of the horse walker, with two hydraulic hoses connected',
    caption: 'The new hydraulic motor that drives the walker round, fitted under the gearbox.',
  },
];

PHOTOS.push(
  {
    src: 'rebuilt tank.jpeg',
    name: 'horse-walker-rebuilt-hydraulic-tank-workshop.jpg',
    alt: 'Rebuilt and repainted pale grey hydraulic oil tank on a workshop bench, with a new oil level sight gauge on the front and the filler cap and motor mounting flange on the lid',
    caption: 'The tank back from the workshop: rebuilt, refinished and fitted with a new level gauge.',
  },
  {
    src: 'rebuilt pump assembly.jpeg',
    name: 'horse-walker-rebuilt-hydraulic-pump-assembly-tank-lid.jpg',
    alt: 'Underside of the horse walker hydraulic tank lid on a workbench, with the new gear pump mounted below the bell housing, a new filter element, mesh strainer and new hydraulic hose',
    caption: 'The underside of the tank lid: new pump, filter, strainer and hose, all of which sit down in the oil.',
  },
  {
    src: 'pump mount and coupler.jpeg',
    name: 'horse-walker-pump-bell-housing-new-drive-coupling.jpg',
    alt: 'Looking down into the pump bell housing at the new jaw-type drive coupling with its black rubber spider insert',
    caption: 'Looking down the bell housing at the new drive coupling that links the electric motor to the pump.',
  },
);

/** Tom's reel of the rebuilt walker, at the bottom of the post. */
const VIDEO_BLOCK = {
  blockType: 'video',
  provider: 'instagram',
  url: 'https://www.instagram.com/reel/Dg-FB8fIRU6/',
  caption: 'The rebuilt horse walker back in action.',
};

const HERO = 'horse-walker-rebuilt-hydraulic-power-pack-cabinet.jpg';

// --- lexical helpers ---------------------------------------------------------
const IS_BOLD = 1;
const IS_ITALIC = 2;

const textNode = (str, format = 0) => ({
  mode: 'normal', text: str, type: 'text', style: '', detail: 0, format, version: 1,
});
const linkNode = (url, children) => ({
  type: 'link',
  fields: { url, newTab: false, linkType: 'custom' },
  format: '', indent: 0, version: 3, direction: 'ltr',
  children,
});

/** Minimal inline-markdown → lexical: **bold**, *italic*, [anchor](/url). */
function rich(md, format = 0) {
  if (!md) return [];
  const out = [];
  const re = /\*\*([\s\S]+?)\*\*|(?<!\*)\*([^*]+?)\*(?!\*)|\[([^\]]+?)\]\(([^)]+?)\)/g;
  let last = 0, m;
  while ((m = re.exec(md)) !== null) {
    if (m.index > last) out.push(textNode(md.slice(last, m.index), format));
    if (m[1] !== undefined) out.push(...rich(m[1], format | IS_BOLD));
    else if (m[2] !== undefined) out.push(...rich(m[2], format | IS_ITALIC));
    else out.push(linkNode(m[4], rich(m[3], format)));
    last = re.lastIndex;
  }
  if (last < md.length) out.push(textNode(md.slice(last), format));
  return out.length ? out : [textNode(md, format)];
}

const p = (md) => ({
  type: 'paragraph', format: '', indent: 0, version: 1, direction: 'ltr', children: rich(md),
});
const h2 = (str) => ({
  tag: 'h2', type: 'heading', format: '', indent: 0, version: 1, direction: 'ltr',
  children: [textNode(str)],
});
const img = (mediaId) => ({
  type: 'upload', relationTo: 'media', value: mediaId,
  format: '', version: 3,
});
const plain = (node) => (node.children ?? []).map((c) => c.text ?? plain(c)).join('');

// --- the article -------------------------------------------------------------
const BODY = [
  p(`In [Part 1](/notes/${PART1_SLUG}) we tracked down why a client’s horse walker had been getting slower and slower until it stopped. The motor and capacitor were fine, but there was **no pressure in the hydraulic system**. The oil was badly contaminated, the control valve was corroded inside, and the pump body was scored, with metal being ground off it.`),
  p(`The client chose to rebuild the hydraulic side. This is how we did it, and why we replaced more than just the parts that had obviously failed.`),
  'IMG:horse-walker-rebuilt-hydraulic-power-pack-cabinet.jpg',

  h2('Why Not Just Replace the Pump?'),
  p(`When a pump has been shedding metal, those particles do not stay in the pump. They travel round the whole circuit with the oil: through the valve, along the hoses, into the motor and back to the tank. Fit a new pump to a system like that and it starts pulling in the same debris from day one.`),
  p(`So the aim was simple: **leave nothing in the system that had been running on the contaminated oil**.`),

  h2('Rebuilding the Tank and Reservoir'),
  p(`We took the whole power pack back to the workshop and **completely rebuilt the hydraulic tank and reservoir**. The tank was emptied and cleaned out, the sludge that had been coating the pipework and strainer was removed, and the tank was refinished and fitted with a new oil level gauge on the front, so the level and the condition of the oil can be checked at a glance.`),
  'IMG:horse-walker-rebuilt-hydraulic-tank-workshop.jpg',

  h2('Rebuilding the Pump'),
  p(`The pump hangs underneath the tank lid, below the electric motor, so it sits down in the oil. We **rebuilt the pump assembly** on the lid with a new pump, a new filter, a strainer and new hose, so nothing that had been sitting in the old oil went back in.`),
  'IMG:horse-walker-rebuilt-hydraulic-pump-assembly-tank-lid.jpg',

  h2('New Drive Couplings'),
  p(`The electric motor drives the pump through a coupling inside the bell housing. We **replaced the drive couplings** so the new pump is driven cleanly, with no wear or play carried over from the old ones.`),
  'IMG:horse-walker-pump-bell-housing-new-drive-coupling.jpg',
  p(`We checked the electric motor in Part 1 and it was working properly, so the original motor went back on top of the rebuilt tank and pump.`),
  'IMG:horse-walker-rebuilt-hydraulic-tank-and-pump.jpg',

  h2('A New Control Valve and New Hoses'),
  p(`The old control valve was corroded inside, so it was replaced with a **new valve**. We also **replaced the hydraulic hoses**. Old hoses hold contaminated oil and debris along their length, and flushing them is never a guarantee. New hoses mean clean oil going into clean parts.`),
  'IMG:horse-walker-new-hydraulic-control-valve-hoses.jpg',

  h2('A New Hydraulic Drive Motor'),
  p(`At the other end of the circuit is the hydraulic motor that turns the walker. It sits under the gearbox at the centre of the walker and had been running on the same contaminated oil as everything else. We **replaced the motor** too, so every part the oil now flows through is either new or rebuilt.`),
  'IMG:horse-walker-new-hydraulic-drive-motor.jpg',

  h2('Back in Service'),
  p(`With the tank, pump, couplings, valve, hoses and motor all sorted and the system filled with fresh oil, the walker is turning again. The client now has a hydraulic system that is effectively new from end to end, not one new part working in a dirty circuit.`),

  h2('Keeping a Horse Walker Running'),
  p(`The fault in this walker built up slowly. A few simple habits help catch that kind of problem early:`),
  p(`**Watch the speed.** If the walker is gradually getting slower, something is wearing. Get it looked at before it stops.`),
  p(`**Check the oil.** Hydraulic oil should be clear. If it looks cloudy, milky or dark, it needs attention.`),
  p(`**Listen to it.** A new whine or knocking from the pump or motor is worth investigating.`),
  p(`If your horse walker is slowing down, making new noises or has stopped altogether, [get in touch](/contact). We can diagnose the fault and talk you through the options before any work starts.`),
];

/** Replaces the closing paragraph of Part 1 so the series reads forwards. */
const PART1_OLD_HEADING = 'Part 2 to Follow';
const PART1_NEW_HEADING = 'Part 2: The Rebuild';
const PART1_OLD_PARA_START = 'Next: rebuilding the hydraulic system';
const PART1_NEW_PARA = `**Part 2 is now live: [Rebuilding the hydraulic system](/notes/${SLUG}).** The tank, reservoir and pump rebuilt, new couplings, valve, hoses and drive motor, and the walker turning again.`;

const POST_DATA = {
  title: 'Horse Walker Repair Part 2: Rebuilding the Hydraulic System',
  slug: SLUG,
  _status: 'published',
  category: 'case-study',
  tags: [{ tag: 'equipment' }],
  primaryTag: 'equipment',
  excerpt:
    'Part 2 of our horse walker repair. After finding contaminated oil, a corroded valve and a scored pump, we rebuilt the tank, reservoir and pump and replaced the drive couplings, control valve, hoses and hydraulic motor so no contamination was left in the system.',
  seo: {
    metaTitle: 'Horse Walker Repair: Rebuilding the Hydraulics',
    metaDescription:
      'Rebuilding a horse walker’s hydraulic system after contamination: tank, reservoir and pump rebuilt; drive couplings, control valve, hoses and hydraulic motor replaced. Part 2.',
  },
};

// --- run ---------------------------------------------------------------------
const payload = await getPayload({ config });
console.log(EXECUTE ? '[execute] applying' : '[dry-run] use --execute to write');
console.log();

let changes = 0;
const mediaIds = new Map();

// ---- 1. photos ---------------------------------------------------------------
for (const photo of PHOTOS) {
  const existing = await payload.find({
    collection: 'media',
    where: { filename: { equals: photo.name } },
    limit: 1,
    depth: 0,
  });
  if (existing.docs[0]) {
    mediaIds.set(photo.name, existing.docs[0].id);
    console.log(`  [ok] media "${photo.name}" already uploaded (id ${existing.docs[0].id})`);
    continue;
  }

  const srcPath = path.join(SOURCE_DIR, photo.src);
  let raw;
  try {
    raw = await fs.readFile(srcPath);
  } catch {
    console.log(`  [MISSING] ${srcPath}`);
    console.log(`            Set HORSE_WALKER_PHOTOS to the folder holding the originals.`);
    continue;
  }

  const meta = await sharp(raw).metadata();
  const buf = await sharp(raw).rotate().jpeg({ quality: 86 }).toBuffer();
  const out = await sharp(buf).metadata();
  console.log(`  [upload] ${photo.src}`);
  console.log(`           ${meta.width}×${meta.height} exif-orientation=${meta.orientation ?? 'none'} → ${out.width}×${out.height} baked`);
  console.log(`           → ${photo.name}`);

  if (EXECUTE) {
    const created = await payload.create({
      collection: 'media',
      data: { alt: photo.alt, caption: photo.caption },
      file: { data: buf, mimetype: 'image/jpeg', name: photo.name, size: buf.length },
    });
    mediaIds.set(photo.name, created.id);
    console.log(`  ✓ media id ${created.id}`);
  }
  changes++;
}

// ---- 2. the post -------------------------------------------------------------
console.log();
{
  const existing = await payload.find({
    collection: 'posts',
    where: { slug: { equals: SLUG } },
    limit: 1,
    depth: 0,
  });

  const children = [];
  let missingImages = 0;
  for (const node of BODY) {
    if (typeof node === 'string' && node.startsWith('IMG:')) {
      const id = mediaIds.get(node.slice(4));
      if (id) children.push(img(id));
      else missingImages++;
      continue;
    }
    children.push(node);
  }
  if (missingImages && EXECUTE) {
    console.log(`  [warn] ${missingImages} in-body image(s) unresolved — post will publish without them.`);
  }

  const content = [
    {
      blockType: 'richText',
      content: { root: { type: 'root', format: '', indent: 0, version: 1, direction: 'ltr', children } },
    },
    VIDEO_BLOCK,
  ];

  const heroId = mediaIds.get(HERO) ?? null;
  const data = {
    ...POST_DATA,
    content,
    ...(heroId ? { heroImage: heroId } : {}),
    publishedAt: existing.docs[0]?.publishedAt ?? new Date().toISOString(),
  };

  const words = children
    .flatMap((c) => c.children ?? [])
    .flatMap((c) => (c.type === 'link' ? c.children : [c]))
    .map((t) => t.text ?? '')
    .join(' ')
    .split(/\s+/)
    .filter(Boolean).length;

  if (!existing.docs[0]) {
    console.log(`  [create] post /notes/${SLUG}`);
    console.log(`           "${POST_DATA.title}"`);
    console.log(`           category=${POST_DATA.category} tags=[equipment] primaryTag=equipment`);
    console.log(`           hero=${heroId ?? '(pending — needs --execute)'} · ${children.filter((c) => c.type === 'upload').length} in-body photos · ~${words} words`);
    console.log(`           links → part 1, /contact`);
    if (EXECUTE) {
      const created = await payload.create({ collection: 'posts', data, draft: false });
      console.log(`  ✓ created post id ${created.id}`);
    }
    changes++;
  } else {
    const post = existing.docs[0];
    console.log(`  [update] post /notes/${SLUG} (id ${post.id}) — rewriting body/tags/hero in place (~${words} words)`);
    if (EXECUTE) {
      await payload.update({
        collection: 'posts',
        id: post.id,
        draft: false,
        data: { ...data, _status: 'published', seo: { ...(post.seo ?? {}), ...POST_DATA.seo } },
      });
      console.log(`  ✓ updated post id ${post.id}`);
    }
    changes++;
  }
}

// ---- 3. forward link on part 1 ----------------------------------------------
console.log();
{
  const found = await payload.find({
    collection: 'posts',
    where: { slug: { equals: PART1_SLUG } },
    limit: 1,
    depth: 0,
  });
  const post = found.docs[0];
  if (!post) {
    console.log(`  [skip] part 1 (/notes/${PART1_SLUG}) not found — nothing to link from`);
  } else if (JSON.stringify(post.content ?? []).includes(`/notes/${SLUG}`)) {
    console.log(`  [ok] part 1 already links forward to /notes/${SLUG}`);
  } else {
    const blocks = structuredClone(post.content ?? []);
    const last = [...blocks].reverse().find((b) => b?.blockType === 'richText');
    const nodes = last?.content?.root?.children;
    if (!nodes) {
      console.log(`  [skip] part 1 has no richText block to edit`);
    } else {
      const hIdx = nodes.findIndex((n) => n.type === 'heading' && plain(n).trim() === PART1_OLD_HEADING);
      const pIdx = nodes.findIndex((n) => n.type === 'paragraph' && plain(n).startsWith(PART1_OLD_PARA_START));
      if (hIdx >= 0) nodes[hIdx] = h2(PART1_NEW_HEADING);
      if (pIdx >= 0) nodes[pIdx] = p(PART1_NEW_PARA);
      else nodes.push(p(PART1_NEW_PARA));
      console.log(`  [update] part 1 (id ${post.id}) — ${pIdx >= 0 ? 'replacing "Part 2 to follow" line with' : 'appending'} a link to /notes/${SLUG}${hIdx >= 0 ? ' + renaming heading' : ''}`);
      if (EXECUTE) {
        await payload.update({
          collection: 'posts',
          id: post.id,
          draft: false,
          // _status re-asserted: payload.update() merges onto the LATEST
          // version, so a stale draft would otherwise unpublish part 1.
          data: { content: blocks, _status: 'published' },
        });
        console.log(`  ✓ updated part 1`);
      }
      changes++;
    }
  }
}

console.log();
console.log(`done: ${changes} change${changes === 1 ? '' : 's'}${EXECUTE ? '' : ' (dry-run)'}`);
process.exit(0);
