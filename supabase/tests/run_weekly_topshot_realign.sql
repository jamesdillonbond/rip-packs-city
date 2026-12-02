-- Pin for public.run_weekly_topshot_realign() (pg_cron job rpc-weekly-topshot-realign, cron_heavy).
-- Body copied VERBATIM from
-- supabase/migrations/20261202160808_audit_20261202_weekly_realign_wrapper_stops_writing_generated_duration.sql.
--
-- Why this exists: the first body (20261202082709) wrote pipeline_runs.duration_ms, which is a GENERATED
-- column, so its first run (Wed 12-02 4:51 AM PST) failed AFTER a 94 s realign and rolled the realign back.
-- No test ran the INSERT against the real column shape. This fixture copies pipeline_runs' generated
-- column expression exactly, so writing duration_ms fails here the way it failed in production.
BEGIN;

CREATE TABLE pipeline_runs (
  id           bigserial PRIMARY KEY,
  pipeline     text NOT NULL,
  started_at   timestamptz NOT NULL,
  finished_at  timestamptz NOT NULL DEFAULT now(),
  duration_ms  integer GENERATED ALWAYS AS
                 (GREATEST(0, ((EXTRACT(epoch FROM (finished_at - started_at)) * (1000)::numeric))::integer)) STORED,
  rows_written integer DEFAULT 0,
  ok           boolean NOT NULL DEFAULT true,
  extra        jsonb
);

-- Stub for the realign (pinned on its own in supabase/tests/remap_topshot_realign_miskeyed_subeditions.sql);
-- here only its return shape matters.
CREATE FUNCTION remap_topshot_realign_miskeyed_subeditions(p_limit integer) RETURNS jsonb
LANGUAGE sql AS $$ SELECT jsonb_build_object('moments_realigned', 2, 'sales_realigned', 3,
                                              'wmc_realigned', 4, 'collisions_skipped', 16) $$;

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

SELECT _assert_eq((SELECT public.run_weekly_topshot_realign()->>'wmc_realigned'), '4', 'returns the realign jsonb');
SELECT _assert_eq((SELECT count(*)::text FROM pipeline_runs WHERE pipeline = 'weekly-topshot-realign'), '1',
                  'records exactly one pipeline_runs row (the INSERT must not touch the generated duration_ms)');
SELECT _assert_eq((SELECT rows_written::text FROM pipeline_runs WHERE pipeline = 'weekly-topshot-realign'), '9',
                  'rows_written = moments + sales + wmc realigned');
SELECT _assert_eq((SELECT (duration_ms IS NOT NULL AND duration_ms >= 0)::text FROM pipeline_runs
                    WHERE pipeline = 'weekly-topshot-realign'), 'true', 'duration_ms is derived by the column');
SELECT _assert_eq((SELECT extra->>'collisions_skipped' FROM pipeline_runs WHERE pipeline = 'weekly-topshot-realign'),
                  '16', 'extra carries the realign jsonb');

SELECT '✓ run_weekly_topshot_realign invariants pass' AS result;
ROLLBACK;
