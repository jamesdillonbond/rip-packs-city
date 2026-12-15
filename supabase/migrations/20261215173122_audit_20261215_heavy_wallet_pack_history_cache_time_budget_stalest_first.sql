-- audit_20261215_heavy_wallet_pack_history_cache_time_budget_stalest_first
--
-- 2026-12-15 (PT, ~9:40 AM; Claude Code cloud, autonomous pass; Trevor: "Keep going").
--
-- WHY: jobid 1033 (`rpc-heavy-wallet-pack-history-cache`, cron_heavy, 600 s from the role) was killed at 600 s in
-- two of its first six scheduled runs (10:23 PM PT 12-14, 2:23 AM PT 12-15; `WITH buy_src` inside
-- get_wallet_pack_history), while the other runs took 141-296 s. The 2:23 AM kill was in a quiet window
-- (2 failures of 551 pg_cron runs 2:15-2:35 AM PT). A kill writes no pipeline_runs row and refreshes nothing.
-- refresh_heavy_wallet_pack_history_cache() had no time budget and always walked its views in the same fixed order,
-- so a slow tick could spend the whole 600 s and keep losing on the same keys.
--
-- WHAT (md5-asserted splice, base cc960ba76af9acb84311237d8831bc4e):
--   1. A 420 s run budget: once the run is past it, the remaining keys are SKIPPED (counted), not started, so a run
--      ends inside the role's 600 s and records itself. Every wallet is still visited (the outer loop is cheap), so
--      v_heavy stays complete and the end-of-run DELETE never removes a heavy wallet's rows because it was skipped.
--   2. Keys are walked STALEST FIRST (wallet_pack_history_cache.computed_at ASC NULLS FIRST, the column this job
--      writes), so a skipped key is first in line next tick instead of losing every time.
--   3. pipeline_runs.extra and the return value carry stopped_early / skipped / budget_s. `ok` still means "no key
--      failed" (stopping on budget is planned, like weekly-wmc-prune's stopped_early).
-- ACLs: CREATE OR REPLACE keeps them (postgres, service_role, cron_heavy; anon/authenticated none) — asserted.
-- anon-exec: not granted — ops-only pg_cron job; CREATE OR REPLACE keeps its ACL (no anon/authenticated), asserted below (refresh_heavy_wallet_pack_history_cache)
--
-- Live body after: prosrc md5 5de9209f9cfcc52be248cbbe95ec16c1.
-- REVERT: re-run this DO block with the five replacements inverted (restores prosrc md5
--   cc960ba76af9acb84311237d8831bc4e).

DO $mig$
DECLARE
  v_src text; v_new text;
  a1 constant text := E'  v_heavy text[] := ''{}'';\nBEGIN';
  n1 constant text := E'  v_heavy text[] := ''{}'';\n'
    || E'  -- 2026-12-15: a run budget under the role''s 600 s (two of the first six runs were killed at 600 s).\n'
    || E'  v_budget_s constant int := 420;\n'
    || E'  v_stopped_early boolean := false;\n'
    || E'  v_skipped int := 0;\nBEGIN';
  a2 constant text := E'    FOR k IN\n      -- the binder';
  n2 constant text := E'    FOR k IN\n      SELECT q.coll, q.status, q.lim FROM (\n      -- the binder';
  a3 constant text := E'      SELECT NULL, ''ripped'', 50\n    LOOP\n';
  n3 constant text := E'      SELECT NULL, ''ripped'', 50\n'
    || E'      ) q\n'
    || E'      -- stalest first: a key skipped on budget (or failed) is first in line next tick\n'
    || E'      LEFT JOIN public.wallet_pack_history_cache hc\n'
    || E'        ON hc.wallet = w.wallet\n'
    || E'       AND hc.cache_key = public.wallet_pack_history_cache_key(q.coll, q.status, q.lim, 0, NULL, NULL, NULL, NULL)\n'
    || E'      ORDER BY hc.computed_at ASC NULLS FIRST\n'
    || E'    LOOP\n'
    || E'      IF extract(epoch FROM clock_timestamp() - v_started) > v_budget_s THEN\n'
    || E'        v_stopped_early := true;\n'
    || E'        v_skipped := v_skipped + 1;\n'
    || E'        CONTINUE;\n'
    || E'      END IF;\n';
  a4 constant text := E'''slowest_ms'', v_slowest_ms, ''min_packs'', p_min_packs));';
  n4 constant text := E'''slowest_ms'', v_slowest_ms, ''min_packs'', p_min_packs,\n'
    || E'                             ''stopped_early'', v_stopped_early, ''skipped'', v_skipped, ''budget_s'', v_budget_s));';
  a5 constant text := E'''slowest_ms'', v_slowest_ms, ''first_error'', v_first_error);';
  n5 constant text := E'''slowest_ms'', v_slowest_ms, ''first_error'', v_first_error,\n'
    || E'                            ''stopped_early'', v_stopped_early, ''skipped'', v_skipped);';
  a text; i int;
  anchors text[] := ARRAY[a1, a2, a3, a4, a5];
BEGIN
  SELECT p.prosrc INTO v_src FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'refresh_heavy_wallet_pack_history_cache';
  IF v_src IS NULL THEN RAISE EXCEPTION 'refresh_heavy_wallet_pack_history_cache() not found'; END IF;
  IF md5(v_src) <> 'cc960ba76af9acb84311237d8831bc4e' THEN
    RAISE EXCEPTION 'base drifted: prosrc md5 % is not the body this splice was written against', md5(v_src);
  END IF;
  FOR i IN 1 .. array_length(anchors, 1) LOOP
    a := anchors[i];
    IF (length(v_src) - length(replace(v_src, a, ''))) / length(a) <> 1 THEN
      RAISE EXCEPTION 'anchor % is not unique', i;
    END IF;
  END LOOP;
  v_new := replace(replace(replace(replace(replace(v_src, a1, n1), a2, n2), a3, n3), a4, n4), a5, n5);
  IF position('v_budget_s constant int := 420' in v_new) = 0
     OR position('ORDER BY hc.computed_at ASC NULLS FIRST' in v_new) = 0
     OR position('''stopped_early'', v_stopped_early, ''skipped'', v_skipped, ''budget_s''' in v_new) = 0 THEN
    RAISE EXCEPTION 'transform did not land';
  END IF;
  EXECUTE format(
    'CREATE OR REPLACE FUNCTION public.refresh_heavy_wallet_pack_history_cache(p_min_packs integer DEFAULT 10000) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $f$%s$f$',
    v_new);
END
$mig$;

DO $mig$
BEGIN
  IF has_function_privilege('anon', 'public.refresh_heavy_wallet_pack_history_cache(integer)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.refresh_heavy_wallet_pack_history_cache(integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon/authenticated EXECUTE leaked';
  END IF;
  IF NOT has_function_privilege('cron_heavy', 'public.refresh_heavy_wallet_pack_history_cache(integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'cron_heavy lost EXECUTE';
  END IF;
  IF jsonb_array_length(public.check_when_others_timeout_blind()) <> 0 THEN
    RAISE EXCEPTION 'R118 check is no longer 0';
  END IF;
END
$mig$;
