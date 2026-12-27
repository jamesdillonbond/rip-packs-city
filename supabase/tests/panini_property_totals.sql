-- DB invariant: a Panini league page reads stored per-league totals (2026-12-27).
--   public.refresh_panini_property_totals()   one pass over every league's cards, stored
--   public.get_panini_property_page(slug, n)  "top players" from the stored rows when they are young
--   public.get_panini_property_groups(slug,n) teams / nations / clubs from the stored rows when young
-- Claims they must keep:
--
--   1. With stored rows under three hours old, each read answers EXACTLY what the read it replaced
--      answers (kept below as ref_get_panini_property_page / ref_get_panini_property_groups), for
--      every league and every limit, the two new keys aside. Ties in summed price fall to the card
--      count, then the name; a player or team with no priced card sorts last.
--   2. With no stored row for the league, or one three hours old or older, the per-card read answers,
--      as before, whatever the stored rows say. A league with no card has no stored row.
--   3. With young stored rows the per-card read is NOT run (its price scan is counted).
--   4. The answer says which of the two it was and, for the stored one, when it was read.
--   5. A refresh stores what the per-card read would answer now, and removes a player, team or
--      league that is gone. Every row of one run carries one computed_at.
--   6. A refresh that finds no card anywhere, one whose read raises and one killed by the statement
--      timeout (57014) each leave the stored rows exactly as they were and say ok = false.
--   7. anon and authenticated reach neither the table nor the refresh; the service role reads the
--      stored answer.
--
-- The table, the refresh and the two reads below are VERBATIM from the committed migration
-- (supabase/migrations/20261227203510_audit_20261227_panini_league_page_reads_stored_totals.sql).
-- __tests__/db-invariants-drift-guard.test.ts fails CI on drift OF THE THREE FUNCTIONS. It reads
-- functions only: the CREATE TABLE is a copy it cannot see.
-- The price table is a stand-in view over a plain table whose price column counts each row it
-- hands out, so a run of the per-card read can be seen. The migration's cron.schedule call, its
-- pipeline_cadence_watchlist row, its first refresh and its post-condition block are not run here.
--
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role; END IF;
END $$;
-- Production's service_role has BYPASSRLS. The table has row level security on and no policy, so a
-- reader without it would see no stored row and be answered by the per-card read.
ALTER ROLE service_role BYPASSRLS;

CREATE TABLE public.publisher_properties (publisher text NOT NULL, slug text NOT NULL, name text, heading text,
  category text, subject_word text, group_word text, team_league text, sort_order integer, created_at timestamptz DEFAULT now());
CREATE TABLE public.panini_products (set_id integer PRIMARY KEY, name text, sport text, property_slug text);
CREATE TABLE public.panini_editions (external_id text PRIMARY KEY, product_set_id integer, player_name text, nation text);
CREATE TABLE public.editions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), collection_id uuid, external_id text);
CREATE TABLE public.panini_product_rollup (product_set_id integer PRIMARY KEY, product_set_ids integer[], name text, slug text,
  sport text, editions integer, players integer, sets integer, priced_editions integer, fmv_total_usd numeric,
  listed_editions integer, cheapest_ask_usd numeric, sales_30d integer, sales_30d_volume_usd numeric,
  sales_30d_median_usd numeric, newest_sale_at timestamptz, top_editions jsonb, top_sales_90d jsonb, sets_list jsonb,
  computed_at timestamptz);

-- The price stand-in. fmv_tick_t() is in the view's TARGET LIST, so it runs once a row the scan hands
-- out and never at plan time. It is declared STABLE although it counts (nextval is allowed there):
-- the reads are STABLE and may not call a VOLATILE function.
CREATE TABLE public.fmv_t (edition_id uuid PRIMARY KEY, fmv_usd numeric);
CREATE SEQUENCE public.fmv_reads_t;
CREATE TABLE public.fmv_switch_t (mode text NOT NULL);
INSERT INTO public.fmv_switch_t VALUES ('ok');
CREATE FUNCTION public.fmv_tick_t() RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE m text;
BEGIN
  PERFORM nextval('public.fmv_reads_t');
  SELECT mode INTO m FROM public.fmv_switch_t;
  IF m = 'raise' THEN RAISE EXCEPTION 'price read failed on purpose'; END IF;
  IF m = 'stall' THEN PERFORM pg_sleep(5); END IF;
  RETURN 0;
END $$;
CREATE FUNCTION public.fmv_reads() RETURNS bigint LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS
  $$ SELECT CASE WHEN is_called THEN last_value ELSE 0 END FROM public.fmv_reads_t $$;
CREATE VIEW public.edition_fmv_current AS
  SELECT f.edition_id, f.fmv_usd + public.fmv_tick_t() AS fmv_usd FROM public.fmv_t f;

-- ── Leagues ──────────────────────────────────────────────────────────────────────────────────────────
INSERT INTO public.publisher_properties (publisher, slug, name, heading, category, subject_word, group_word, team_league, sort_order) VALUES
  ('panini', 'alpha', 'Alpha League', 'Alpha', 'sport', 'player', 'team', 'ALPHA', 1),
  ('panini', 'beta',  'Beta Brand',   'Beta',  'brand', 'character', NULL, NULL, 2),
  ('panini', 'gamma', 'Gamma League', 'Gamma', 'sport', 'player', 'club', NULL, 3),
  ('panini', 'delta', 'Delta League', 'Delta', 'sport', 'player', 'club', NULL, 4),
  ('candy',  'zeta',  'Zeta',         'Zeta',  'sport', 'player', 'team', NULL, 5);
INSERT INTO public.panini_products (set_id, name, sport, property_slug) VALUES
  (1, '2023-24 Alpha One', 'Alpha', 'alpha'), (2, '2024-25 Alpha Two', 'Alpha', 'alpha'), (3, '2024 Alpha Three', 'Alpha', 'alpha'),
  (4, '2022 Beta', 'Beta', 'beta'),
  (5, '2021 Gamma', 'Gamma', 'gamma'),            -- a league with a product and no card
  (6, '2020 Delta', 'Delta', 'delta'),
  (7, 'Orphan', 'Orphan', 'orphan'),              -- a slug with cards and no publisher_properties row
  (8, 'Unfiled', 'Unfiled', NULL);                -- a product filed under no league

-- alpha: 900 cards over three products, 97 names (some padded with spaces), blank and NULL names,
-- 31 teams (some padded), blank and NULL teams.
INSERT INTO public.panini_editions (external_id, product_set_id, player_name, nation)
SELECT 'a-' || i, 1 + (i % 3),
       CASE WHEN i % 50 = 0 THEN NULL WHEN i % 50 = 1 THEN '' WHEN i % 50 = 2 THEN '   '
            WHEN i % 9 = 0 THEN '  Player ' || (i % 97) || ' ' ELSE 'Player ' || (i % 97) END,
       CASE WHEN i % 40 = 0 THEN NULL WHEN i % 40 = 1 THEN ' '
            WHEN i % 8 = 0 THEN ' Team ' || (i % 31) || '  ' ELSE 'Team ' || (i % 31) END
  FROM generate_series(1, 900) i;
