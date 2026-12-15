#!/usr/bin/env node
/**
 * scripts/add-horse-walker-instagram-2026-W51.mjs
 *
 * Appends Tom's Instagram reel of the rebuilt horse walker to the bottom of
 * Part 2 (/notes/horse-walker-repair-hydraulic-system-rebuild).
 *
 * Needs the code side deployed (Instagram video provider + InstagramEmbed)
 * and the 'instagram' value added to the enum_*_blocks_video_provider types:
 *
 *   for t in $(psql "$DB" -Atc "select typname from pg_type where typname like 'enum%blocks_video_provider'"); do
 *     psql "$DB" -qc "alter type \"$t\" add value if not exists 'instagram'"; done
 *
 * Idempotent. Dry-run by default; pass --execute to write.
 *
 *   Prod:
 *     DATABASE_URL="$(grep -m1 '^DATABASE_URL_PROD=' .env.local | cut -d= -f2- | tr -d '"')" \
 *       node_modules/.bin/tsx --env-file=.env.local \
 *       scripts/add-horse-walker-instagram-2026-W51.mjs --execute
 */
import { getPayload } from 'payload';
import config from '../src/payload/payload.config.ts';

const EXECUTE = process.argv.includes('--execute');

const SLUG = 'horse-walker-repair-hydraulic-system-rebuild';
const VIDEO_URL = 'https://www.instagram.com/reel/Dg-FB8fIRU6/';
const CAPTION = 'The rebuilt horse walker back in action.';

const VIDEO_BLOCK = {
  blockType: 'video',
  provider: 'instagram',
  url: VIDEO_URL,
  caption: CAPTION,
};

const payload = await getPayload({ config });
console.log(EXECUTE ? '[execute] applying' : '[dry-run] use --execute to write');
console.log();

const res = await payload.find({
  collection: 'posts',
  where: { slug: { equals: SLUG } },
  limit: 1,
  depth: 0,
});
const post = res.docs[0];

if (!post) {
  console.log(`  [ABORT] post /notes/${SLUG} not found — run apply-horse-walker-part-2-2026-W51.mjs first.`);
  process.exit(0);
}

const blocks = Array.isArray(post.content) ? structuredClone(post.content) : [];
if (blocks.some((b) => b?.blockType === 'video' && b?.url === VIDEO_URL)) {
  console.log(`  [ok] post /notes/${SLUG} (id ${post.id}) already has this video`);
  console.log();
  console.log(`done: 0 changes${EXECUTE ? '' : ' (dry-run)'}`);
  process.exit(0);
}

console.log(`  [video] post /notes/${SLUG} (id ${post.id})`);
console.log(`          appending video block after ${blocks.length} existing block(s)`);
console.log(`          provider=instagram  ${VIDEO_URL}`);
console.log(`          caption: "${CAPTION}"`);

if (EXECUTE) {
  await payload.update({
    collection: 'posts',
    id: post.id,
    draft: false,
    // _status re-asserted: payload.update() merges onto the LATEST version,
    // so a stale draft would otherwise unpublish the live post.
    data: { content: [...blocks.map(({ id, ...rest }) => rest), VIDEO_BLOCK], _status: 'published' },
  });
  console.log(`  ✓ updated post ${post.id}`);
}

console.log();
console.log(`done: 1 change${EXECUTE ? '' : ' (dry-run)'}`);
process.exit(0);
