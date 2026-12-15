-- audit_20261214_match_reconstructed_rips_job_runs_as_cron_heavy_single_statement
--
-- 2026-12-14 (PT, ~10:15 PM; Claude Code cloud, autonomous pass).
--
-- WHY: 20261215045317 (9:20 PM PT) scheduled job 1026 `rpc-match-reconstructed-rips` as postgres with
-- `SET statement_timeout = '900s'; SELECT public.match_saved_wallet_reconstructed_rips();` — a two-statement
-- command, the shape that froze the scheduler (database.md, "a `SET …; SELECT …` pg_cron command CAN FREEZE THE
-- WHOLE SCHEDULER"). __tests__/migration-cron-command-is-one-statement.test.ts went red on main with it. The job
-- has not run yet (first slot 2:57 AM PT 12-15).
--
-- WHAT: the same job, same slot ('57 10 * * *' UTC), owned by cron_heavy (statement_timeout 600 s from the ROLE)
-- with a one-statement command. Budget: the two manual runs took 129 s and 135 s (pipeline_runs
-- match-reconstructed-rips, 8:56 and 9:17 PM PT 12-14), so 600 s is 4x headroom.
-- The function is SECURITY DEFINER; cron_heavy only needs EXECUTE (granted below).
--
-- anon-exec: unchanged (match_saved_wallet_reconstructed_rips) — asserted false below.
--
-- REVERT: SELECT cron.unschedule('rpc-match-reconstructed-rips');
--   SELECT cron.schedule('rpc-match-reconstructed-rips', '57 10 * * *', $$SELECT public.match_saved_wallet_reconstructed_rips();$$);
--   (as postgres; never restore the SET prefix).

SET LOCAL lock_timeout = '3s';

DO $mig$
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-match-reconstructed-rips' AND username = 'postgres') <> 1 THEN
    RAISE EXCEPTION 'expected exactly one postgres-owned rpc-match-reconstructed-rips job (20261215045317): re-read cron.job';
  END IF;
END
$mig$;

SELECT cron.unschedule('rpc-match-reconstructed-rips');

GRANT EXECUTE ON FUNCTION public.match_saved_wallet_reconstructed_rips() TO cron_heavy;

SET LOCAL ROLE cron_heavy;
SELECT cron.schedule('rpc-match-reconstructed-rips', '57 10 * * *',
  $$SELECT public.match_saved_wallet_reconstructed_rips()$$);
RESET ROLE;

DO $mig$
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-match-reconstructed-rips'
        AND username = 'cron_heavy' AND schedule = '57 10 * * *' AND active
        AND command = 'SELECT public.match_saved_wallet_reconstructed_rips()') <> 1
     OR (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-match-reconstructed-rips') <> 1 THEN
    RAISE EXCEPTION 'post-condition: the cron_heavy job did not land exactly once';
  END IF;
  IF has_function_privilege('anon', 'public.match_saved_wallet_reconstructed_rips()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.match_saved_wallet_reconstructed_rips()', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon/authenticated EXECUTE on match_saved_wallet_reconstructed_rips';
  END IF;
END
$mig$;
