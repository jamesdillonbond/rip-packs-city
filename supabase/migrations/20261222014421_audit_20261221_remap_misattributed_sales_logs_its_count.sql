-- audit_20261221_remap_misattributed_sales_logs_its_count
--
-- 2026-12-21 ~5:44 PM PT (Claude Code cloud session; Trevor: "Keep going").
--
-- pg_cron job 62 `rpc-remap-misattributed-sales` (`23 */6 * * *`, cron_heavy) re-points Top Shot sales to the
-- edition wmc agrees on — it MOVES sales between editions — and records nothing: its command is
-- `SELECT public.remap_misattributed_topshot_sales(), public.refresh_topshot_conflated_editions_detector_only()`,
-- the integer it returns (sales remapped) is discarded, and job_run_details only says "1 row". Found while
-- tracing the 12:27 PM PT `topshot-parallel-on-base-watch` trip (unqueued 1; inbox 2026-12-22T0135Z item 1):
-- the sale likely reached its base edition between 6:27 AM and 12:27 PM, job 62 ran at 10:23 AM inside that
-- window, and nothing could say whether it moved that sale. 0 pipeline_runs rows exist under any name for it.
--
-- Change: a logged wrapper, the run_thp_leg_logged pattern (R25, 2026-08-30): a `-heartbeat` marker BEFORE
-- the work (NULL counts), the call inside a subtransaction, then one row with rows_written = sales remapped
-- (NULL when the call failed — unmeasured, never a fabricated 0) and ok derived from whether it raised.
-- The inner function is already SECURITY DEFINER (owner postgres), so a definer wrapper changes no privilege.
-- The function body of remap_misattributed_topshot_sales is NOT touched. Job 62 is re-`schedule`d under the
-- same name as cron_heavy (pg_cron upserts by jobname + username; jobid 62 kept), same schedule.
--
-- VERIFY: after the next tick (4:23 PM / 10:23 PM PT pattern: 00,06,12,18 UTC :23), pipeline_runs has a
-- `remap-misattributed-sales-heartbeat` and a `remap-misattributed-sales` row; cron.job_run_details succeeds.
--
-- REVERT:
--   SET LOCAL ROLE cron_heavy;
--   SELECT cron.schedule('rpc-remap-misattributed-sales', '23 */6 * * *',
--     $c$SELECT public.remap_misattributed_topshot_sales(), public.refresh_topshot_conflated_editions_detector_only()$c$);
--   RESET ROLE;
--   DROP FUNCTION public.run_remap_misattributed_topshot_sales_logged();

CREATE OR REPLACE FUNCTION public.run_remap_misattributed_topshot_sales_logged()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $f$
DECLARE
  v_started timestamptz := clock_timestamp();
  v_n       integer := NULL;
  v_ok      boolean := true;
  v_err     text := NULL;
BEGIN
  -- A marker measures nothing: NULL counts (#195 follow-up). Written BEFORE the work so a kill is visible by correlation.
  PERFORM public.log_pipeline_run('remap-misattributed-sales-heartbeat', v_started, NULL::int, NULL::int, NULL::int,
                                  p_extra => jsonb_build_object('phase', 'started', 'via', 'pg_cron',
                                                                'fn', 'remap_misattributed_topshot_sales'));
  BEGIN
    v_n := public.remap_misattributed_topshot_sales();
  EXCEPTION WHEN query_canceled OR OTHERS THEN
    v_ok := false;
    v_n := NULL;
    v_err := SQLSTATE || ': ' || SQLERRM;
  END;
  -- rows_written = sales the function reports remapped; NULL when it failed (unmeasured, never a written 0).
  PERFORM public.log_pipeline_run('remap-misattributed-sales', v_started, NULL::int, v_n, NULL::int, v_ok, v_err,
                                  'nba_top_shot',
                                  p_extra => jsonb_build_object(
                                    'duration_ms', (extract(epoch from clock_timestamp() - v_started) * 1000)::int,
                                    'via', 'pg_cron', 'fn', 'remap_misattributed_topshot_sales', 'remapped', v_n));
  RETURN v_n;
END
$f$;

-- One statement revokes, the next GRANTs the pg_cron caller in the same migration (database.md: never orphan it).
REVOKE ALL ON FUNCTION public.run_remap_misattributed_topshot_sales_logged() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.run_remap_misattributed_topshot_sales_logged() TO cron_heavy, service_role;

SET LOCAL ROLE cron_heavy;
SELECT cron.schedule('rpc-remap-misattributed-sales', '23 */6 * * *',
  $c$SELECT public.run_remap_misattributed_topshot_sales_logged(), public.refresh_topshot_conflated_editions_detector_only()$c$);
RESET ROLE;

DO $$
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-remap-misattributed-sales') <> 1 THEN
    RAISE EXCEPTION 'expected exactly one rpc-remap-misattributed-sales job';
  END IF;
  IF (SELECT jobid FROM cron.job WHERE jobname = 'rpc-remap-misattributed-sales') <> 62 THEN
    RAISE EXCEPTION 'rpc-remap-misattributed-sales is no longer jobid 62';
  END IF;
  IF (SELECT schedule FROM cron.job WHERE jobname = 'rpc-remap-misattributed-sales') <> '23 */6 * * *' THEN
    RAISE EXCEPTION 'rpc-remap-misattributed-sales schedule changed';
  END IF;
  IF (SELECT username FROM cron.job WHERE jobname = 'rpc-remap-misattributed-sales') <> 'cron_heavy' THEN
    RAISE EXCEPTION 'rpc-remap-misattributed-sales no longer runs as cron_heavy';
  END IF;
  IF (SELECT command FROM cron.job WHERE jobname = 'rpc-remap-misattributed-sales') NOT LIKE '%run_remap_misattributed_topshot_sales_logged()%' THEN
    RAISE EXCEPTION 'rpc-remap-misattributed-sales command not switched to the logged wrapper';
  END IF;
  IF NOT has_function_privilege('cron_heavy', 'public.run_remap_misattributed_topshot_sales_logged()', 'execute') THEN
    RAISE EXCEPTION 'cron_heavy cannot execute the wrapper';
  END IF;
  IF has_function_privilege('anon', 'public.run_remap_misattributed_topshot_sales_logged()', 'execute') THEN
    RAISE EXCEPTION 'anon can execute the wrapper';
  END IF;
END $$;
