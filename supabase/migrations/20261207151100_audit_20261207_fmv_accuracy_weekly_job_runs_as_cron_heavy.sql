-- audit_20261207_fmv_accuracy_weekly_job_runs_as_cron_heavy
-- 2026-12-07 ~7:15 AM PT (Claude Code cloud, attended; Trevor: "Do it all and keep going").
-- Job 828 `rpc-fmv-accuracy-weekly` (Mon 11:37 UTC) ran as postgres, whose pg_cron statements are cut at about
-- 120 s. Its runs: 11-09 52 s, 11-16 67 s, 11-23 66 s, 11-30 57 s, then 12-07 FAILED at 122.6 s
-- ("canceling statement due to statement timeout"), so gate week 4 had no row until a manual backfill
-- (ledger 12-07 ~6:45 AM PT). The Cowork session that found it could not change the job; this does.
-- WHAT. Same job name, schedule and one-statement command; the owner becomes cron_heavy (statement_timeout=600s
-- from the role). refresh_fmv_accuracy_weekly(uuid,date) is SECURITY DEFINER (owner postgres), so cron_heavy
-- needs only EXECUTE. No function is created or replaced; anon / authenticated EXECUTE stays false (asserted).
-- Revert: SET LOCAL ROLE cron_heavy; SELECT cron.unschedule('rpc-fmv-accuracy-weekly'); RESET ROLE;
--         SELECT cron.schedule('rpc-fmv-accuracy-weekly', '37 11 * * 1', <the command below>);
--         REVOKE EXECUTE ON FUNCTION public.refresh_fmv_accuracy_weekly(uuid, date) FROM cron_heavy;

SET LOCAL lock_timeout = '3s';

DO $mig$
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-fmv-accuracy-weekly' AND username = 'postgres'
        AND schedule = '37 11 * * 1' AND command LIKE 'SELECT public.refresh_fmv_accuracy_weekly(%') <> 1 THEN
    RAISE EXCEPTION 'expected exactly one postgres-owned rpc-fmv-accuracy-weekly job: re-read cron.job';
  END IF;
END
$mig$;

SELECT cron.unschedule('rpc-fmv-accuracy-weekly');

GRANT EXECUTE ON FUNCTION public.refresh_fmv_accuracy_weekly(uuid, date) TO cron_heavy;

SET LOCAL ROLE cron_heavy;
SELECT cron.schedule('rpc-fmv-accuracy-weekly', '37 11 * * 1',
  $c$SELECT public.refresh_fmv_accuracy_weekly('95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid,
          (date_trunc('week', (now() AT TIME ZONE 'America/Los_Angeles'))::date - 7))$c$);
RESET ROLE;

DO $mig$
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-fmv-accuracy-weekly'
        AND username = 'cron_heavy' AND schedule = '37 11 * * 1' AND active
        AND command LIKE 'SELECT public.refresh_fmv_accuracy_weekly(%') <> 1
     OR (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-fmv-accuracy-weekly') <> 1 THEN
    RAISE EXCEPTION 'post-condition: the cron_heavy job did not land exactly once';
  END IF;
  IF has_function_privilege('anon', 'public.refresh_fmv_accuracy_weekly(uuid, date)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.refresh_fmv_accuracy_weekly(uuid, date)', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon/authenticated EXECUTE on refresh_fmv_accuracy_weekly';
  END IF;
END
$mig$;
