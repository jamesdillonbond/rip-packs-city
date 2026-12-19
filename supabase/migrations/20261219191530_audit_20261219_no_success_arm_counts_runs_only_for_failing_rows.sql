-- 2026-12-19 ~11:35 AM PT (Claude Code cloud; Trevor: "Do not stop until there are no remaining sentinel issues").
--
-- Sentinel arm "Pipeline Success" was BLIND in 7 of 20 runs on 12-19 (and 16 of the 25 retained since 12-17):
-- "INCONCLUSIVE (db saturated) — RPC error: canceling statement due to statement timeout". The function runs under
-- SET statement_timeout = 8s. EXPLAIN ANALYZE 11:20 AM PT: 10.3 s, 44k buffers (5,012 from disk, 9.5 s of IO).
-- The cost is the `lr` lateral: count/min/max over EVERY retained pipeline_runs row of all 367 armed pipelines,
-- although its values are only needed for rows that can fail the arm. The `ls` leg alone: 1,480 buffers, 30 ms.
--
-- Fix: the same predicate split in two stages. `base` (MATERIALIZED) keeps only rows whose last success is NULL or
-- older than the threshold; `lr` runs for those rows alone. Measured 11:30 AM PT: 3,000 buffers, 17 ms (warm).
-- Equivalence: both bodies were run in ONE statement over the live watchlist with thresholds forced to 1 min for
-- pipelines starting with r/p (106 failing rows): identical jsonb (md5 equal). Grants and SET options unchanged
-- (CREATE OR REPLACE keeps them; header restated as it is live).
--
-- anon-exec: already revoked, unchanged by this migration — has_function_privilege(anon) false after apply, CREATE OR REPLACE keeps the ACL (detect_pipelines_without_success)
-- Base guard: live prosrc md5 must be 670f1e865f2c1566adacea4e4b692649 (read 11:25 AM PT); RAISE otherwise.
-- REVERT: re-apply the CREATE OR REPLACE in 20260924182358_audit_20260924_watchlist_checks_read_the_daily_rollup.sql

DO $$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.detect_pipelines_without_success()'::regprocedure)
     <> '670f1e865f2c1566adacea4e4b692649' THEN
    RAISE EXCEPTION 'detect_pipelines_without_success: live body is not the expected base — re-read before replacing';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.detect_pipelines_without_success()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '8s'
AS $function$
  WITH base AS MATERIALIZED (
    -- 2026-12-19: filter on last success FIRST; the per-pipeline run count (lr) is computed only for the rows
    -- that can still fail the arm. Same predicate as before, split across the two stages.
    SELECT w.pipeline, w.severity, w.max_minutes_without_success, w.notes, ls.last_ok
    FROM pipeline_cadence_watchlist w
    LEFT JOIN LATERAL (
      -- 2026-09-24: no retained success -> the newest daily-rollup day with ok_count > 0 (its
      -- last_run_at is an upper bound on that day's last success; pipeline_runs stays the authority).
      SELECT COALESCE(
        (SELECT max(pr.started_at) FROM pipeline_runs pr WHERE pr.pipeline = w.pipeline AND pr.ok),
        (SELECT max(d.last_run_at) FROM pipeline_runs_daily d WHERE d.pipeline = w.pipeline AND d.ok_count > 0)
      ) AS last_ok
    ) ls ON true
    WHERE w.is_active
      AND w.max_minutes_without_success IS NOT NULL
      -- (a) grace: a row younger than its own threshold cannot have failed it yet
      AND w.created_at < now() - (w.max_minutes_without_success * interval '1 minute')
      AND (ls.last_ok IS NULL
           OR (extract(epoch from (now() - ls.last_ok)) / 60) > w.max_minutes_without_success)
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'pipeline', b.pipeline,
           'severity', b.severity,
           'max_minutes_without_success', b.max_minutes_without_success,
           'minutes_without_success',
             CASE WHEN b.last_ok IS NULL THEN NULL
                  ELSE round((extract(epoch from (now() - b.last_ok)) / 60)::numeric, 0) END,
           'age_lower_bound_minutes',
             CASE WHEN b.last_ok IS NULL AND lr.first_run IS NOT NULL
                  THEN round((extract(epoch from (now() - lr.first_run)) / 60)::numeric, 0) END,
           'last_ok', b.last_ok,
           'last_run', lr.last_run,
           'runs_retained', lr.runs_retained,
           'notes', b.notes
         ) ORDER BY (extract(epoch from (now() - b.last_ok)) / 60) DESC NULLS FIRST), '[]'::jsonb)
  FROM base b
  LEFT JOIN LATERAL (
    SELECT COALESCE(max(pr.started_at),
                    (SELECT max(d.last_run_at) FROM pipeline_runs_daily d WHERE d.pipeline = b.pipeline)) AS last_run,
           LEAST(min(pr.started_at),
                 (SELECT min(d.first_run_at) FROM pipeline_runs_daily d WHERE d.pipeline = b.pipeline)) AS first_run,
           count(*) AS runs_retained
    FROM pipeline_runs pr
    WHERE pr.pipeline = b.pipeline
  ) lr ON true
  WHERE
    -- a known last success older than the threshold (base already kept only those)
    b.last_ok IS NOT NULL
    OR
    -- (b) no retained success, and the pipeline has been running (and failing) for longer than the threshold
    (lr.first_run IS NOT NULL
     AND (extract(epoch from (now() - lr.first_run)) / 60) > b.max_minutes_without_success);
$function$;
