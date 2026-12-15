-- audit_20261214_r118_check_classifies_two_per_wallet_loops
--
-- 2026-12-14 (PT, ~10:25 PM; Claude Code cloud, autonomous pass).
--
-- WHY: check_when_others_timeout_blind() read 2 at 10:00 PM PT 12-14 (0 is healthy). Both are functions shipped
-- this evening, and both handlers are the classified swallow-and-continue shape, not a record-and-exit handler:
--   * match_saved_wallet_reconstructed_rips (20261215045317): its one WHEN OTHERS wraps ONE wallet's
--     match_wallet_reconstructed_rips() inside the per-wallet FOR loop; it counts the failure, keeps the first error
--     and CONTINUEs. The run's pipeline_runs row is written after the loop, outside any handler.
--   * refresh_heavy_wallet_pack_history_cache (20261215055359, another session's, applied ~9:53 PM PT): its one
--     WHEN OTHERS wraps ONE (wallet, view) get_wallet_pack_history read + cache upsert inside the nested loop; same
--     count-and-continue shape, pipeline_runs written after the loop.
-- Catching a 57014 in either handler would let the remaining wallets run with the statement timer disarmed (it is
-- not re-armed after a catch) — a kill must end the run. So each goes on the exclusion list, as the check's own
-- detail text prescribes, rather than to `WHEN query_canceled OR OTHERS`.
-- A kill of either job therefore writes no pipeline_runs row; it shows in cron.job_run_details (pipelines:kills).
--
-- md5-asserted splice against the live body (bfced68e41d407fab51f72ae360962c1), anchor unique, transform asserted.
-- anon-exec: revoked (check_when_others_timeout_blind) — REVOKE below, asserted.
--
-- REVERT: re-run this DO block with the replacement inverted (restores prosrc md5 bfced68e41d407fab51f72ae360962c1).

DO $mig$
DECLARE
  v_src text; v_new text;
  a1 constant text := E'''espn_mma_scoreboard_drain'', ''nba_espn_roster_sync''\n    );';
  n1 constant text := E'''espn_mma_scoreboard_drain'', ''nba_espn_roster_sync'',\n'
    || E'      -- 2026-12-14: two per-wallet loops shipped that evening (20261215045317, 20261215055359). Each one''s single\n'
    || E'      -- WHEN OTHERS wraps ONE wallet''s (or one wallet-view''s) read and write inside the FOR loop, counts it failed\n'
    || E'      -- and CONTINUEs; pipeline_runs is written after the loop. A 57014 must end the run (timer not re-armed).\n'
    || E'      ''match_saved_wallet_reconstructed_rips'', ''refresh_heavy_wallet_pack_history_cache''\n    );';
BEGIN
  SELECT p.prosrc INTO v_src FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'check_when_others_timeout_blind';
  IF v_src IS NULL THEN RAISE EXCEPTION 'check_when_others_timeout_blind() not found'; END IF;
  IF md5(v_src) <> 'bfced68e41d407fab51f72ae360962c1' THEN
    RAISE EXCEPTION 'base drifted: prosrc md5 % is not the body this splice was written against', md5(v_src);
  END IF;
  IF (length(v_src) - length(replace(v_src, a1, ''))) / length(a1) <> 1 THEN
    RAISE EXCEPTION 'anchor is not unique';
  END IF;
  v_new := replace(v_src, a1, n1);
  IF position('''refresh_heavy_wallet_pack_history_cache''' in v_new) = 0 THEN
    RAISE EXCEPTION 'transform did not land';
  END IF;
  EXECUTE format(
    'CREATE OR REPLACE FUNCTION public.check_when_others_timeout_blind() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_catalog AS $f$%s$f$',
    v_new);
END
$mig$;

REVOKE EXECUTE ON FUNCTION public.check_when_others_timeout_blind() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_when_others_timeout_blind() TO postgres, service_role;

DO $mig$
BEGIN
  IF has_function_privilege('anon', 'public.check_when_others_timeout_blind()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.check_when_others_timeout_blind()', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon/authenticated EXECUTE leaked';
  END IF;
  IF jsonb_array_length(public.check_when_others_timeout_blind()) <> 0 THEN
    RAISE EXCEPTION 'post-condition: the check still names % function(s)', jsonb_array_length(public.check_when_others_timeout_blind());
  END IF;
END
$mig$;