-- beta: no team on any card. B10 (5 cards) and B0..B4 (4 cards each) all sum to 10.00; B5..B8 have no
-- priced card; B9 has one card at 100.
INSERT INTO public.panini_editions (external_id, product_set_id, player_name, nation)
SELECT 'b-' || i, 4, CASE WHEN i <= 40 THEN 'B' || ((i - 1) % 10) ELSE 'B10' END, NULL
  FROM generate_series(1, 45) i;
-- delta: Club Y 6 cards, Club W and Club X 3 each, all three summing to 6.00 (the club with the most
-- cards sorts LAST by name, so an order that forgot the card count would show); Club Z 8 cards, none
-- priced; Club Q's ten cards have no editions row.
INSERT INTO public.panini_editions (external_id, product_set_id, player_name, nation)
SELECT 'd-' || i, 6, 'D' || (i % 4),
       CASE WHEN i <= 6 THEN 'Club Y' WHEN i <= 9 THEN 'Club W' WHEN i <= 12 THEN 'Club X' WHEN i <= 20 THEN 'Club Z' ELSE 'Club Q' END
  FROM generate_series(1, 30) i;
INSERT INTO public.panini_editions (external_id, product_set_id, player_name, nation)
SELECT 'o-' || i, 7, 'Orphan ' || (i % 3), 'Nowhere' FROM generate_series(1, 10) i;
INSERT INTO public.panini_editions (external_id, product_set_id, player_name, nation)
SELECT 'n-' || i, 8, 'Unfiled ' || (i % 3), 'Nowhere' FROM generate_series(1, 10) i;

INSERT INTO public.editions (collection_id, external_id)
SELECT 'd1a0a7f5-609a-49f4-a1a7-4eaac55b020b'::uuid, pe.external_id
  FROM public.panini_editions pe
 WHERE NOT (pe.external_id LIKE 'd-%' AND substring(pe.external_id FROM 3)::int > 20);
-- Another collection's rows under the same keys, each priced at 9,999: they must count for nothing.
INSERT INTO public.editions (collection_id, external_id)
SELECT '00000000-0000-4000-8000-000000000001'::uuid, 'a-' || i FROM generate_series(1, 40) i;
INSERT INTO public.fmv_t (edition_id, fmv_usd)
SELECT e.id, 9999 FROM public.editions e WHERE e.collection_id = '00000000-0000-4000-8000-000000000001'::uuid;

-- alpha prices: every 7th card has no price row, every 11th is priced 0, every 13th is negative, the
-- rest carry three decimals.
INSERT INTO public.fmv_t (edition_id, fmv_usd)
SELECT e.id, CASE WHEN x.i % 11 = 0 THEN 0 WHEN x.i % 13 = 0 THEN -1 ELSE round(x.i * 0.337, 3) END
  FROM public.editions e
  JOIN LATERAL (SELECT substring(e.external_id FROM 3)::int AS i) x ON true
 WHERE e.collection_id = 'd1a0a7f5-609a-49f4-a1a7-4eaac55b020b'::uuid AND e.external_id LIKE 'a-%' AND x.i % 7 <> 0;
INSERT INTO public.fmv_t (edition_id, fmv_usd)
SELECT e.id,
       CASE WHEN x.i > 40 THEN 2.00                                       -- B10: 5 x 2.00
            WHEN (x.i - 1) % 10 <= 3 THEN 2.50                            -- B0..B3: 4 x 2.50
            WHEN (x.i - 1) % 10 = 4 THEN CASE WHEN x.i <= 20 THEN 5.00 END -- B4: 2 x 5.00, 2 unpriced
            WHEN (x.i - 1) % 10 = 8 THEN 0                                -- B8: priced 0
            WHEN (x.i - 1) % 10 = 9 THEN CASE WHEN x.i = 10 THEN 100 END  -- B9: one card at 100
       END
  FROM public.editions e
  JOIN LATERAL (SELECT substring(e.external_id FROM 3)::int AS i) x ON true
 WHERE e.external_id LIKE 'b-%';
DELETE FROM public.fmv_t WHERE fmv_usd IS NULL;
INSERT INTO public.fmv_t (edition_id, fmv_usd)
SELECT e.id, CASE WHEN x.i <= 6 THEN 1.00 ELSE 2.00 END
  FROM public.editions e
  JOIN LATERAL (SELECT substring(e.external_id FROM 3)::int AS i) x ON true
 WHERE e.external_id LIKE 'd-%' AND x.i <= 12;
INSERT INTO public.fmv_t (edition_id, fmv_usd)
SELECT e.id, 3 FROM public.editions e WHERE e.external_id LIKE 'o-%' OR e.external_id LIKE 'n-%';

-- The product rollup the page's other sections read: one current run and one older row.
INSERT INTO public.panini_product_rollup (product_set_id, product_set_ids, name, slug, sport, editions, players, sets,
  priced_editions, fmv_total_usd, listed_editions, cheapest_ask_usd, sales_30d, sales_30d_volume_usd, sales_30d_median_usd,
  newest_sale_at, top_editions, top_sales_90d, sets_list, computed_at)
SELECT p.set_id, ARRAY[p.set_id], p.name, 'p-' || p.set_id, p.sport, 10 * p.set_id, p.set_id, 2, 5 * p.set_id, 12.5 * p.set_id,
       p.set_id, 0.5 * p.set_id, p.set_id, 3.25 * p.set_id, 1.5, timestamptz '2026-12-01 00:00+00' + p.set_id * interval '1 day',
       jsonb_build_array(jsonb_build_object('external_id', 'x' || p.set_id, 'fmv_usd', 7 * p.set_id),
                         jsonb_build_object('external_id', 'y' || p.set_id, 'fmv_usd', NULL)),
       jsonb_build_array(jsonb_build_object('sku', 's' || p.set_id, 'amount_usd', 4 * p.set_id)),
       '[]'::jsonb, timestamptz '2026-12-27 12:00+00'
  FROM public.panini_products p WHERE p.set_id <= 7;
INSERT INTO public.panini_product_rollup (product_set_id, name, slug, editions, computed_at)
VALUES (99, '1999 Old run', 'old', 1, timestamptz '2026-12-26 12:00+00');

GRANT SELECT ON ALL TABLES IN SCHEMA public TO service_role;

