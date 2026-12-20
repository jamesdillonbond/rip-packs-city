-- audit_20261219_refresh_wmc_fmv_changed_commits_per_slice
--
-- WHY: pg_cron job 303 (`7-57/10`, cron_heavy, 600 s) ran `SELECT refresh_wmc_fmv_changed(30, 200000)`
-- as ONE transaction with a 360 s work budget, so every wallet_moments_cache row it rewrote stayed
-- row-locked until the run committed (median ~4 min, most runs 3–6 min). Every other wmc writer that
-- touched one of those rows waited out its own short lock_timeout and failed. Measured 12-19
-- (24 h to 7:30 PM PT): 15 of 15 `candy-wallet-refresh` runs that failed on
-- "wallet_moments_cache: canceling statement due to lock timeout" STARTED INSIDE a job-303 run, against a
-- base rate of ~50 % of wall time that job 303 is running.
--
-- WHAT: a procedure that runs the SAME function in time slices and COMMITs between them, so a row is
-- locked only until the end of its slice (~45 s worst case) instead of the end of the whole run.
--   * The function is unchanged. It sizes its own budget from `statement_timeout` (60 % of it, and at most
--     timeout − 20 s). Each slice sets `statement_timeout` = p_slice_timeout_s for its own transaction (75 s
--     → a 45 s budget, and above the 60 s line under which the function switches on its route-only
--     holder-row cap). It does NOT arm a new timer: the timer belongs to the top-level CALL, so the job's
--     600 s still bounds the whole run.
--   * The cursor (rwfc_state) and the applied record (rwfc_applied) are written inside each slice and commit
--     with it (#248). A slice resumes where the last one stopped, and a killed run keeps every slice
--     already committed. Before this change a kill rolled back the whole 6 minutes.
--   * The advisory xact lock is released at each COMMIT. A slice that finds the route holding it gets NULL
--     back, sleeps 5 s and tries again. That costs nothing, because the route drains the same cursor.
--   * The procedure stops when a slice returns well inside its budget (the queue is drained or p_limit was
--     reached), when the total reaches p_limit, or when another slice could not finish inside p_budget_s.
-- ⛔ No SET clause on this procedure: an attached SET forbids COMMIT (2D000; memory
-- set-clause-on-a-committing-procedure-breaks-it). Names are schema-qualified instead. And no SECURITY
-- DEFINER, which also forbids COMMIT. It runs as the caller (cron_heavy), which already EXECUTEs the
-- SECURITY DEFINER function.
--
-- This file only creates the procedure. Job 303 is switched to it in the follow-up migration
-- (…_job_303_calls_the_sliced_refresh), after a one-off cron_heavy run proved the COMMIT path.
-- Revert: DROP PROCEDURE IF EXISTS public.refresh_wmc_fmv_changed_sliced(integer, integer, integer, integer);
--         (switch job 303 back first, per the follow-up file)
set local lock_timeout = '3s';

CREATE OR REPLACE PROCEDURE public.refresh_wmc_fmv_changed_sliced(
  p_since_minutes   integer DEFAULT 30,
  p_limit           integer DEFAULT 200000,
  p_budget_s        integer DEFAULT 360,
  p_slice_timeout_s integer DEFAULT 75
)
LANGUAGE plpgsql
AS $proc$
DECLARE
  v_start       timestamptz := clock_timestamp();
  v_call_start  timestamptz;
  v_call_s      double precision;
  v_total       bigint  := 0;
  v_n           integer;
  v_slices      integer := 0;
  v_skips       integer := 0;
  -- the function's own budget under p_slice_timeout_s: 60 % of it, at most timeout - 20 s
  v_slice_budget_s double precision := GREATEST(LEAST(p_slice_timeout_s * 0.6, p_slice_timeout_s - 20), 5);
BEGIN
  LOOP
    -- start a slice only if it can end inside the budget
    EXIT WHEN clock_timestamp() > v_start + make_interval(secs => p_budget_s - p_slice_timeout_s);
    EXIT WHEN v_total >= p_limit;

    PERFORM pg_catalog.set_config('statement_timeout', (p_slice_timeout_s * 1000)::text, true);
    v_call_start := clock_timestamp();
    v_n := public.refresh_wmc_fmv_changed(p_since_minutes, (p_limit - v_total)::integer);
    v_call_s := extract(epoch FROM clock_timestamp() - v_call_start);
    COMMIT;

    IF v_n IS NULL THEN
      -- the route holds the drain lock right now; it drains the same cursor
      v_skips := v_skips + 1;
      PERFORM pg_catalog.pg_sleep(5);
      COMMIT;
      CONTINUE;
    END IF;

    v_slices := v_slices + 1;
    v_total  := v_total + v_n;

    -- returned well inside its budget: the queue is drained (or p_limit was met)
    EXIT WHEN v_call_s < v_slice_budget_s - 5;
  END LOOP;

  RAISE NOTICE 'refresh_wmc_fmv_changed_sliced: slices=% skips=% rows=% elapsed_s=%',
    v_slices, v_skips, v_total, round(extract(epoch FROM clock_timestamp() - v_start)::numeric, 1);
END;
$proc$;

REVOKE ALL ON PROCEDURE public.refresh_wmc_fmv_changed_sliced(integer, integer, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON PROCEDURE public.refresh_wmc_fmv_changed_sliced(integer, integer, integer, integer) TO cron_heavy, service_role;
