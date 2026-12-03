-- Pin for public.run_topshot_split_followup() (pg_cron job rpc-topshot-split-followup, cron_heavy, daily 2:15 PM PST).
-- Body copied VERBATIM from
-- supabase/migrations/20261203012439_audit_20261202_topshot_split_followup_after_the_resolver.sql.
--
-- Same shape as run_weekly_topshot_realign (whose first body wrote the GENERATED pipeline_runs.duration_ms and
-- failed its first run). This fixture copies that generated column, so writing it fails here as in production.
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

-- Stub for the split (pinned on its own in supabase/tests/remap_topshot_split_resolved_subeditions.sql);
-- here only its return shape matters.
CREATE FUNCTION remap_topshot_split_resolved_subeditions(p_limit integer) RETURNS jsonb
LANGUAGE sql AS $$ SELECT jsonb_build_object('wmc_split', 4, 'sales_split', 3,
                                              'moments_split', 2, 'collisions_skipped', 16) $$;

CREATE OR REPLACE FUNCTION public.run_topshot_split_followup()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_t0 timestamptz := clock_timestamp();
  v_r  jsonb;
BEGIN
  v_r := public.remap_topshot_split_resolved_subeditions(8000);
  -- duration_ms is a GENERATED column on pipeline_runs (finished_at - started_at); never write it.
  INSERT INTO public.pipeline_runs (pipeline, started_at, finished_at, ok, rows_written, extra)
  VALUES ('topshot-split-followup', v_t0, clock_timestamp(), true,
          coalesce((v_r->>'wmc_split')::int, 0) + coalesce((v_r->>'sales_split')::int, 0)
            + coalesce((v_r->>'moments_split')::int, 0),
          v_r);
  RETURN v_r;
END
$function$;

SELECT _assert_eq((SELECT public.run_topshot_split_followup()->>'wmc_split'), '4', 'returns the split jsonb');
SELECT _assert_eq((SELECT count(*)::text FROM pipeline_runs WHERE pipeline = 'topshot-split-followup'), '1',
                  'records exactly one pipeline_runs row (the INSERT must not touch the generated duration_ms)');
SELECT _assert_eq((SELECT rows_written::text FROM pipeline_runs WHERE pipeline = 'topshot-split-followup'), '9',
                  'rows_written = wmc + sales + moments split');
SELECT _assert_eq((SELECT (duration_ms IS NOT NULL AND duration_ms >= 0)::text FROM pipeline_runs
                    WHERE pipeline = 'topshot-split-followup'), 'true', 'duration_ms is derived by the column');
SELECT _assert_eq((SELECT extra->>'collisions_skipped' FROM pipeline_runs WHERE pipeline = 'topshot-split-followup'),
                  '16', 'extra carries the split jsonb');

SELECT '✓ run_topshot_split_followup invariants pass' AS result;
ROLLBACK;