-- >>> BEGIN verbatim table >>>
CREATE TABLE public.panini_property_totals (
  property_slug   text        NOT NULL,
  kind            text        NOT NULL CHECK (kind IN ('all', 'subject', 'group')),
  name            text        NOT NULL,
  editions        integer     NOT NULL,
  priced_editions integer     NOT NULL,
  fmv_total_usd   numeric,
  computed_at     timestamptz NOT NULL,
  PRIMARY KEY (property_slug, kind, name)
);
COMMENT ON TABLE public.panini_property_totals IS
  'Per Panini league or brand (panini_products.property_slug): one row a player or subject (kind subject), one a team, nation or club (kind group), and one for the league itself (kind all, name empty: its card count and the mark that the league was read). Card count, priced card count and summed price. Written only by refresh_panini_property_totals() (pg_cron rpc-panini-property-totals, hourly); every row of one run carries the same computed_at. Read by get_panini_property_page and get_panini_property_groups while the league''s all row is under three hours old.';
ALTER TABLE public.panini_property_totals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.panini_property_totals FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.panini_property_totals TO service_role;
-- <<< END verbatim table <<<

-- The reads these replace, kept to compare against (bodies as in 20261127155238 and 20261126214413).
CREATE OR REPLACE FUNCTION public.ref_get_panini_property_page(p_slug text, p_limit integer DEFAULT 12)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $fn$
  WITH prop AS (
    SELECT * FROM public.publisher_properties WHERE publisher = 'panini' AND slug = p_slug
  ), lim AS (
    SELECT LEAST(GREATEST(COALESCE(p_limit, 12), 1), 50) AS n
  ), run AS (
    SELECT r.slug, r.name, r.sport, r.editions, r.players, r.sets, r.priced_editions, r.fmv_total_usd,
           r.listed_editions, r.cheapest_ask_usd, r.sales_30d, r.sales_30d_volume_usd, r.newest_sale_at,
           r.top_editions, r.top_sales_90d, r.computed_at,
           substring(r.name from '^\d{4}(?:-\d{2})?') AS season
      FROM public.panini_product_rollup r
      JOIN public.panini_products pp ON pp.set_id = r.product_set_id AND pp.property_slug = p_slug
     WHERE r.computed_at = (SELECT max(computed_at) FROM public.panini_product_rollup)
  ), ids AS MATERIALIZED (
    -- the league's product ids, read ONCE (see the header: the array helper inlined into the scan filter)
    SELECT pp.set_id FROM public.panini_products pp WHERE pp.property_slug = p_slug
  ), per AS (
    SELECT btrim(pe.player_name) AS player_name,
           count(*)::int AS editions,
           count(*) FILTER (WHERE f.fmv_usd > 0)::int AS priced_editions,
           round(sum(f.fmv_usd) FILTER (WHERE f.fmv_usd > 0), 2) AS fmv_total_usd
      FROM ids
      JOIN public.panini_editions pe ON pe.product_set_id = ids.set_id
      JOIN public.editions e
        ON e.collection_id = 'd1a0a7f5-609a-49f4-a1a7-4eaac55b020b'::uuid
       AND e.external_id = pe.external_id
      LEFT JOIN public.edition_fmv_current f ON f.edition_id = e.id
     WHERE nullif(btrim(pe.player_name), '') IS NOT NULL
     GROUP BY 1
  )
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM prop) THEN NULL ELSE jsonb_build_object(
    'property', (SELECT jsonb_build_object('slug', slug, 'name', name, 'heading', heading, 'category', category,
                        'subject_word', subject_word, 'group_word', group_word, 'team_league', team_league) FROM prop),
    'computed_at', (SELECT max(computed_at) FROM run),
    'totals', (SELECT jsonb_build_object(
                 'products', count(*)::int, 'editions', COALESCE(sum(editions), 0)::int,
                 'priced_editions', COALESCE(sum(priced_editions), 0)::int, 'fmv_total_usd', sum(fmv_total_usd),
                 'listed_editions', COALESCE(sum(listed_editions), 0)::int, 'cheapest_ask_usd', min(cheapest_ask_usd),
                 'sales_30d', COALESCE(sum(sales_30d), 0)::int, 'sales_30d_volume_usd', sum(sales_30d_volume_usd),
                 'newest_sale_at', max(newest_sale_at),
                 'first_season', min(season), 'last_season', max(season)) FROM run),
    'products', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'slug', slug, 'name', name, 'season', season, 'editions', editions, 'sets', sets,
               'fmv_total_usd', fmv_total_usd, 'listed_editions', listed_editions,
               'sales_30d', sales_30d, 'sales_30d_volume_usd', sales_30d_volume_usd)
             ORDER BY season DESC NULLS LAST, editions DESC, name)
        FROM run), '[]'::jsonb),
    'top_editions', COALESCE((
      SELECT jsonb_agg(x.e ORDER BY x.fmv DESC NULLS LAST)
        FROM (SELECT e, nullif(e->>'fmv_usd', '')::numeric AS fmv
                FROM run, jsonb_array_elements(CASE WHEN jsonb_typeof(run.top_editions) = 'array' THEN run.top_editions ELSE '[]'::jsonb END) AS e
               ORDER BY nullif(e->>'fmv_usd', '')::numeric DESC NULLS LAST
               LIMIT (SELECT n FROM lim)) x), '[]'::jsonb),
    'top_sales_90d', COALESCE((
      SELECT jsonb_agg(x.s ORDER BY x.amt DESC NULLS LAST)
        FROM (SELECT s, nullif(s->>'amount_usd', '')::numeric AS amt
                FROM run, jsonb_array_elements(CASE WHEN jsonb_typeof(run.top_sales_90d) = 'array' THEN run.top_sales_90d ELSE '[]'::jsonb END) AS s
               ORDER BY nullif(s->>'amount_usd', '')::numeric DESC NULLS LAST
               LIMIT (SELECT n FROM lim)) x), '[]'::jsonb),
    'top_subjects', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'player_name', x.player_name, 'editions', x.editions,
               'priced_editions', x.priced_editions, 'fmv_total_usd', x.fmv_total_usd)
             ORDER BY x.fmv_total_usd DESC NULLS LAST, x.editions DESC, x.player_name)
        FROM (SELECT * FROM per ORDER BY fmv_total_usd DESC NULLS LAST, editions DESC, player_name
               LIMIT (SELECT n FROM lim)) x), '[]'::jsonb)
  ) END
$fn$;

