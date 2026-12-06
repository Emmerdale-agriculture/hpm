#!/usr/bin/env node
/**
 * scripts/apply-astroturf-mud-control-2026-W49.mjs
 *
 * Publishes a note on using artificial turf (astroturf) at the high-traffic
 * spots on our own livery yard (a gateway, in front of a field shelter, the
 * barrow route past the stables, a track strip) to stop poaching and mud.
 *
 *   1. Uploads four photos from SOURCE_DIR with EXIF rotation baked in.
 *      Idempotent: an existing media doc with the same filename is reused.
 *   2. Creates (or rewrites in place) the post: category paddock,
 *      tags [ground-care, seasonal], primaryTag ground-care, gateway shot as hero.
 *
 * Facts about our install come from the photos and Tom's notes: turf down
 * 1–3 years, not pinned (its own weight holds it), laid with a tractor or
 * telehandler with bale spike + forks, cut to length with a 5-inch angle
 * grinder, lifting too much at once can split it. Nothing beyond that.
 *
 * Idempotent. Dry-run by default; pass --execute to write.
 *
 *   Prod (dry-run first, then add --execute):
 *     DATABASE_URL="$(grep -m1 '^DATABASE_URL_PROD=' .env.local | cut -d= -f2- | tr -d '"')" \
 *       node_modules/.bin/tsx --env-file=.env.local --env-file=.env.vercel \
 *       scripts/apply-astroturf-mud-control-2026-W49.mjs --execute
 *
 * .env.vercel is needed for the S3 (media storage) keys; .env.local alone fails
 * the upload with "a non-empty Access Key (AKID) must be provided".
 *
 * Photos default to ~/photos/astroturf-mud; override with
 * ASTROTURF_PHOTOS=/some/dir.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { getPayload } from 'payload';
import config from '../src/payload/payload.config.ts';

const EXECUTE = process.argv.includes('--execute');
const SOURCE_DIR = process.env.ASTROTURF_PHOTOS ?? path.join(os.homedir(), 'photos/astroturf-mud');

const SLUG = 'astroturf-gateways-stop-mud-ground-damage';

const PHOTOS = [
  {
    src: 'IMG_7499.jpeg',
    name: 'astroturf-paddock-gateway-mud-control.jpg',
    alt: 'Strip of artificial turf laid across a paddock gateway between electric fence posts, staying green and firm while the ground in front of it is churned to mud',
    caption: 'A gateway on our yard. The turf is still green and firm; the unprotected ground in front of it is poached mud.',
  },
  {
    src: 'IMG_7500.jpeg',
    name: 'astroturf-field-shelter-entrance-poached-ground.jpg',
    alt: 'Square of artificial turf in front of a green field shelter, surrounded by deeply hoof-marked muddy ground',
    caption: 'In front of a field shelter: the turf holds, and the damage starts exactly where it ends.',
  },
  {
    src: 'IMG_7497.jpeg',
    name: 'astroturf-stable-yard-wheelbarrow-path.jpg',
    alt: 'Artificial turf laid along the walkway beside a stable block, with a wheelbarrow on it and grass growing up to its edges',
    caption: 'The barrow route past the stables. Daily foot and wheel traffic, and still no mud.',
  },
  {
    src: 'IMG_7498.jpeg',
    name: 'astroturf-track-strip-between-muddy-paddocks.jpg',
    alt: 'Long strip of artificial turf running between fenced paddocks, with bare churned mud in the foreground',
    caption: 'A turf strip carrying traffic between paddocks. Compare it with the bare ground in the foreground.',
  },
];

const HERO = 'astroturf-paddock-gateway-mud-control.jpg';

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

// --- the article -------------------------------------------------------------
const BODY = [
  p(`Every winter the same spots go first. The gateway, the patch in front of the field shelter, the route the wheelbarrow takes to the muck heap. Horses and people cross them dozens of times a day, and once the ground is wet it does not take long before you are wading through mud.`),
  p(`On our own livery yard we have tackled those spots with **artificial turf, or astroturf as most people call it**. Some of it has now been down for three years, the newest for one, and it is still doing its job. The photos in this note were all taken on the yard this winter. They show what it does better than we can describe it.`),
  'IMG:astroturf-paddock-gateway-mud-control.jpg',

  h2('Why Gateways and Shelters Turn to Mud'),
  p(`A horse puts a lot of weight through a very small hoof. On dry ground that is fine. On wet ground the hoof sinks in, and every step pushes the soil down and squeezes the air out of it. That is **poaching**.`),
  p(`Poached soil cannot drain properly, so the water sits on top. Wet soil poaches more easily, so the next horse sinks in further. The grass roots get torn up and smothered, and in a few weeks a gateway that was green in October is bare mud.`),
  p(`It does not stop at mud. Horses standing in it day after day are more prone to mud fever and lost shoes. Handlers slip. And in spring all that damaged ground has to be put right before it will grow grass again.`),

  h2('What the Turf Actually Does'),
  p(`Artificial turf does not make the ground any drier. What it does is **stop the hoof reaching the soil**. The backing spreads each step over a much bigger area, so the soil underneath is not punched and churned, and the surface stays where it is.`),
  p(`Because the surface is not broken up, there is no slurry of mud forming on top. Water can still get through a perforated backing and down into the ground, the same way it would through grass.`),
  'IMG:astroturf-field-shelter-entrance-poached-ground.jpg',
  p(`The photo above is the clearest example we have. In front of the field shelter, the turf is intact. Step off it, and the ground is covered in deep hoof prints. Same soil, same horses, same weather. The only difference is what is on top.`),

  h2('Where We Have Used It'),
  p(`The rule is simple: **put it where the traffic is**. On our yard that means:`),
  p(`**Gateways.** Every horse in and out of a paddock goes through the same couple of metres. That is always the first place to poach and the last place to recover.`),
  p(`**In front of field shelters.** Horses stand there, especially in wet weather, so the ground is being trodden all day rather than just crossed.`),
  'IMG:astroturf-stable-yard-wheelbarrow-path.jpg',
  p(`**Walkways and barrow routes.** The path between the stables and the muck heap gets foot traffic and wheel traffic every day. A loaded barrow wheel cuts ruts in wet ground just as well as a hoof does.`),
  p(`**Tracks between paddocks.** Where horses are led or walk the same line every day, a strip of turf keeps that line usable instead of turning into a trench.`),
  'IMG:astroturf-track-strip-between-muddy-paddocks.jpg',

  h2('How We Lay It'),
  p(`This is not a job for a Stanley knife and a garden rake. Proper heavy-duty turf comes on big, heavy rolls, so **you need a tractor or telehandler with a bale spike and a set of forks** to move it and get it into position.`),
  p(`To cut it into the right lengths, **we use a 5-inch angle grinder**. It goes through the pile and backing cleanly where a blade would struggle.`),
  p(`The one thing to watch is lifting. **Do not try to lift too much at once.** A long length of turf hanging off the forks or spike is heavy, and if you put too much strain on it the backing can split. Cut it into manageable lengths and move them one at a time.`),
  p(`**We do not pin it down at all.** Its own weight holds it in place. In between one and three years on our yard, with horses walking over it every day, it has stayed put. No pegs also means nothing to work loose and nothing sharp in the ground if it ever moves.`),

  h2('Getting the Most Out of It'),
  p(`A few things make the difference between turf that works for years and turf that does not:`),
  p(`**Lay it early.** The time to put turf down is before the ground breaks up, not after. Laid over a bog, it sinks into the ruts and the mud comes up through the edges.`),
  p(`**Make it bigger than you think.** Look closely at our photos and you will see the damage starts right at the edge of the turf. Horses step off where the turf ends, so that line takes a beating. Run it a good way past the area you think is the problem, especially on the paddock side of a gateway.`),
  p(`**Use heavy-duty turf.** Thin garden-grade grass will not stand up to shod hooves, and it is not heavy enough to stay put on its own weight. Sports-grade turf with a strong backing is far more durable, and it is worth paying for.`),
  p(`**Keep an eye on the edges.** A lifted edge or corner is a trip hazard for a horse. Heavy turf lying flat stays flat, but it is worth a look when you walk the yard.`),
  p(`**Keep it clean.** Droppings and straw trodden into the pile will hold water and get slippery. A quick sweep or poo-pick when you are doing the rest of the yard keeps it working.`),
  p(`**Check the grip in a frost.** Like any surface, it can be slippery when frozen. Have a look before you lead horses across it on a cold morning.`),

  h2('What It Will Not Fix'),
  p(`Turf is a tool for small, heavily used areas. It is not a substitute for good paddock management.`),
  p(`If a whole field is waterlogged, the problem is drainage, and covering the gateway will not change that. [Mole ploughing](/services/mole-ploughing) and [ditch clearance](/services/land-ditch-clearance) get water moving off the land, and they make every other winter measure work better.`),
  p(`Rotating paddocks, not overstocking, and going into winter with enough grass cover all matter too. We covered grass heights in [what height your paddock grass should be in winter](/notes/what-height-should-your-paddock-grass-be-in-winter).`),
  p(`It is also worth knowing that the grass directly under the turf will not grow while it is covered. What you are protecting is the soil structure, not the grass. Protected ground recovers far more quickly than poached ground once the turf comes up and the area is reseeded.`),

  h2('Putting Things Right in Spring'),
  p(`Even with turf in the worst spots, there will be poached ground around it by March. The edges, the areas you did not cover, the corner where they all stand by the hedge.`),
  p(`Once the ground has dried enough to work, we [harrow](/services/harrowing) to break up and level the hoof prints, [roll](/services/rolling) to firm the surface back down, and [overseed](/services/overseeding) the bare patches so grass comes back before the weeds do. Tackled early, most poached areas are green again by early summer.`),
  p(`If your gateways and shelters are already turning to mud, or you want a hand getting poached paddocks back in spring, [get in touch](/contact) and we will come and take a look.`),
];

const POST_DATA = {
  title: 'Using Astroturf to Stop Mud and Ground Damage Around the Yard',
  slug: SLUG,
  _status: 'published',
  category: 'paddock',
  tags: [{ tag: 'ground-care' }, { tag: 'seasonal' }],
  primaryTag: 'ground-care',
  excerpt:
    'Gateways, shelter fronts and barrow routes are the first places to turn to mud every winter. Here is how we use artificial turf on our own livery yard to stop poaching: some has been down three years, it is not pinned, and here is how we lay it.',
  seo: {
    metaTitle: 'Astroturf for Muddy Gateways: Stop Poaching Around Horses',
    metaDescription:
      'How we use artificial turf at gateways, shelters and walkways on our livery yard to stop poaching and mud: up to 3 years down, no pins, and how we lay it.',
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
    console.log(`            Set ASTROTURF_PHOTOS to the folder holding the originals.`);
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

  const content = [{
    blockType: 'richText',
    content: { root: { type: 'root', format: '', indent: 0, version: 1, direction: 'ltr', children } },
  }];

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
    console.log(`           category=${POST_DATA.category} tags=[ground-care, seasonal] primaryTag=ground-care`);
    console.log(`           hero=${heroId ?? '(pending — needs --execute)'} · ${children.filter((c) => c.type === 'upload').length} in-body photos · ~${words} words`);
    console.log(`           links → /contact, /services/harrowing, /services/rolling, /services/overseeding, /services/mole-ploughing, /services/land-ditch-clearance, /notes/what-height-should-your-paddock-grass-be-in-winter`);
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

console.log();
console.log(`done: ${changes} change${changes === 1 ? '' : 's'}${EXECUTE ? '' : ' (dry-run)'}`);
process.exit(0);
