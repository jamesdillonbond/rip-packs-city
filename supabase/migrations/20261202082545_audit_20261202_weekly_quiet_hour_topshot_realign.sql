-- audit_20261202_weekly_quiet_hour_topshot_realign
-- 2026-12-02 (~12:30 AM PT; Trevor: "Do what makes sense"). A guaranteed full run of
-- remap_topshot_realign_miskeyed_subeditions once a week, at a quiet hour, outside the
-- daily drain's 110 s per-step budget.
--
-- WHY: the daily drain (/api/admin/drain-conflated-subeditions, 12:30 PM PT) runs this step at the
-- 120 s gateway-bound ceiling. It is SCAN-bound (docs/overnight/inbox/2026-08-15T2350Z-realign-is-
-- scan-bound-not-row-bound.md): every call reads all of wallet_moments_cache (~5.0M rows, 1.7 GB) and
-- moments (~1.4M) before its LIMIT. It finished in 102.7 s (11-29) and 103.1 s (11-30) and was cut off
-- at 110.2 s on 12-01 — so the correction path it owns (parallels keyed onto the WRONG ::N, the
-- wrong-circulation moment-page display) completes only when the estate happens to be quiet. The route
-- treats that cut-off as by-design (extra.truncated_steps, ok stays true), which is correct for a
-- retry-next-tick step but means nothing guarantees a full run.
--
-- WHAT: one pg_cron job, Wednesdays 12:51 UTC (4:51 AM PST / 5:51 AM PDT), as postgres with a
-- 600 s statement_timeout prefix (the function's own proconfig 110 s is inert under pg_cron; the
-- prefix is the proven way to raise a postgres job's ceiling — jobid 4 / R109 recipe). Minute 51 of
-- hour 12 UTC has no other job (checked 12-02 12:24 AM PT). Its result is written to pipeline_runs
-- as 'weekly-topshot-realign' (rows_written = rows moved, extra = the function's jsonb), so a run is
-- visible; a kill rolls the statement back and shows as failed in cron.job_run_details.
-- ⚠ pipeline_runs keeps ~73 h, so a weekly row is gone by the next run: read cron.job_run_details
-- (status / duration) for history. rows_found is left at 0, so the zero-yield arm never scores it.
-- The daily step is LEFT IN PLACE: it still succeeds on quiet days, and its truncation is already
-- recorded as by-design. Remove it from the route only after this job has completed at least once.
--
-- First run: Wed 12-02 4:51 AM PST.
-- Revert: SELECT cron.unschedule('rpc-weekly-topshot-realign');

SET LOCAL lock_timeout = '3s';

SELECT cron.schedule('rpc-weekly-topshot-realign', '51 12 * * 3',
  $$SET statement_timeout = '600s';
INSERT INTO public.pipeline_runs (pipeline, started_at, finished_at, duration_ms, ok, rows_written, extra)
SELECT 'weekly-topshot-realign', statement_timestamp(), clock_timestamp(),
       (extract(epoch FROM clock_timestamp() - statement_timestamp()) * 1000)::int, true,
       coalesce((r->>'moments_realigned')::int, 0) + coalesce((r->>'sales_realigned')::int, 0)
         + coalesce((r->>'wmc_realigned')::int, 0),
       r
FROM (SELECT public.remap_topshot_realign_miskeyed_subeditions(8000) AS r) x;$$);