CREATE OR REPLACE FUNCTION public.ref_get_panini_property_groups(p_slug text, p_limit integer default 12)
returns jsonb
language sql stable
set search_path = pg_catalog, public
as $fn$
  with prop as (
    select slug, group_word from public.publisher_properties where publisher = 'panini' and slug = p_slug
  ), ed as (
    select nullif(btrim(pe.nation), '') grp, f.fmv_usd
    from public.panini_products pp
    join public.panini_editions pe on pe.product_set_id = pp.set_id
    join public.editions e
      on e.collection_id = 'd1a0a7f5-609a-49f4-a1a7-4eaac55b020b'::uuid and e.external_id = pe.external_id
    left join public.edition_fmv_current f on f.edition_id = e.id
    where pp.property_slug = p_slug
  ), g as (
    select grp, count(*)::int editions, count(*) filter (where fmv_usd > 0)::int priced_editions,
           round(sum(fmv_usd) filter (where fmv_usd > 0), 2) fmv_total_usd
    from ed where grp is not null group by 1
  )
  select case when not exists (select 1 from prop) then null else jsonb_build_object(
    'group_word', (select group_word from prop),
    'editions_total', (select count(*) from ed),
    'editions_named', (select count(*) from ed where grp is not null),
    'groups_total', (select count(*) from g),
    'groups', coalesce((select jsonb_agg(jsonb_build_object('name', x.grp, 'editions', x.editions,
                 'priced_editions', x.priced_editions, 'fmv_total_usd', x.fmv_total_usd)
               order by x.fmv_total_usd desc nulls last, x.editions desc, x.grp)
        from (select * from g order by fmv_total_usd desc nulls last, editions desc, grp
              limit least(greatest(coalesce(p_limit, 12), 1), 60)) x), '[]'::jsonb)
  ) end
$fn$;

-- >>> BEGIN verbatim functions >>>
CREATE FUNCTION public.refresh_panini_property_totals()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_started timestamptz := clock_timestamp();
  v_rows    integer;
  v_gone    integer;
  v_leagues integer;
BEGIN
  -- One pass over every league's cards: the same four-table join the two page reads ran for ONE league a
  -- call, here as three hash joins over the whole tables. The grouping expressions are the page reads' own.
  WITH ed AS MATERIALIZED (
    SELECT pp.property_slug,
           nullif(btrim(pe.player_name), '') AS subject,
           nullif(btrim(pe.nation), '')      AS grp,
           f.fmv_usd
      FROM public.panini_products pp
      JOIN public.panini_editions pe ON pe.product_set_id = pp.set_id
      JOIN public.editions e
        ON e.collection_id = 'd1a0a7f5-609a-49f4-a1a7-4eaac55b020b'::uuid
       AND e.external_id = pe.external_id
      LEFT JOIN public.edition_fmv_current f ON f.edition_id = e.id
     WHERE pp.property_slug IS NOT NULL
  ), t AS (
    SELECT ed.property_slug, 'subject'::text AS kind, ed.subject AS name,
           count(*)::int AS editions,
           count(*) FILTER (WHERE ed.fmv_usd > 0)::int AS priced_editions,
           round(sum(ed.fmv_usd) FILTER (WHERE ed.fmv_usd > 0), 2) AS fmv_total_usd
      FROM ed WHERE ed.subject IS NOT NULL GROUP BY ed.property_slug, ed.subject
    UNION ALL
    SELECT ed.property_slug, 'group'::text, ed.grp,
           count(*)::int,
           count(*) FILTER (WHERE ed.fmv_usd > 0)::int,
           round(sum(ed.fmv_usd) FILTER (WHERE ed.fmv_usd > 0), 2)
      FROM ed WHERE ed.grp IS NOT NULL GROUP BY ed.property_slug, ed.grp
    UNION ALL
    -- One 'all' row a league that has a card: its card count, and the mark that the league was read.
    SELECT ed.property_slug, 'all'::text, ''::text,
           count(*)::int,
           count(*) FILTER (WHERE ed.fmv_usd > 0)::int,
           round(sum(ed.fmv_usd) FILTER (WHERE ed.fmv_usd > 0), 2)
      FROM ed GROUP BY ed.property_slug
  )
  INSERT INTO public.panini_property_totals AS s
    (property_slug, kind, name, editions, priced_editions, fmv_total_usd, computed_at)
  SELECT t.property_slug, t.kind, t.name, t.editions, t.priced_editions, t.fmv_total_usd, v_started
    FROM t
  ON CONFLICT (property_slug, kind, name) DO UPDATE SET
    editions = EXCLUDED.editions, priced_editions = EXCLUDED.priced_editions,
    fmv_total_usd = EXCLUDED.fmv_total_usd, computed_at = EXCLUDED.computed_at;
  GET DIAGNOSTICS v_rows = ROW_COUNT;

  -- No row at all means the read found no card in any league: that is a broken read, not a fact to
  -- store. Raising undoes this run; the rows already stored stay, and age out to the live read.
  IF v_rows = 0 THEN
    RAISE EXCEPTION 'no league totals were computed';
  END IF;

  -- Written first, then only what this run did not write is removed (a player, team or league that is gone).
  DELETE FROM public.panini_property_totals WHERE computed_at < v_started;
  GET DIAGNOSTICS v_gone = ROW_COUNT;

  SELECT count(*)::int INTO v_leagues FROM public.panini_property_totals WHERE kind = 'all';
  RETURN jsonb_build_object('ok', true, 'written', v_rows, 'removed', v_gone, 'leagues', v_leagues,
    'compute_ms', (extract(epoch FROM clock_timestamp() - v_started) * 1000)::integer);
EXCEPTION WHEN query_canceled OR OTHERS THEN
  -- query_canceled is named: OTHERS alone does not catch a statement-timeout kill (57014).
  -- Nothing follows but the RETURN, and everything above is undone.
  RETURN jsonb_build_object('ok', false, 'written', 0, 'error', SQLERRM, 'sqlstate', SQLSTATE);
END
$fn$;

REVOKE EXECUTE ON FUNCTION public.refresh_panini_property_totals() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_panini_property_totals() TO postgres;

