-- HPM Cheatcode — backlink placements (tick-off) — production schema migration
--
-- Apply BEFORE deploying the commit that adds the `placements` array to
-- seo-opportunities (Payload doesn't push schema in production; without this
-- table every read of the SEO opportunities list would fail).
--
--   Supabase SQL Editor → New query → paste → Run
--   or: ! psql "$DATABASE_URL_PROD" -f docs/backlink-placements-prod-migration.sql
--
-- Additive only: 1 new table. No existing data is touched. Idempotent.
--
-- Generated from Payload's own dev-mode push against the local mirror
-- (pg_dump -s), so names/types match what Payload expects. RLS matches the
-- parent seo_opportunities table (off; Payload connects as the owner).

BEGIN;

CREATE TABLE IF NOT EXISTS "public"."seo_opportunities_placements" (
  "_order" integer NOT NULL,
  "_parent_id" integer NOT NULL,
  "id" character varying PRIMARY KEY NOT NULL,
  "anchor" character varying,
  "source_url" character varying,
  "da" numeric,
  "live_at" timestamp(3) with time zone
);

CREATE INDEX IF NOT EXISTS "seo_opportunities_placements_order_idx"
  ON "public"."seo_opportunities_placements" USING btree ("_order");
CREATE INDEX IF NOT EXISTS "seo_opportunities_placements_parent_id_idx"
  ON "public"."seo_opportunities_placements" USING btree ("_parent_id");

DO $$ BEGIN
  ALTER TABLE "public"."seo_opportunities_placements"
    ADD CONSTRAINT "seo_opportunities_placements_parent_id_fk"
    FOREIGN KEY ("_parent_id") REFERENCES "public"."seo_opportunities"("id") ON DELETE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

COMMIT;
