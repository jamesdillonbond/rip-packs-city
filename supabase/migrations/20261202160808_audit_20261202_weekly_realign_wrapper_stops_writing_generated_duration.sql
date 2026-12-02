-- audit_20261202_weekly_realign_wrapper_stops_writing_generated_duration
-- 2026-12-02 (~8:12 AM PT; Trevor: "work through anything else still left unresolved"). The first run of
-- pg_cron job rpc-weekly-topshot-realign (Wed 12-02 4:51 AM PST, cron_heavy) FAILED after 94 s:
--   ERROR: cannot insert a non-DEFAULT value into column "duration_ms" — "duration_ms" is a generated column.
-- run_weekly_topshot_realign() (20261202082709) wrote pipeline_runs.duration_ms, which is GENERATED
-- (GREATEST(0, (finished_at - started_at) in ms)) — the same mistake 20260801210100 fixed in the rollup.
-- The INSERT failed, so the whole call rolled back, including the 94 s realign. Nothing else was affected:
-- the scheduler did not stall (393 job runs 4:50–5:05 AM PST, 0 "startup timeout").
-- FIX: drop duration_ms from the INSERT (the column derives it). Everything else is unchanged.
-- Pin: supabase/tests/run_weekly_topshot_realign.sql — its fixture copies pipeline_runs' generated column, and
-- the old body fails it with the production error (checked on scratch Postgres before applying).
-- anon-exec: revoked (run_weekly_topshot_realign) — CREATE OR REPLACE keeps the ACL set by 20261202082709 (cron_heavy only).
-- Revert: re-apply the body in 20261202082709 (it will fail again at the INSERT).

SET LOCAL lock_timeout = '3s';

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
  -- duration_ms is a GENERATED column on pipeline_runs (finished_at - started_at); never write it.
  INSERT INTO public.pipeline_runs (pipeline, started_at, finished_at, ok, rows_written, extra)
  VALUES ('weekly-topshot-realign', v_t0, clock_timestamp(), true,
          coalesce((v_r->>'moments_realigned')::int, 0) + coalesce((v_r->>'sales_realigned')::int, 0)
            + coalesce((v_r->>'wmc_realigned')::int, 0),
          v_r);
  RETURN v_r;
END
$function$;
