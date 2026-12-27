-- audit_20261227_panini_league_page_reads_stored_totals
--
-- 2026-12-27 (Claude Code cloud, evening-audit thread; queue item 43, database half; Trevor 12-27
-- ~11:32 AM PT: "Take care of all of this"). Written about 12:15 PM PT.
--
-- APPLIED 2026-12-27 12:35:10 PM PT, recorded as version 20261227203510. Read back the same minute:
--   the three function bodies live are the three in this file (lengths 3,494 / 5,758 / 3,052, same
--   whitespace-normalised md5); the first refresh wrote 8,702 rows in 0.7 s (17 leagues, 7,817 players or
--   subjects, 868 teams), one read time for all; job 1089 at minute 35 as postgres; the watch row is in.
--   All 17 leagues answer from the stored rows, and for all 17 both lists equal a fresh per-card
--   computation (825 player rows at limit 50, 530 team rows at limit 60; one snapshot, 12:36 PM).
--   Six reads (the NFL, NBA and World Cup pages, both reads each): 3,403 blocks in all, 23 ms, every
--   block in memory. That is about 570 blocks a read where the two were 113,563 and 79,300.
--   NOT read yet when this was written: the job's first run on its own schedule (1:35 PM PT).
--   service_role holds this project's default table privileges on the new table as on every other
--   (the GRANT below adds nothing to them); the route code only reads it.
--
-- WHAT WAS MEASURED (all times PT)
--   A Panini league or brand page (/panini-blockchain/property/<slug>) makes two reads. Each joins every
--   card of ONE league to its editions row and its price, one card at a time, to list the dozen
--   players and teams with the highest summed price. pg_stat_statements at about 12:03 PM 12-27, since the
--   08-11 reset:
--     get_panini_property_page    2,096 calls, mean 1.1 s, worst 26.5 s, 113,563 blocks a call
--     get_panini_property_groups  1,934 calls, mean 0.8 s, worst 14.6 s,  79,300 blocks a call
--   The readers' bound is 8 s. The code half of item 43 (12-26, c5baea78e) keeps the last answer for a
--   visitor; this is the cost behind it.
--   The same join over EVERY league at once, as three hash joins over the whole tables: 16,553 blocks
--   and 0.46 s with the pages in memory (EXPLAIN ANALYZE, about 12:01 PM; 78,144 cards, 8,702 result rows:
--   7,817 players or subjects, 868 teams, 17 leagues).
--
-- WHAT THIS CHANGES
--   panini_property_totals              NEW table: per league, one row a player or subject, one a team,
--                                       and one for the league (its card count). About 8,700 rows.
--   refresh_panini_property_totals()    NEW: the whole-estate pass above, stored. Written first, then
--                                       only what the run did not write is removed. A read that fails,
--                                       is killed, or finds no card anywhere leaves the stored rows as
--                                       they were and says ok = false.
--   rpc-panini-property-totals          NEW pg_cron job, minute 35 of every hour (the quietest minute
--                                       between :26 and :39 over the last 24 h: 1,199 job-seconds;
--                                       the product rollup these pages also read runs at :28).
--   pipeline_cadence_watchlist row      so a refresh that stops is reported.
--   get_panini_property_page            REPLACED: "top_subjects" comes from the stored rows when the
--   get_panini_property_groups          league's own row is under THREE HOURS old; otherwise from the
--                                       per-card read, exactly as before. Two keys are added to each
--                                       answer: which of the two answered, and when the stored rows
--                                       were read. The readers in lib/panini/properties.ts take the
--                                       keys they know and ignore the rest.
--
-- WHAT A READER SEES: the same players, teams, counts and sums, at most about an hour behind the
-- per-card read (three hours if the job is failing, after which the per-card read answers again).
-- The rest of the page already comes from an hourly rollup (panini_product_rollup).
--
-- EQUAL TO WHAT IT REPLACES: on production, one snapshot, 12:13 and 12:14 PM PT 12-27: the stored
-- shape gave the same "top_subjects" as get_panini_property_page(slug, 50) for 17 of 17 leagues (825
-- rows) and the same whole answer as get_panini_property_groups(slug, 60) for 17 of 17 (530 team rows).
-- supabase/tests/panini_property_totals.sql keeps both replaced bodies and compares every league at
-- eleven limits in seven states; 37 of 38 planted defects fail it (the one that does not changes nothing
-- that can be observed: it drops a sort key from a list the query before it has already put in order).
--
-- anon-exec: revoked (refresh_panini_property_totals) — new function; revoked FROM PUBLIC, anon, authenticated in one statement below. pg_cron calls it as postgres.
-- anon-exec: unchanged (get_panini_property_page) — CREATE OR REPLACE of an existing fn; ACL preserved, read 12-27: has_function_privilege anon=false, authenticated=false, service_role=true.
-- anon-exec: unchanged (get_panini_property_groups) — CREATE OR REPLACE of an existing fn; ACL preserved, read 12-27: has_function_privilege anon=false, authenticated=false, service_role=true.
-- The table has row level security on and no policy, and is granted to service_role only (the two
-- reads run as the caller, and only service_role and postgres may call them). service_role has
-- BYPASSRLS. A reader without it would see no stored row and be answered by the per-card read.
--
-- Revert (one transaction):
--   SELECT cron.unschedule('rpc-panini-property-totals');
--   DELETE FROM public.pipeline_cadence_watchlist WHERE pipeline = 'panini-property-totals';
--   re-run the CREATE OR REPLACE FUNCTION public.get_panini_property_page block of
--     supabase/migrations/20261127155238_audit_20261127_panini_property_page_reads_product_ids_once.sql
--   and the CREATE OR REPLACE FUNCTION public.get_panini_property_groups block of
--     supabase/migrations/20261126214413_audit_20261126_property_groups_and_owner_splits.sql, then:
--   DROP FUNCTION public.refresh_panini_property_totals();
--   DROP TABLE public.panini_property_totals;

