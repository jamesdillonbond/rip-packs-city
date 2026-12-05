-- DB invariant: public.rpc_wmc_selfheal_recent(p_days) — the daily wallet-cache label heal (pg_cron 726,
-- 2:31 AM PT, `SELECT public.rpc_wmc_selfheal_recent(3)`), logged as pipeline `wmc-metadata-selfheal`.
--
-- Pins:
--   * a NULL tier / player_name / set_name / mint_count / team_name is FILLED from the row's edition; a set
--     label is never rewritten; player_name falls back to the edition's team_name;
--   * Candy rows are skipped (candy_wmc_label_fill_step owns them), and so are rows older than the window;
--   * a row the edition cannot fill is never written (no COALESCE no-op write) and never counted;
--   * the work is READ once and WRITTEN in 100-row chunks (the 80 s budget is not exercised here): 250 rows
--     heal in one call and the run logs rows_found 250, rows_written 250, ok, extra.left 0 (2026-12-05);
--   * a statement_timeout kill in a LATER chunk keeps the earlier chunks, returns their count instead of
--     raising, and logs ok=false with the cancel text, rows_written = rows kept and extra.left = ids not
--     reached; the next call heals the rest;
--   * any other error in a chunk is also caught and logged ok=false (the R118 catch, as before).
--
-- The function DDL below is a VERBATIM copy of the committed migration
-- (supabase/migrations/20261205170759_audit_20261205_wmc_selfheal_recent_chunked.sql).
-- __tests__/db-invariants-drift-guard.test.ts fails CI if this copy drifts from it.
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE TABLE public.wallet_moments_cache (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), collection_id uuid, edition_key text, created_at timestamptz DEFAULT now(),
  tier text, player_name text, set_name text, mint_count int, team_name text, moment_id text);
CREATE TABLE public.editions (
  collection_id uuid, external_id text, tier text, player_name text, team_name text, set_name text, circulation_count int);
CREATE TABLE public.pipeline_runs (
  id bigserial PRIMARY KEY, pipeline text, collection_slug text, started_at timestamptz,
  finished_at timestamptz, rows_found int, rows_written int, rows_skipped int,
  cursor_before text, cursor_after text, ok boolean, error text, extra jsonb);
CREATE FUNCTION public.log_pipeline_run(
  p_pipeline text, p_started_at timestamptz, p_rows_found int DEFAULT 0, p_rows_written int DEFAULT 0,
  p_rows_skipped int DEFAULT 0, p_ok boolean DEFAULT true, p_error text DEFAULT NULL,
  p_collection_slug text DEFAULT NULL, p_cursor_before text DEFAULT NULL, p_cursor_after text DEFAULT NULL,
  p_extra jsonb DEFAULT NULL) RETURNS bigint LANGUAGE sql AS
'INSERT INTO pipeline_runs (pipeline, collection_slug, started_at, finished_at, rows_found, rows_written,
   rows_skipped, cursor_before, cursor_after, ok, error, extra)
 VALUES (p_pipeline, p_collection_slug, p_started_at, clock_timestamp(), p_rows_found, p_rows_written,
   p_rows_skipped, p_cursor_before, p_cursor_after, p_ok, p_error, p_extra) RETURNING id';

-- >>> BEGIN verbatim rpc_wmc_selfheal_recent (keep byte-identical to the migration) >>>
CREATE OR REPLACE FUNCTION public.rpc_wmc_selfheal_recent(p_days integer DEFAULT 14)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET statement_timeout TO '110s'
AS $function$
DECLARE
  v_started timestamptz := clock_timestamp();
  v_healed  int := 0;
  v_ok      boolean := true;
  v_err     text := NULL;
  v_ids     uuid[];
  v_i       int := 1;
  v_n       int;
  v_left    int := 0;
