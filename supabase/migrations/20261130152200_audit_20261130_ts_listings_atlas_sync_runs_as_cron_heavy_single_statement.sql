-- audit_20261130_ts_listings_atlas_sync_runs_as_cron_heavy_single_statement
--
-- 2026-11-30 (PT, ~7:20 AM; Claude Code cloud, autonomous pass). Second instance of the pg_cron scheduler freeze fixed
-- for job 632 by 20261130151849 (database.md, "a `SET …; SELECT …` pg_cron command CAN FREEZE THE WHOLE SCHEDULER").
--
-- WHY. jobid 466 `rpc-ts-listings-atlas-sync` (`1-56/5`, `SET statement_timeout = '240s'; SELECT
-- public.atlas_listing_verify_tick(2)`) froze the scheduler at 6:06 AM PT 11-30 (63 s) and 2:06 PM PT 11-29
-- (106 s) — no job started until it finished — and at ~6:06 AM PT 11-28 (122 s). 7 such freezes in 24 h estate-wide,
-- 2 of them this job. The 240 s budget is deliberate and stays needed (20260920175200: when ts_listings falls behind,
-- the tick needs > 120 s and a 120 s cap rolls every delta back forever), so the budget moves to the ROLE:
-- cron_heavy (600 s role default), command ONE statement. atlas_listing_verify_tick is SECURITY DEFINER owned by
-- postgres, so cron_heavy needs only EXECUTE. 14 d of runs: p50 12.8 s, p95 35 s, p99 51 s, max 121 s, 0 failed.
-- pg_cron does not start a job while its previous run is still running, so a 600 s ceiling cannot overlap ticks.
-- Same name, same schedule, same argument; new jobid.
--
-- anon-exec: unchanged (atlas_listing_verify_tick) — GRANT to cron_heavy only; anon EXECUTE asserted false below.
-- REVERT:
--   SET LOCAL ROLE cron_heavy; SELECT cron.unschedule('rpc-ts-listings-atlas-sync'); RESET ROLE;
--   SELECT cron.schedule('rpc-ts-listings-atlas-sync', '1-56/5 * * * *',
--     $$SET statement_timeout = '240s'; SELECT public.atlas_listing_verify_tick(2)$$);
--   REVOKE EXECUTE ON FUNCTION public.atlas_listing_verify_tick(integer) FROM cron_heavy;

DO $mig$
BEGIN
  IF (SELECT command FROM cron.job WHERE jobid = 466)
       IS DISTINCT FROM 'SET statement_timeout = ''240s''; SELECT public.atlas_listing_verify_tick(2)'
     OR (SELECT username FROM cron.job WHERE jobid = 466) IS DISTINCT FROM 'postgres'
     OR (SELECT schedule FROM cron.job WHERE jobid = 466) IS DISTINCT FROM '1-56/5 * * * *' THEN
    RAISE EXCEPTION 'jobid 466 is not the job this migration was written against — re-read cron.job';
  END IF;
END
$mig$;

GRANT EXECUTE ON FUNCTION public.atlas_listing_verify_tick(integer) TO cron_heavy;

SELECT cron.unschedule(466);

SET LOCAL ROLE cron_heavy;
SELECT cron.schedule('rpc-ts-listings-atlas-sync', '1-56/5 * * * *',
  $$SELECT public.atlas_listing_verify_tick(2)$$);
RESET ROLE;

DO $mig$
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-ts-listings-atlas-sync'
        AND username = 'cron_heavy' AND schedule = '1-56/5 * * * *' AND active
        AND command = 'SELECT public.atlas_listing_verify_tick(2)') <> 1 THEN
    RAISE EXCEPTION 'post-condition: the cron_heavy job did not land exactly once';
  END IF;
  IF has_function_privilege('anon', 'public.atlas_listing_verify_tick(integer)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.atlas_listing_verify_tick(integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon/authenticated EXECUTE on atlas_listing_verify_tick';
  END IF;
END
$mig$;

-- READ BACK 2026-11-30 7:28 AM PT, PRODUCTION CALLER: jobid 969 (cron_heavy) ran 7:26:00 PT, succeeded in 23 s,
-- '1 row'; pipeline_runs 'ts-listings-atlas-sync' ok at 7:26:00.
