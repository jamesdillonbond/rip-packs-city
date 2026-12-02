-- audit_20261202_weekly_realign_runs_as_cron_heavy_single_statement
-- 2026-12-02 (~12:27 AM PT). Corrects 20261202082545 minutes after it was applied, before its first run.
-- That migration scheduled job 972 with a `SET statement_timeout = '600s'; INSERT …` command — the
-- two-statement shape that can FREEZE THE WHOLE pg_cron SCHEDULER for the length of the run
-- (docs/reference/database.md, measured 11-29/11-30 on jobs 632 / 466 / 62; banned in new migrations by
-- __tests__/migration-cron-command-is-one-statement.test.ts, which caught it before the push).
-- WHAT. Same job name and schedule ('51 12 * * 3' UTC = Wed 4:51 AM PST); the budget now comes from the
-- ROLE (cron_heavy carries statement_timeout=600s) and the command is ONE statement calling a small
-- wrapper that runs the realign and records the result:
--   public.run_weekly_topshot_realign() — SECURITY DEFINER (owner postgres), EXECUTE for cron_heavy only.
--   It writes pipeline_runs 'weekly-topshot-realign' (rows_written = rows moved, extra = the realign
--   jsonb, duration_ms). A statement_timeout kill rolls the whole call back and shows only in
--   cron.job_run_details (status failed).
-- anon-exec: revoked (run_weekly_topshot_realign) — REVOKE FROM PUBLIC, anon, authenticated below; GRANT cron_heavy.
-- Revert: SET LOCAL ROLE cron_heavy; SELECT cron.unschedule('rpc-weekly-topshot-realign'); RESET ROLE;
--         DROP FUNCTION public.run_weekly_topshot_realign();

SET LOCAL lock_timeout = '3s';

DO $mig$
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-weekly-topshot-realign' AND username = 'postgres') <> 1 THEN
    RAISE EXCEPTION 'expected exactly one postgres-owned rpc-weekly-topshot-realign job (20261202082545) — re-read cron.job';
  END IF;
END
$mig$;

SELECT cron.unschedule('rpc-weekly-topshot-realign');

CREATE OR REPLACE FUNCTION public.run_weekly_topshot_realign()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_t0 timestamptz := clock_timestamp();
  v_r  jsonb;
BEGIN
  v_r := public.remap_topshot_realign_miskeyed_subeditions(8000);
  INSERT INTO public.pipeline_runs (pipeline, started_at, finished_at, duration_ms, ok, rows_written, extra)
  VALUES ('weekly-topshot-realign', v_t0, clock_timestamp(),
          (extract(epoch FROM clock_timestamp() - v_t0) * 1000)::int, true,
          coalesce((v_r->>'moments_realigned')::int, 0) + coalesce((v_r->>'sales_realigned')::int, 0)
            + coalesce((v_r->>'wmc_realigned')::int, 0),
          v_r);
  RETURN v_r;
END
$function$;

REVOKE EXECUTE ON FUNCTION public.run_weekly_topshot_realign() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.run_weekly_topshot_realign() TO cron_heavy;

SET LOCAL ROLE cron_heavy;
SELECT cron.schedule('rpc-weekly-topshot-realign', '51 12 * * 3',
  $$SELECT public.run_weekly_topshot_realign();$$);
RESET ROLE;

DO $mig$
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-weekly-topshot-realign'
        AND username = 'cron_heavy' AND schedule = '51 12 * * 3' AND active
        AND command = 'SELECT public.run_weekly_topshot_realign();') <> 1
     OR (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-weekly-topshot-realign') <> 1 THEN
    RAISE EXCEPTION 'post-condition: the cron_heavy job did not land exactly once';
  END IF;
  IF has_function_privilege('anon', 'public.run_weekly_topshot_realign()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.run_weekly_topshot_realign()', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon/authenticated EXECUTE on run_weekly_topshot_realign';
  END IF;
END
$mig$;