CREATE OR REPLACE FUNCTION public.get_panini_property_page(p_slug text, p_limit integer DEFAULT 12)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $fn$
  WITH prop AS (
    SELECT * FROM public.publisher_properties WHERE publisher = 'panini' AND slug = p_slug
  ), lim AS (
    SELECT LEAST(GREATEST(COALESCE(p_limit, 12), 1), 50) AS n
  ), run AS (
    SELECT r.slug, r.name, r.sport, r.editions, r.players, r.sets, r.priced_editions, r.fmv_total_usd,
           r.listed_editions, r.cheapest_ask_usd, r.sales_30d, r.sales_30d_volume_usd, r.newest_sale_at,
           r.top_editions, r.top_sales_90d, r.computed_at,
           substring(r.name from '^\d{4}(?:-\d{2})?') AS season
      FROM public.panini_product_rollup r
      JOIN public.panini_products pp ON pp.set_id = r.product_set_id AND pp.property_slug = p_slug
     WHERE r.computed_at = (SELECT max(computed_at) FROM public.panini_product_rollup)
  ), stored AS MATERIALIZED (
    -- The league's stored totals, when they were read in the last three hours (the job runs hourly).
    -- No row here means the per-card read below answers, as it did before 2026-12-27.
    SELECT t.computed_at
      FROM public.panini_property_totals t
     WHERE t.property_slug = p_slug AND t.kind = 'all' AND t.name = ''
       AND t.computed_at >= now() - interval '3 hours'
  ), ids AS MATERIALIZED (
    -- the league's product ids, read ONCE (see the header: the array helper inlined into the scan filter)
    SELECT pp.set_id FROM public.panini_products pp WHERE pp.property_slug = p_slug
  ), per AS (
    SELECT btrim(pe.player_name) AS player_name,
           count(*)::int AS editions,
           count(*) FILTER (WHERE f.fmv_usd > 0)::int AS priced_editions,
           round(sum(f.fmv_usd) FILTER (WHERE f.fmv_usd > 0), 2) AS fmv_total_usd
      FROM ids
      JOIN public.panini_editions pe ON pe.product_set_id = ids.set_id
      JOIN public.editions e
        ON e.collection_id = 'd1a0a7f5-609a-49f4-a1a7-4eaac55b020b'::uuid
       AND e.external_id = pe.external_id
      LEFT JOIN public.edition_fmv_current f ON f.edition_id = e.id
     WHERE nullif(btrim(pe.player_name), '') IS NOT NULL
     GROUP BY 1
  )
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM prop) THEN NULL ELSE jsonb_build_object(
    'property', (SELECT jsonb_build_object('slug', slug, 'name', name, 'heading', heading, 'category', category,
                        'subject_word', subject_word, 'group_word', group_word, 'team_league', team_league) FROM prop),
    'computed_at', (SELECT max(computed_at) FROM run),
    'totals', (SELECT jsonb_build_object(
                 'products', count(*)::int, 'editions', COALESCE(sum(editions), 0)::int,
                 'priced_editions', COALESCE(sum(priced_editions), 0)::int, 'fmv_total_usd', sum(fmv_total_usd),
                 'listed_editions', COALESCE(sum(listed_editions), 0)::int, 'cheapest_ask_usd', min(cheapest_ask_usd),
                 'sales_30d', COALESCE(sum(sales_30d), 0)::int, 'sales_30d_volume_usd', sum(sales_30d_volume_usd),
                 'newest_sale_at', max(newest_sale_at),
                 'first_season', min(season), 'last_season', max(season)) FROM run),
    'products', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'slug', slug, 'name', name, 'season', season, 'editions', editions, 'sets', sets,
               'fmv_total_usd', fmv_total_usd, 'listed_editions', listed_editions,
               'sales_30d', sales_30d, 'sales_30d_volume_usd', sales_30d_volume_usd)
             ORDER BY season DESC NULLS LAST, editions DESC, name)
        FROM run), '[]'::jsonb),
    'top_editions', COALESCE((
      SELECT jsonb_agg(x.e ORDER BY x.fmv DESC NULLS LAST)
        FROM (SELECT e, nullif(e->>'fmv_usd', '')::numeric AS fmv
                FROM run, jsonb_array_elements(CASE WHEN jsonb_typeof(run.top_editions) = 'array' THEN run.top_editions ELSE '[]'::jsonb END) AS e
               ORDER BY nullif(e->>'fmv_usd', '')::numeric DESC NULLS LAST
               LIMIT (SELECT n FROM lim)) x), '[]'::jsonb),
    'top_sales_90d', COALESCE((
      SELECT jsonb_agg(x.s ORDER BY x.amt DESC NULLS LAST)
        FROM (SELECT s, nullif(s->>'amount_usd', '')::numeric AS amt
                FROM run, jsonb_array_elements(CASE WHEN jsonb_typeof(run.top_sales_90d) = 'array' THEN run.top_sales_90d ELSE '[]'::jsonb END) AS s
               ORDER BY nullif(s->>'amount_usd', '')::numeric DESC NULLS LAST
               LIMIT (SELECT n FROM lim)) x), '[]'::jsonb),
    'top_subjects', CASE WHEN EXISTS (SELECT 1 FROM stored) THEN COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'player_name', x.name, 'editions', x.editions,
               'priced_editions', x.priced_editions, 'fmv_total_usd', x.fmv_total_usd)
             ORDER BY x.fmv_total_usd DESC NULLS LAST, x.editions DESC, x.name)
        FROM (SELECT t.name, t.editions, t.priced_editions, t.fmv_total_usd
                FROM public.panini_property_totals t
               WHERE t.property_slug = p_slug AND t.kind = 'subject'
               ORDER BY t.fmv_total_usd DESC NULLS LAST, t.editions DESC, t.name
               LIMIT (SELECT n FROM lim)) x), '[]'::jsonb)
    ELSE COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'player_name', x.player_name, 'editions', x.editions,
               'priced_editions', x.priced_editions, 'fmv_total_usd', x.fmv_total_usd)
             ORDER BY x.fmv_total_usd DESC NULLS LAST, x.editions DESC, x.player_name)
        FROM (SELECT * FROM per ORDER BY fmv_total_usd DESC NULLS LAST, editions DESC, player_name
               LIMIT (SELECT n FROM lim)) x), '[]'::jsonb) END,
    -- Which of the two answered 'top_subjects', and when the stored totals were read (null for 'live').
    'top_subjects_from', CASE WHEN EXISTS (SELECT 1 FROM stored) THEN 'stored' ELSE 'live' END,
    'top_subjects_as_of', (SELECT computed_at FROM stored)
  ) END
$fn$;

