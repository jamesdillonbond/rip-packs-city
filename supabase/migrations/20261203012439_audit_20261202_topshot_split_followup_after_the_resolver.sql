-- audit_20261202_topshot_split_followup_after_the_resolver
-- 2026-12-02 (~5:24 PM PT; Trevor: "Keep going and working through anything else unresolved"). The daily
-- drain (/api/admin/drain-conflated-subeditions, 12:30 PM PT) runs its split step BEFORE the on-chain resolver
-- it triggers finishes (~12:35 PM PT), so a held parallel resolved today keeps showing as Standard in binders
-- until tomorrow's split. Measured 12-02 ~5:21 PM PT: 20,000 resolved in 24 h, 153 parallels, 148 of them held
-- and still on the Standard key; today's drain split moved 0 (it ran first). One manual split moved all 148 in
-- ~8 s.
-- WHAT: a daily follow-up split two hours after the drain — pg_cron `rpc-topshot-split-followup`,
-- '15 22 * * *' UTC (2:15 PM PST / 3:15 PM PDT; minute 15 of hour 22 UTC had no other job), as cron_heavy with ONE
-- statement calling a SECURITY DEFINER wrapper that runs remap_topshot_split_resolved_subeditions(8000) (bounded
-- to the last 14 days of resolutions since 20261201230134; 8–10 s) and records pipeline_runs
-- 'topshot-split-followup' (rows_written = rows moved). Same shape as run_weekly_topshot_realign.
-- Pin: supabase/tests/run_topshot_split_followup.sql (copies pipeline_runs' generated duration_ms).
-- anon-exec: revoked (run_topshot_split_followup) — REVOKE FROM PUBLIC, anon, authenticated below; GRANT cron_heavy.
-- Revert: SET LOCAL ROLE cron_heavy; SELECT cron.unschedule('rpc-topshot-split-followup'); RESET ROLE;
--         DROP FUNCTION public.run_topshot_split_followup();

SET LOCAL lock_timeout = '3s';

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

REVOKE EXECUTE ON FUNCTION public.run_topshot_split_followup() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.run_topshot_split_followup() TO cron_heavy;

SET LOCAL ROLE cron_heavy;
SELECT cron.schedule('rpc-topshot-split-followup', '15 22 * * *',
  $$SELECT public.run_topshot_split_followup();$$);
RESET ROLE;

DO $mig$
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-topshot-split-followup'
        AND username = 'cron_heavy' AND schedule = '15 22 * * *' AND active
        AND command = 'SELECT public.run_topshot_split_followup();') <> 1 THEN
    RAISE EXCEPTION 'post-condition: the cron_heavy job did not land exactly once';
  END IF;
  IF has_function_privilege('anon', 'public.run_topshot_split_followup()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.run_topshot_split_followup()', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon/authenticated EXECUTE on run_topshot_split_followup';
  END IF;
END
$mig$;
