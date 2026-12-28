-- HPM Cheatcode v2 (build specification, Dec 2026) — production schema migration
--
-- Apply BEFORE deploying the commit that adds it. Payload doesn't push schema
-- in production, and the new seo-opportunities columns are read by every list.
--
--   Supabase SQL Editor → New query → paste → Run
--   or: ! psql "$DATABASE_URL_PROD" -f docs/cheatcode-v2-prod-migration.sql
--
-- Additive: new columns, one unique index and a new schema `cheatcode`. No
-- existing row is changed. Safe to run twice. The old code runs fine on it,
-- so it can go in well before the deploy.

BEGIN;

-- 1) seo-opportunities (Payload collection) --------------------------------

ALTER TABLE public.seo_opportunities ADD COLUMN IF NOT EXISTS target_url character varying;
ALTER TABLE public.seo_opportunities ADD COLUMN IF NOT EXISTS related_queries jsonb;
ALTER TABLE public.seo_opportunities ADD COLUMN IF NOT EXISTS competing_pages jsonb;

-- One row per week, search and type, whatever two runs at once do. If this
-- fails there are duplicates already: look before deleting anything.
CREATE UNIQUE INDEX IF NOT EXISTS "weekIdentified_query_type_idx"
  ON public.seo_opportunities USING btree (week_identified, query, type);

-- 2) cheatcode-settings (Payload global) -----------------------------------

ALTER TABLE public.cheatcode_settings ADD COLUMN IF NOT EXISTS exact_max_pct numeric DEFAULT 10;
ALTER TABLE public.cheatcode_settings ADD COLUMN IF NOT EXISTS partial_max_pct numeric DEFAULT 25;

-- 3) Cheatcode's own tables ------------------------------------------------

CREATE SCHEMA IF NOT EXISTS cheatcode;

CREATE TABLE IF NOT EXISTS cheatcode.seo_backlinks_done (
  path text PRIMARY KEY CHECK (char_length(path) BETWEEN 1 AND 300 AND path LIKE '/%'),
  note text CHECK (char_length(note) <= 1000),
  done_at timestamptz NOT NULL DEFAULT now(),
  done_by text
);

CREATE TABLE IF NOT EXISTS cheatcode.seo_backlink_counts (
  path text PRIMARY KEY CHECK (char_length(path) BETWEEN 1 AND 300 AND path LIKE '/%'),
  brand integer NOT NULL DEFAULT 0 CHECK (brand BETWEEN 0 AND 10000),
  url integer NOT NULL DEFAULT 0 CHECK (url BETWEEN 0 AND 10000),
  partial integer NOT NULL DEFAULT 0 CHECK (partial BETWEEN 0 AND 10000),
  exact integer NOT NULL DEFAULT 0 CHECK (exact BETWEEN 0 AND 10000),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS cheatcode.seo_backlink_snapshots (
  week date NOT NULL,
  path text NOT NULL,
  impressions integer NOT NULL DEFAULT 0,
  clicks integer NOT NULL DEFAULT 0,
  position numeric(5,2),
  queries jsonb NOT NULL DEFAULT '[]'::jsonb,
  links_brand integer NOT NULL DEFAULT 0,
  links_url integer NOT NULL DEFAULT 0,
  links_partial integer NOT NULL DEFAULT 0,
  links_exact integer NOT NULL DEFAULT 0,
  done_at timestamptz,
  taken_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (week, path)
);
CREATE INDEX IF NOT EXISTS seo_backlink_snapshots_path_week_idx ON cheatcode.seo_backlink_snapshots (path, week);

CREATE TABLE IF NOT EXISTS cheatcode.seo_competitors (
  domain text PRIMARY KEY CHECK (domain ~ '^[a-z0-9][a-z0-9.-]{1,98}\.[a-z]{2,}$'),
  added_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS cheatcode.seo_link_prospects (
  domain text PRIMARY KEY CHECK (char_length(domain) BETWEEN 3 AND 253),
  rank integer NOT NULL DEFAULT 0,
  spam integer,
  links_to text[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'contacted', 'dismissed')),
  decided_at timestamptz,
  first_found timestamptz NOT NULL DEFAULT now(),
  seen_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS cheatcode.seo_keyword_gaps (
  keyword text PRIMARY KEY CHECK (char_length(keyword) BETWEEN 1 AND 200),
  volume integer NOT NULL DEFAULT 0,
  difficulty integer,
  competitor text NOT NULL,
  competitor_position integer,
  competitor_url text,
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'dismissed')),
  decided_at timestamptz,
  first_found timestamptz NOT NULL DEFAULT now(),
  seen_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS cheatcode.seo_search_volumes (
  keyword text PRIMARY KEY,
  volume integer,
  checked_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS cheatcode.seo_market_runs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  cost_usd numeric(10,5) NOT NULL DEFAULT 0,
  prospects integer,
  gaps integer,
  volumes integer,
  own_links integer,
  errors text[] NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS seo_market_runs_started_idx ON cheatcode.seo_market_runs (started_at DESC);
-- One refresh open at a time: two would pay DataForSEO twice.
CREATE UNIQUE INDEX IF NOT EXISTS seo_market_runs_one_open_idx ON cheatcode.seo_market_runs ((finished_at IS NULL)) WHERE finished_at IS NULL;

CREATE TABLE IF NOT EXISTS cheatcode.seo_own_links (
  domain text NOT NULL,
  path text NOT NULL,
  url_from text NOT NULL,
  anchor text NOT NULL DEFAULT '',
  dofollow boolean NOT NULL,
  rank integer NOT NULL DEFAULT 0,
  spam integer,
  first_seen timestamptz,
  seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (domain, path)
);

CREATE TABLE IF NOT EXISTS cheatcode.cron_runs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  ok boolean,
  detail jsonb,
  error text
);
CREATE INDEX IF NOT EXISTS cron_runs_name_started_idx ON cheatcode.cron_runs (name, started_at DESC);

-- Server only. RLS with no policy shuts everyone but the owner (which Payload
-- connects as) out, and Supabase's API roles are refused by name as well.
DO $$
DECLARE t text; r text;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'cheatcode' LOOP
    EXECUTE format('ALTER TABLE cheatcode.%I ENABLE ROW LEVEL SECURITY', t);
  END LOOP;
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON SCHEMA cheatcode FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA cheatcode FROM %I', r);
    END IF;
  END LOOP;
END $$;

COMMIT;