CREATE OR REPLACE FUNCTION public.get_panini_property_groups(p_slug text, p_limit integer default 12)
returns jsonb
language sql stable
set search_path = pg_catalog, public
as $fn$
  with prop as (
    select slug, group_word from public.publisher_properties where publisher = 'panini' and slug = p_slug
  ), stored as materialized (
    -- The league's stored totals, when they were read in the last three hours (the job runs hourly).
    -- No row here means the per-card read below answers, as it did before 2026-12-27.
    select t.editions, t.computed_at
    from public.panini_property_totals t
    where t.property_slug = p_slug and t.kind = 'all' and t.name = ''
      and t.computed_at >= now() - interval '3 hours'
  ), sg as (
    select t.name grp, t.editions, t.priced_editions, t.fmv_total_usd
    from public.panini_property_totals t
    where t.property_slug = p_slug and t.kind = 'group'
  ), ed as (
    select nullif(btrim(pe.nation), '') grp, f.fmv_usd
    from public.panini_products pp
    join public.panini_editions pe on pe.product_set_id = pp.set_id
    join public.editions e
      on e.collection_id = 'd1a0a7f5-609a-49f4-a1a7-4eaac55b020b'::uuid and e.external_id = pe.external_id
    left join public.edition_fmv_current f on f.edition_id = e.id
    where pp.property_slug = p_slug
  ), g as (
    select grp, count(*)::int editions, count(*) filter (where fmv_usd > 0)::int priced_editions,
           round(sum(fmv_usd) filter (where fmv_usd > 0), 2) fmv_total_usd
    from ed where grp is not null group by 1
  )
  select case when not exists (select 1 from prop) then null
  when exists (select 1 from stored) then jsonb_build_object(
    'group_word', (select group_word from prop),
    'editions_total', (select editions from stored),
    'editions_named', (select coalesce(sum(editions), 0) from sg),
    'groups_total', (select count(*) from sg),
    'groups', coalesce((select jsonb_agg(jsonb_build_object('name', x.grp, 'editions', x.editions,
                 'priced_editions', x.priced_editions, 'fmv_total_usd', x.fmv_total_usd)
               order by x.fmv_total_usd desc nulls last, x.editions desc, x.grp)
        from (select * from sg order by fmv_total_usd desc nulls last, editions desc, grp
              limit least(greatest(coalesce(p_limit, 12), 1), 60)) x), '[]'::jsonb),
    -- Which of the two answered, and when the stored totals were read.
    'groups_from', 'stored',
    'groups_as_of', (select computed_at from stored)
  )
  else jsonb_build_object(
    'group_word', (select group_word from prop),
    'editions_total', (select count(*) from ed),
    'editions_named', (select count(*) from ed where grp is not null),
    'groups_total', (select count(*) from g),
    'groups', coalesce((select jsonb_agg(jsonb_build_object('name', x.grp, 'editions', x.editions,
                 'priced_editions', x.priced_editions, 'fmv_total_usd', x.fmv_total_usd)
               order by x.fmv_total_usd desc nulls last, x.editions desc, x.grp)
        from (select * from g order by fmv_total_usd desc nulls last, editions desc, grp
              limit least(greatest(coalesce(p_limit, 12), 1), 60)) x), '[]'::jsonb),
    'groups_from', 'live',
    'groups_as_of', null
  ) end
$fn$;
-- <<< END verbatim functions <<<

-- ── Helpers ──────────────────────────────────────────────────────────────────────────────────────────
-- Every league (and three that are not one) at every limit: the new read, less its two new keys,
-- against the read it replaced. Returns how many differ and how many were compared with an answer.
CREATE FUNCTION pg_temp.compare_all() RETURNS jsonb LANGUAGE sql AS $$
  WITH s(slug) AS (VALUES ('alpha'), ('beta'), ('gamma'), ('delta'), ('orphan'), ('zeta'), ('nope'), (NULL)),
       l(n) AS (VALUES (NULL::int), (-3), (0), (1), (2), (3), (5), (12), (50), (60), (1000)),
       c AS (
         SELECT s.slug, l.n,
                public.get_panini_property_page(s.slug, l.n)       AS p_new,
                public.ref_get_panini_property_page(s.slug, l.n)   AS p_ref,
                public.get_panini_property_groups(s.slug, l.n)     AS g_new,
                public.ref_get_panini_property_groups(s.slug, l.n) AS g_ref
           FROM s CROSS JOIN l)
  SELECT jsonb_build_object(
    'page_differs',   count(*) FILTER (WHERE (p_new - 'top_subjects_from' - 'top_subjects_as_of') IS DISTINCT FROM p_ref),
    'groups_differ',  count(*) FILTER (WHERE (g_new - 'groups_from' - 'groups_as_of') IS DISTINCT FROM g_ref),
    'page_answers',   count(p_ref),
    'groups_answers', count(g_ref),
    'first', (SELECT c2.slug || ' / ' || coalesce(c2.n::text, 'null') FROM c c2
               WHERE (c2.p_new - 'top_subjects_from' - 'top_subjects_as_of') IS DISTINCT FROM c2.p_ref
                  OR (c2.g_new - 'groups_from' - 'groups_as_of') IS DISTINCT FROM c2.g_ref LIMIT 1))
    FROM c
$$;
CREATE FUNCTION pg_temp.same(c jsonb) RETURNS boolean LANGUAGE sql AS $$
  SELECT (c->>'page_differs')::int = 0 AND (c->>'groups_differ')::int = 0
     AND (c->>'page_answers')::int = 44 AND (c->>'groups_answers')::int = 44
$$;
-- Which read answered, page then groups; 'none' where the function answers NULL.
CREATE FUNCTION pg_temp.from_of(p_slug text) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(public.get_panini_property_page(p_slug, 12)->>'top_subjects_from', 'none') || '/' ||
         coalesce(public.get_panini_property_groups(p_slug, 12)->>'groups_from', 'none')
$$;
CREATE FUNCTION pg_temp.names(p_slug text, p_limit int) RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(e->>'player_name', ',' ORDER BY o)
    FROM jsonb_array_elements(public.get_panini_property_page(p_slug, p_limit)->'top_subjects') WITH ORDINALITY AS t(e, o)
$$;
CREATE FUNCTION pg_temp.clubs(p_slug text, p_limit int) RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(e->>'name', ',' ORDER BY o)
    FROM jsonb_array_elements(public.get_panini_property_groups(p_slug, p_limit)->'groups') WITH ORDINALITY AS t(e, o)
$$;
-- A fingerprint of everything stored, to show a failed refresh changed nothing.
CREATE FUNCTION pg_temp.stored_md5() RETURNS text LANGUAGE sql AS $$
  SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t.property_slug, t.kind, t.name), '')) FROM public.panini_property_totals t
$$;
CREATE TEMP TABLE r_t (k text PRIMARY KEY, r jsonb, c jsonb, n bigint, m text);

-- ── A. Nothing stored yet: the per-card read answers, as before ──────────────────────────────────────
INSERT INTO r_t (k, c) VALUES ('a', pg_temp.compare_all());
select _assert((select pg_temp.same(c) from r_t where k = 'a'), 'A1 nothing stored: every league at every limit answers as the replaced read');
select _assert(pg_temp.from_of('alpha') = 'live/live' and pg_temp.from_of('beta') = 'live/live', 'A2 and says the per-card read answered');
select _assert(public.get_panini_property_page('alpha', 12) ? 'top_subjects_as_of' and public.get_panini_property_page('alpha', 12)->'top_subjects_as_of' = 'null'::jsonb
           and public.get_panini_property_groups('alpha', 12)->'groups_as_of' = 'null'::jsonb, 'A3 with no stored read time');
select _assert(pg_temp.from_of('zeta') = 'none/none' and pg_temp.from_of('orphan') = 'none/none' and pg_temp.from_of('nope') = 'none/none',
  'A4 another publisher''s slug, a slug with no league row and an unknown slug answer NULL');
select _assert(jsonb_array_length(public.get_panini_property_page('alpha', 12)->'top_subjects') = 12
           and jsonb_array_length(public.get_panini_property_page('alpha', 1000)->'top_subjects') = 50
           and jsonb_array_length(public.get_panini_property_groups('alpha', 1000)->'groups') = 31, 'A5 the fixture is not trivial: 12 of 97 names by default, 50 at most, 31 teams');