BEGIN
  -- 2026-12-05: READ the fillable ids once, then WRITE them in 100-row chunks, starting no chunk after 80 s.
  --   The one-statement UPDATE was killed at the 120 s pg_cron cap on 12-04 and 12-05 (2:31 AM PT) and wrote
  --   0 both times, so the backlog only grew: 140 rows healed in 57.7 s on 12-03 (~0.4 s per non-HOT wmc
  --   write among the 2:31 AM writers), 508 fillable by 12-05 9 AM PT. The READ is cheap (1.8 s / 271 k
  --   buffers for those 508, measured 12-05). A slow night now heals part of the backlog instead of none;
  --   ids not reached are logged as extra.left and stay in the 3-day window for the next night. Each chunk
  --   UPDATE repeats the full fill rule, so a row another writer filled since the read is not rewritten.
  --   After a caught error nothing runs but the log and the RETURN (R118). The fill rule is unchanged.
  BEGIN
    SELECT array_agg(wmc.id ORDER BY wmc.id) INTO v_ids
      FROM public.wallet_moments_cache wmc
      JOIN public.editions e
        ON e.collection_id = wmc.collection_id
       AND e.external_id   = wmc.edition_key
     -- 2026-11-09: Candy belongs to candy_wmc_label_fill_step (same rule, row-budgeted).
     WHERE e.collection_id <> '209ade70-32c5-4470-bc7c-4793d660f713'::uuid
       AND wmc.edition_key IS NOT NULL
       AND wmc.created_at > now() - make_interval(days => GREATEST(p_days, 1))
       AND (wmc.tier IS NULL OR wmc.player_name IS NULL OR wmc.set_name IS NULL
            OR wmc.mint_count IS NULL OR wmc.team_name IS NULL)
       -- 2026-11-09: only a row the edition can actually FILL — never a COALESCE no-op write.
       AND (  (wmc.tier IS NULL AND e.tier IS NOT NULL)
           OR (wmc.player_name IS NULL AND COALESCE(e.player_name, e.team_name) IS NOT NULL)
           OR (wmc.set_name IS NULL AND e.set_name IS NOT NULL)
           OR (wmc.mint_count IS NULL AND e.circulation_count IS NOT NULL)
           OR (wmc.team_name IS NULL AND e.team_name IS NOT NULL));
  EXCEPTION WHEN query_canceled OR OTHERS THEN
    v_ok := false; v_err := SQLERRM;
  END;

  WHILE v_ok AND v_ids IS NOT NULL AND v_i <= cardinality(v_ids) LOOP
    IF clock_timestamp() - v_started > interval '80 seconds' THEN
      v_left := cardinality(v_ids) - v_i + 1;
      EXIT;
    END IF;
    BEGIN
      UPDATE public.wallet_moments_cache wmc
         SET tier        = COALESCE(wmc.tier,        e.tier::text),
             player_name = COALESCE(wmc.player_name, e.player_name, e.team_name),
             set_name    = COALESCE(wmc.set_name,    e.set_name),
             mint_count  = COALESCE(wmc.mint_count,  e.circulation_count),
             team_name   = COALESCE(wmc.team_name,   e.team_name)
        FROM public.editions e
       WHERE wmc.id = ANY (v_ids[v_i : v_i + 99])
         AND e.collection_id = wmc.collection_id
         AND e.external_id   = wmc.edition_key
         AND e.collection_id <> '209ade70-32c5-4470-bc7c-4793d660f713'::uuid
         AND (  (wmc.tier IS NULL AND e.tier IS NOT NULL)
             OR (wmc.player_name IS NULL AND COALESCE(e.player_name, e.team_name) IS NOT NULL)
             OR (wmc.set_name IS NULL AND e.set_name IS NOT NULL)
             OR (wmc.mint_count IS NULL AND e.circulation_count IS NOT NULL)
             OR (wmc.team_name IS NULL AND e.team_name IS NOT NULL));
      GET DIAGNOSTICS v_n = ROW_COUNT;
      v_healed := v_healed + v_n;
    EXCEPTION WHEN query_canceled OR OTHERS THEN
      v_ok := false; v_err := SQLERRM;
      v_left := cardinality(v_ids) - v_i + 1;
    END;
    v_i := v_i + 100;
  END LOOP;

  PERFORM public.log_pipeline_run(
    'wmc-metadata-selfheal',
    v_started, COALESCE(cardinality(v_ids), 0), v_healed, 0, v_ok, v_err, NULL, NULL, NULL,
    jsonb_build_object('scope', 'recent_' || GREATEST(p_days,1) || 'd',
                       'left', v_left,
                       'elapsed_ms', round(extract(epoch FROM clock_timestamp() - v_started) * 1000))
  );
  RETURN v_healed;
