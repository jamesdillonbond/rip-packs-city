-- audit_20261207_reprice_drifted_rips_runs_as_cron_heavy
-- 2026-12-07 7:02 PM PT (Claude Code local, attended). RPC Sentinel 6:04 PM PT: CRITICAL "Pipeline Success
-- Coverage" names `reprice-drifted-rips` 0/1 ok (statement timeout).
-- Job 810 `rpc-reprice-drifted-high-value-rips` (daily 11:26 UTC = 3:26 AM PT) runs as postgres, whose pg_cron
-- statements are cut at about 120 s. Its runs 11-30..12-06: 59, 110, 59, 78, 69, 72, 60 s; 12-07 hit 120 s and
-- logged ok=false. A manual re-run at 6:58 PM PT, outside any IO spell, ALSO hit 120 s, so this is growth,
-- not the spell. EXPLAIN (ANALYZE, BUFFERS) of its Top Shot statement: 37.5 s, 456k buffers, almost all of it
-- cold random reads of moment_acquisitions (12k blocks, 36.6 s) and moments (14k blocks, 28 s): it re-reads
-- every >= $50 rip (10,122 rips, 33,439 moments) once a day, so it always meets those pages cold.
-- WHAT. Same job name, schedule and command; the owner becomes cron_heavy (statement_timeout=600s from the
-- role), as job 828 did this morning (20261207151100). That function was SECURITY DEFINER and this one is
-- not, so cron_heavy would have no privilege on pack_rips / moments / fmv_snapshots: the function becomes
-- SECURITY DEFINER (owner postgres) with search_path pinned to public, pg_temp (it creates a temp table).
-- ALTER only: the body (prosrc md5 79809e4b2ded642912963cd8a5e93c18) is untouched and asserted.
-- anon / authenticated EXECUTE stays false (asserted).
-- Revert: SET LOCAL ROLE cron_heavy; SELECT cron.unschedule('rpc-reprice-drifted-high-value-rips'); RESET ROLE;
--         SELECT cron.schedule('rpc-reprice-drifted-high-value-rips', '26 11 * * *',
--                              'SELECT public.reprice_drifted_high_value_rips(50, 1.5);');
--         ALTER FUNCTION public.reprice_drifted_high_value_rips(numeric, numeric) SECURITY INVOKER SET search_path = public;
--         REVOKE EXECUTE ON FUNCTION public.reprice_drifted_high_value_rips(numeric, numeric) FROM cron_heavy;

SET LOCAL lock_timeout = '3s';

DO $mig$
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-reprice-drifted-high-value-rips' AND username = 'postgres'
        AND schedule = '26 11 * * *' AND command = 'SELECT public.reprice_drifted_high_value_rips(50, 1.5);') <> 1 THEN
    RAISE EXCEPTION 'expected exactly one postgres-owned rpc-reprice-drifted-high-value-rips job: re-read cron.job';
  END IF;
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.reprice_drifted_high_value_rips(numeric, numeric)'::regprocedure)
     <> '79809e4b2ded642912963cd8a5e93c18' THEN
    RAISE EXCEPTION 'reprice_drifted_high_value_rips body drifted from 20261115202855: re-read before altering';
  END IF;
END
$mig$;

ALTER FUNCTION public.reprice_drifted_high_value_rips(numeric, numeric) SECURITY DEFINER SET search_path = public, pg_temp;
REVOKE EXECUTE ON FUNCTION public.reprice_drifted_high_value_rips(numeric, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reprice_drifted_high_value_rips(numeric, numeric) TO service_role, cron_heavy;

SELECT cron.unschedule('rpc-reprice-drifted-high-value-rips');

SET LOCAL ROLE cron_heavy;
SELECT cron.schedule('rpc-reprice-drifted-high-value-rips', '26 11 * * *',
  'SELECT public.reprice_drifted_high_value_rips(50, 1.5);');
RESET ROLE;

DO $mig$
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-reprice-drifted-high-value-rips'
        AND username = 'cron_heavy' AND schedule = '26 11 * * *' AND active
        AND command = 'SELECT public.reprice_drifted_high_value_rips(50, 1.5);') <> 1
     OR (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-reprice-drifted-high-value-rips') <> 1 THEN
    RAISE EXCEPTION 'post-condition: the cron_heavy job did not land exactly once';
  END IF;
  IF has_function_privilege('anon', 'public.reprice_drifted_high_value_rips(numeric, numeric)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.reprice_drifted_high_value_rips(numeric, numeric)', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon/authenticated EXECUTE on reprice_drifted_high_value_rips';
  END IF;
  IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = 'public.reprice_drifted_high_value_rips(numeric, numeric)'::regprocedure) THEN
    RAISE EXCEPTION 'post-condition: reprice_drifted_high_value_rips is not SECURITY DEFINER';
  END IF;
END
$mig$;