-- ── B. First refresh ─────────────────────────────────────────────────────────────────────────────────
INSERT INTO r_t (k, r) VALUES ('b', public.refresh_panini_property_totals());
select _assert((select (r->>'ok')::boolean and (r->>'written')::int = (select count(*) from public.panini_property_totals) and (r->>'removed')::int = 0
                  and (r->>'leagues')::int = 4 from r_t where k = 'b'), 'B1 the refresh says ok, counts what it wrote, and read four leagues (alpha, beta, delta, orphan)');
select _assert((select count(distinct computed_at) = 1 and count(*) > 130 from public.panini_property_totals), 'B2 every row of the run carries one computed_at');
select _assert(not exists (select 1 from public.panini_property_totals where property_slug is null or property_slug = 'gamma' or name like 'Unfiled%'),
  'B3 a league with no card and a product under no league store nothing');
select _assert(not exists (select 1 from public.panini_property_totals where kind <> 'all' and (name = '' or name <> btrim(name))),
  'B4 no blank or padded name is stored');
select _assert((select editions = 900 from public.panini_property_totals where property_slug = 'alpha' and kind = 'all' and name = '')
           and (select editions = 20 from public.panini_property_totals where property_slug = 'delta' and kind = 'all'),
  'B5 the league row counts every card that has an editions row (delta: 20 of 30), blank names included');
UPDATE r_t SET n = public.fmv_reads() WHERE k = 'b';
INSERT INTO r_t (k, c) VALUES ('b2', (SELECT jsonb_build_object('p', public.get_panini_property_page('alpha', 50), 'g', public.get_panini_property_groups('alpha', 60),
                                                               'p2', public.get_panini_property_page('beta', 12), 'g2', public.get_panini_property_groups('delta', 12))));
select _assert(public.fmv_reads() = (select n from r_t where k = 'b'), 'B6 with young stored rows the per-card read is not run (no price row was handed out)');
select _assert((select c->'p'->>'top_subjects_from' = 'stored' and c->'g'->>'groups_from' = 'stored' and c->'p2'->>'top_subjects_from' = 'stored' and c->'g2'->>'groups_from' = 'stored'
                  and (c->'p'->>'top_subjects_as_of')::timestamptz = (select max(computed_at) from public.panini_property_totals)
                  and (c->'g'->>'groups_as_of')::timestamptz = (select max(computed_at) from public.panini_property_totals) from r_t where k = 'b2'),
  'B7 and the answer says stored, with the time the totals were read');
INSERT INTO r_t (k, c) VALUES ('b3', pg_temp.compare_all());
select _assert((select pg_temp.same(c) from r_t where k = 'b3'), 'B8 stored: every league at every limit answers as the replaced read');
select _assert(public.fmv_reads() > (select n from r_t where k = 'b'), 'B9 control: the replaced read does hand out price rows, so B6 could have failed');
select _assert(pg_temp.from_of('alpha') = 'stored/stored' and pg_temp.from_of('beta') = 'stored/stored' and pg_temp.from_of('delta') = 'stored/stored'
           and pg_temp.from_of('gamma') = 'live/live' and pg_temp.from_of('orphan') = 'none/none', 'B10 a league with no card is still answered by the per-card read; a slug with no league row still answers NULL');
select _assert(pg_temp.names('beta', 50) = 'B9,B10,B0,B1,B2,B3,B4,B5,B6,B7,B8',
  'B11 ties in summed price fall to the card count (B10 has 5), then the name; no priced card sorts last, by name');
select _assert(pg_temp.clubs('delta', 12) = 'Club Y,Club W,Club X,Club Z', 'B12 the same for teams (Club Y has 6 cards), and a team whose cards have no editions row is absent');
select _assert((select (g->>'editions_total')::int = 45 and (g->>'editions_named')::int = 0 and (g->>'groups_total')::int = 0 and g->'groups' = '[]'::jsonb
                  from (select public.get_panini_property_groups('beta', 12) g) x), 'B13 a league whose cards name no team: 45 cards, none named, no group');
select _assert((select (g->>'editions_total')::int = 20 and (g->>'editions_named')::int = 20 and (g->>'groups_total')::int = 4 from (select public.get_panini_property_groups('delta', 2) g) x)
           and pg_temp.clubs('delta', 2) = 'Club Y,Club W' and pg_temp.names('beta', 2) = 'B9,B10', 'B14 the counts are of the whole league, not of the rows the limit kept, and the limit keeps the rows the order puts first');

-- ── C. The cards change and no refresh has run: the stored rows answer ───────────────────────────────
INSERT INTO public.panini_editions (external_id, product_set_id, player_name, nation) VALUES ('a-late', 1, 'Late Arrival', 'Team Late');
INSERT INTO public.editions (collection_id, external_id) VALUES ('d1a0a7f5-609a-49f4-a1a7-4eaac55b020b'::uuid, 'a-late');
INSERT INTO public.fmv_t (edition_id, fmv_usd) SELECT id, 1000000 FROM public.editions WHERE external_id = 'a-late';
select _assert(pg_temp.names('alpha', 1) <> 'Late Arrival' and pg_temp.clubs('alpha', 1) <> 'Team Late'
           and (public.ref_get_panini_property_page('alpha', 1)->'top_subjects'->0->>'player_name') = 'Late Arrival',
  'C1 a card added since the refresh is not in the stored answer (it is in the per-card one)');
INSERT INTO r_t (k, r) VALUES ('c', public.refresh_panini_property_totals());
INSERT INTO r_t (k, c) VALUES ('c2', pg_temp.compare_all());
select _assert(pg_temp.names('alpha', 1) = 'Late Arrival' and pg_temp.clubs('alpha', 1) = 'Team Late' and (select pg_temp.same(c) from r_t where k = 'c2'),
  'C2 after the next refresh it is, and every league answers as the replaced read again');
select _assert((select (r->>'removed')::int = 0 and (r->>'written')::int = (select count(*) from public.panini_property_totals) from r_t where k = 'c')
           and (select count(distinct computed_at) = 1 from public.panini_property_totals), 'C3 a second refresh rewrites every row under one new time and removes none');