SET LOCAL lock_timeout = '3s';

-- Guard: refuses to run unless the two reads are the bodies this file replaces (read 12:14 PM PT
-- 12-27) and none of the new objects exist.
DO $guard$
BEGIN
  IF (SELECT md5(trim(regexp_replace(prosrc, '\s+', ' ', 'g'))) FROM pg_proc
       WHERE oid = 'public.get_panini_property_page(text, integer)'::regprocedure) <> '0e999ee68db7adac8b3dd44c02de834a' THEN
    RAISE EXCEPTION 'get_panini_property_page changed since 20261127155238: re-read it before applying';
  END IF;
  IF (SELECT md5(trim(regexp_replace(prosrc, '\s+', ' ', 'g'))) FROM pg_proc
       WHERE oid = 'public.get_panini_property_groups(text, integer)'::regprocedure) <> '7b03d9cbca00b6068ca835ff7a1b5263' THEN
    RAISE EXCEPTION 'get_panini_property_groups changed since 20261126214413: re-read it before applying';
  END IF;
  IF to_regclass('public.panini_property_totals') IS NOT NULL
     OR to_regprocedure('public.refresh_panini_property_totals()') IS NOT NULL
     OR EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'rpc-panini-property-totals') THEN
    RAISE EXCEPTION 'the stored league totals already exist';
  END IF;
END
$guard$;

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

-- The first refresh, here, so the two reads below answer from stored rows from their first call.
-- A refresh that does not say ok undoes this whole file.
DO $seed$
DECLARE r jsonb;
BEGIN
  r := public.refresh_panini_property_totals();
  IF (r->>'ok')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'the first refresh did not succeed: %', r;
  END IF;
  PERFORM public.log_pipeline_run('panini-property-totals', now(), 1, (r->>'written')::int, 0, true, NULL, NULL, NULL, NULL,
                                  r || jsonb_build_object('via', 'migration'));
END
$seed$;

SELECT cron.schedule('rpc-panini-property-totals', '35 * * * *',
  $c$SELECT public.log_pipeline_run('panini-property-totals', now(), 1, (x.r->>'written')::int, 0, (x.r->>'ok')::boolean, x.r->>'error', NULL, NULL, NULL, x.r || jsonb_build_object('via', 'pg_cron')) FROM (SELECT public.refresh_panini_property_totals() AS r) x$c$);

INSERT INTO public.pipeline_cadence_watchlist (pipeline, max_silent_minutes, severity, notes, is_active, max_minutes_without_success)
SELECT 'panini-property-totals', 150, 'info',
       'pg_cron rpc-panini-property-totals (minute 35, hourly) since 2026-12-27. Stores each Panini league''s per-player and per-team card counts and summed prices so the league page does not join every card of the league on each read. If it stops, the pages still answer: get_panini_property_page and get_panini_property_groups fall back to the per-card read once the stored rows are three hours old, at about 113,000 and 79,000 blocks a call.',
       true, 180
 WHERE NOT EXISTS (SELECT 1 FROM public.pipeline_cadence_watchlist k WHERE k.pipeline = 'panini-property-totals');

-- The two reads, LAST. Same signatures, defaults, language, volatility and settings as today.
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

-- Post-conditions.
DO $post$
DECLARE
  p jsonb := public.get_panini_property_page('nba', 12);
  g jsonb := public.get_panini_property_groups('nba', 12);
BEGIN
  IF p->>'top_subjects_from' IS DISTINCT FROM 'stored' OR g->>'groups_from' IS DISTINCT FROM 'stored' THEN
    RAISE EXCEPTION 'the NBA page is not answered from the stored rows: % / %', p->>'top_subjects_from', g->>'groups_from';
  END IF;
  IF jsonb_array_length(p->'top_subjects') <> 12 OR jsonb_array_length(g->'groups') <> 12 THEN
    RAISE EXCEPTION 'the NBA page does not list twelve players and twelve teams';
  END IF;
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-panini-property-totals' AND schedule = '35 * * * *' AND active) <> 1 THEN
    RAISE EXCEPTION 'the refresh job did not land exactly once';
  END IF;
  IF has_function_privilege('anon', 'public.refresh_panini_property_totals()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.refresh_panini_property_totals()', 'EXECUTE')
     OR has_table_privilege('anon', 'public.panini_property_totals', 'SELECT')
     OR has_table_privilege('authenticated', 'public.panini_property_totals', 'SELECT')
     OR has_function_privilege('anon', 'public.get_panini_property_page(text, integer)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.get_panini_property_page(text, integer)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.get_panini_property_groups(text, integer)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.get_panini_property_groups(text, integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon or authenticated can reach the league totals';
  END IF;
  IF NOT has_function_privilege('service_role', 'public.get_panini_property_page(text, integer)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.get_panini_property_groups(text, integer)', 'EXECUTE')
     OR NOT has_table_privilege('service_role', 'public.panini_property_totals', 'SELECT') THEN
    RAISE EXCEPTION 'the service role lost a read';
  END IF;
END
$post$;