END;
$function$;
-- <<< END verbatim rpc_wmc_selfheal_recent <<<

\set ts    '''95f28a17-224a-4025-96ad-adf8a4c63bfd'''
\set candy '''209ade70-32c5-4470-bc7c-4793d660f713'''

INSERT INTO public.editions VALUES
  (:ts::uuid,    'E1', 'COMMON', 'LeBron James', 'Lakers',  'Base Set', 15000),
  (:ts::uuid,    'E2', 'RARE',   NULL,           'Celtics', 'Metallic', 99),     -- no player: falls back to team
  (:ts::uuid,    'E3', NULL,     NULL,           NULL,      NULL,       NULL),   -- can fill nothing
  (:candy::uuid, 'C1', 'BASE',   'Aaron Judge',  'Yankees', 'Series 1', 500);

INSERT INTO public.wallet_moments_cache (collection_id, edition_key, moment_id, tier, player_name, set_name, mint_count, team_name, created_at) VALUES
  (:ts::uuid,    'E1', 'fill',   NULL,   NULL,      NULL,       NULL, NULL,      now()),
  (:ts::uuid,    'E1', 'keep',   'MINE', 'My Name', NULL,       NULL, 'My Team', now()),
  (:ts::uuid,    'E2', 'team',   NULL,   NULL,      'Metallic', 99,   'Celtics', now()),
  (:ts::uuid,    'E3', 'nofill', NULL,   NULL,      NULL,       NULL, NULL,      now()),
  (:ts::uuid,    'E1', 'old',    NULL,   NULL,      NULL,       NULL, NULL,      now() - interval '10 days'),
  (:candy::uuid, 'C1', 'candy',  NULL,   NULL,      NULL,       NULL, NULL,      now());

SELECT _assert_eq(public.rpc_wmc_selfheal_recent(3)::text, '3', 'three rows the edition can fill: fill, keep (set_name/mint_count), team');
SELECT _assert_eq((SELECT tier || '|' || player_name || '|' || set_name || '|' || mint_count || '|' || team_name FROM public.wallet_moments_cache WHERE moment_id='fill'),
  'COMMON|LeBron James|Base Set|15000|Lakers', 'every NULL label filled from the edition');
SELECT _assert_eq((SELECT tier || '|' || player_name || '|' || set_name || '|' || team_name FROM public.wallet_moments_cache WHERE moment_id='keep'),
  'MINE|My Name|Base Set|My Team', 'a set label is never rewritten; only the NULL ones fill');
SELECT _assert_eq((SELECT player_name || '|' || tier FROM public.wallet_moments_cache WHERE moment_id='team'), 'Celtics|RARE', 'player_name falls back to the edition''s team_name');
SELECT _assert((SELECT tier IS NULL AND player_name IS NULL FROM public.wallet_moments_cache WHERE moment_id='old'), 'a row older than the window is untouched');
SELECT _assert((SELECT tier IS NULL AND player_name IS NULL FROM public.wallet_moments_cache WHERE moment_id='candy'), 'a Candy row is untouched (candy_wmc_label_fill_step owns it)');
SELECT _assert_eq(
  (SELECT ok::text || '|' || rows_found || '|' || rows_written || '|' || (extra->>'left') || '|' || (extra->>'scope') FROM public.pipeline_runs ORDER BY id DESC LIMIT 1),
  'true|3|3|0|recent_3d', 'a clean run logs ok, 3 found, 3 written, none left');
SELECT _assert_eq(public.rpc_wmc_selfheal_recent(3)::text, '0', 'idempotent: the unfillable row is never written or counted');
SELECT _assert_eq((SELECT rows_found::text FROM public.pipeline_runs ORDER BY id DESC LIMIT 1), '0', 'the unfillable row is not even found');