-- ── D. Stored rows three hours old or older: the per-card read answers ───────────────────────────────
UPDATE public.panini_property_totals SET computed_at = now() - interval '3 hours 1 second';
UPDATE public.panini_property_totals SET editions = 999999, fmv_total_usd = 999999 WHERE kind <> 'all';
INSERT INTO r_t (k, c) VALUES ('d', pg_temp.compare_all());
select _assert(pg_temp.from_of('alpha') = 'live/live' and pg_temp.from_of('delta') = 'live/live', 'D1 rows three hours old are not used');
select _assert((select pg_temp.same(c) from r_t where k = 'd'), 'D2 and what they say does not reach the answer');
UPDATE public.panini_property_totals SET computed_at = now() - interval '2 hours 59 minutes' WHERE property_slug = 'beta';
select _assert(pg_temp.from_of('beta') = 'stored/stored' and pg_temp.from_of('alpha') = 'live/live', 'D3 one league''s rows under three hours old are used for that league only');
select _assert((select (e->>'editions')::int = 999999 from (select public.get_panini_property_page('beta', 1)->'top_subjects'->0 e) x), 'D4 control: a stored row IS what a young league answers');
INSERT INTO r_t (k, r) VALUES ('d2', public.refresh_panini_property_totals());
INSERT INTO r_t (k, c) VALUES ('d3', pg_temp.compare_all());
select _assert((select pg_temp.same(c) from r_t where k = 'd3') and pg_temp.from_of('alpha') = 'stored/stored', 'D5 a refresh puts it right');

-- ── E. A renamed player, a product moved to another league, a league that lost every card ────────────
UPDATE public.panini_editions SET player_name = 'Renamed Five' WHERE btrim(player_name) = 'Player 5';
UPDATE public.panini_products SET property_slug = 'beta' WHERE set_id = 3;
DELETE FROM public.panini_editions WHERE external_id LIKE 'd-%';
UPDATE public.fmv_t SET fmv_usd = 77.777 WHERE edition_id = (SELECT id FROM public.editions WHERE external_id = 'b-5');
INSERT INTO r_t (k, r) VALUES ('e', public.refresh_panini_property_totals());
INSERT INTO r_t (k, c) VALUES ('e2', pg_temp.compare_all());
select _assert((select pg_temp.same(c) from r_t where k = 'e2'), 'E1 after the changes and a refresh: every league answers as the replaced read');
select _assert((select (r->>'ok')::boolean and (r->>'removed')::int > 0 and (r->>'leagues')::int = 3 from r_t where k = 'e'), 'E2 the refresh removed rows and read three leagues');
select _assert(not exists (select 1 from public.panini_property_totals where property_slug = 'delta')
           and not exists (select 1 from public.panini_property_totals where property_slug = 'alpha' and name = 'Player 5')
           and exists (select 1 from public.panini_property_totals where property_slug = 'alpha' and kind = 'subject' and name = 'Renamed Five'),
  'E3 the league with no card left and the old name are gone; the new name is stored');
select _assert(pg_temp.from_of('delta') = 'live/live' and (select (public.get_panini_property_groups('delta', 12)->>'editions_total')::int = 0),
  'E4 the emptied league is answered by the per-card read: no card, which is what it has');
select _assert((select editions > 45 from public.panini_property_totals where property_slug = 'beta' and kind = 'all')
           and (select count(*) > 0 from public.panini_property_totals where property_slug = 'beta' and kind = 'group'), 'E5 the moved product''s cards and teams count for its new league');
select _assert((select count(distinct computed_at) = 1 from public.panini_property_totals), 'E6 still one computed_at');

-- ── F. A refresh that fails leaves the stored rows as they were ──────────────────────────────────────
UPDATE r_t SET m = pg_temp.stored_md5() WHERE k = 'e';
UPDATE public.fmv_switch_t SET mode = 'raise';
INSERT INTO r_t (k, r) VALUES ('f1', public.refresh_panini_property_totals());
select _assert((select (r->>'ok')::boolean = false and (r->>'written')::int = 0 and r->>'error' like '%price read failed on purpose%' from r_t where k = 'f1')
           and pg_temp.stored_md5() = (select m from r_t where k = 'e'), 'F1 a read that raises: ok = false with the error, nothing stored changed');
UPDATE public.fmv_switch_t SET mode = 'stall';
SET LOCAL statement_timeout = '300ms';
INSERT INTO r_t (k, r) VALUES ('f2', public.refresh_panini_property_totals());
SET LOCAL statement_timeout = 0;
select _assert((select (r->>'ok')::boolean = false and r->>'sqlstate' = '57014' from r_t where k = 'f2')
           and pg_temp.stored_md5() = (select m from r_t where k = 'e'), 'F2 a statement-timeout kill (57014): ok = false, nothing stored changed');
UPDATE public.fmv_switch_t SET mode = 'ok';
CREATE TEMP TABLE keep_t AS SELECT * FROM public.panini_editions;
DELETE FROM public.panini_editions;
INSERT INTO r_t (k, r) VALUES ('f3', public.refresh_panini_property_totals());
select _assert((select (r->>'ok')::boolean = false and r->>'error' like '%no league totals were computed%' from r_t where k = 'f3')
           and pg_temp.stored_md5() = (select m from r_t where k = 'e') and (select count(*) > 100 from public.panini_property_totals),
  'F3 a read that finds no card in any league: ok = false, and the stored rows are NOT emptied');
INSERT INTO public.panini_editions SELECT * FROM keep_t;
INSERT INTO r_t (k, r) VALUES ('f4', public.refresh_panini_property_totals());
INSERT INTO r_t (k, c) VALUES ('f5', pg_temp.compare_all());
select _assert((select (r->>'ok')::boolean from r_t where k = 'f4') and (select pg_temp.same(c) from r_t where k = 'f5'), 'F4 the next good refresh answers as the replaced read');

-- ── G. Who can reach it ──────────────────────────────────────────────────────────────────────────────
select _assert((select relrowsecurity from pg_class where oid = 'public.panini_property_totals'::regclass)
           and not has_table_privilege('anon', 'public.panini_property_totals', 'SELECT')
           and not has_table_privilege('authenticated', 'public.panini_property_totals', 'SELECT')
           and has_table_privilege('service_role', 'public.panini_property_totals', 'SELECT')
           and not has_table_privilege('service_role', 'public.panini_property_totals', 'INSERT'),
  'G1 row level security is on; anon and authenticated cannot read the table; the service role reads and does not write');
select _assert(not has_function_privilege('anon', 'public.refresh_panini_property_totals()', 'EXECUTE')
           and not has_function_privilege('authenticated', 'public.refresh_panini_property_totals()', 'EXECUTE')
           and not has_function_privilege('service_role', 'public.refresh_panini_property_totals()', 'EXECUTE'),
  'G2 anon, authenticated and the service role cannot run the refresh');
select _assert((select prosecdef and proconfig @> array['search_path=public, pg_temp'] from pg_proc where oid = 'public.refresh_panini_property_totals()'::regprocedure),
  'G3 the refresh is security definer with a fixed search path');
SET LOCAL ROLE service_role;
select _assert(public.get_panini_property_page('alpha', 12)->>'top_subjects_from' = 'stored'
           and public.get_panini_property_groups('alpha', 12)->>'groups_from' = 'stored', 'G4 the service role is answered from the stored rows');
RESET ROLE;

DO $$ BEGIN RAISE NOTICE '✓ panini_property_totals: all assertions passed'; END $$;

ROLLBACK;