-- CHUNKS: 250 fillable rows heal in one call (3 chunks of <= 100).
INSERT INTO public.wallet_moments_cache (collection_id, edition_key, moment_id)
  SELECT :ts::uuid, 'E1', 'bulk-' || g FROM generate_series(1, 250) g;
SELECT _assert_eq(public.rpc_wmc_selfheal_recent(3)::text, '250', 'chunks heal the whole backlog in one call');
SELECT _assert_eq((SELECT rows_found || '|' || rows_written || '|' || (extra->>'left') FROM public.pipeline_runs ORDER BY id DESC LIMIT 1),
  '250|250|0', '250 found, 250 written, none left');

-- A KILL IN CHUNK 2 keeps chunk 1. 250 new rows; a trigger lets 100 updates through and sleeps on the 101st.
INSERT INTO public.wallet_moments_cache (collection_id, edition_key, moment_id)
  SELECT :ts::uuid, 'E1', 'k-' || g FROM generate_series(1, 250) g;
CREATE SEQUENCE _ctr;
CREATE FUNCTION _slow_after_100() RETURNS trigger LANGUAGE plpgsql AS $sa$
BEGIN
  IF nextval('_ctr') > 100 THEN PERFORM pg_sleep(10); END IF;
  RETURN NEW;
END $sa$;
CREATE TRIGGER _slow_after_100 BEFORE UPDATE ON public.wallet_moments_cache
  FOR EACH ROW EXECUTE FUNCTION _slow_after_100();
SET LOCAL statement_timeout = '2500ms';
CREATE TEMP TABLE _killed AS SELECT public.rpc_wmc_selfheal_recent(3) AS n;
SET LOCAL statement_timeout = 0;
DROP TRIGGER _slow_after_100 ON public.wallet_moments_cache;
SELECT _assert_eq((SELECT n::text FROM _killed), '100', 'a kill in chunk 2: the call returns chunk 1''s 100 rows instead of raising');
SELECT _assert_eq((SELECT count(*)::text FROM public.wallet_moments_cache WHERE moment_id LIKE 'k-%' AND tier = 'COMMON'), '100', 'a kill in chunk 2: chunk 1''s rows stay filled');
SELECT _assert_eq(
  (SELECT ok::text || '|' || rows_found || '|' || rows_written || '|' || (extra->>'left') FROM public.pipeline_runs ORDER BY id DESC LIMIT 1),
  'false|250|100|150', 'a kill in chunk 2: logged failed, 250 found, 100 written, 150 not reached');
SELECT _assert((SELECT error LIKE '%statement timeout%' FROM public.pipeline_runs ORDER BY id DESC LIMIT 1), 'the cancel text is recorded');
SELECT _assert_eq(public.rpc_wmc_selfheal_recent(3)::text, '150', 'the next call heals the 150 left');

-- ANY OTHER ERROR in a chunk is caught and logged too (the R118 catch, unchanged).
INSERT INTO public.wallet_moments_cache (collection_id, edition_key, moment_id) VALUES (:ts::uuid, 'E1', 'boom');
CREATE FUNCTION _boom() RETURNS trigger LANGUAGE plpgsql AS $bm$
BEGIN
  RAISE EXCEPTION 'boom' USING ERRCODE = '23514';
END $bm$;
CREATE TRIGGER _boom BEFORE UPDATE ON public.wallet_moments_cache FOR EACH ROW EXECUTE FUNCTION _boom();
SELECT _assert_eq(public.rpc_wmc_selfheal_recent(3)::text, '0', 'another error: caught, 0 healed');
DROP TRIGGER _boom ON public.wallet_moments_cache;
SELECT _assert_eq((SELECT ok::text || '|' || error FROM public.pipeline_runs ORDER BY id DESC LIMIT 1), 'false|boom', 'another error: logged ok=false with its text');

SELECT '✓ rpc_wmc_selfheal_recent: all assertions passed' AS result;

ROLLBACK;
