-- audit_20261221_pack_pulls_id_neighbours_runs_as_cron_heavy
--
-- 2026-12-21 ~7:10 PM PT (Claude Code cloud session; Trevor: "Keep going").
--
-- Follow-up to 20261221234355 (~3:45 PM PT), which moved job 633 `rpc-pack-pulls-id-neighbours` to
-- `4 3-21/6 * * *` UTC, off the hours its kills had clustered in. Its stated watch, the 7:04 PM PT run,
-- FAILED: `canceling statement due to statement timeout` at 120 s. Nothing else was running then (the only
-- other job > 20 s in that window ran 21 s). So the kill is not a collision: the run sits near its limit
-- on its own (1:04 PM PT today 57 s; 10:04 AM killed), and a cold cache tips it over. The move was the wrong lever.
--
-- The limit: the job runs as `postgres`, whose statement_timeout is the database default, 120 s. The
-- function's own `SET statement_timeout = 300s` is inert under pg_cron (CLAUDE.md: Database). The
-- established lever is the job's ROLE: `cron_heavy` carries statement_timeout 600 s (the Panini analytics
-- job made the same move, 20261221235714). The function is SECURITY DEFINER, so cron_heavy only needs EXECUTE;
-- it takes an advisory xact lock, so a slow run cannot overlap the next one. The body is NOT changed
-- (it is pinned by supabase/tests/name_pack_pulls_by_id_neighbours.sql). Schedule and command unchanged;
-- the job gets a new jobid because pg_cron keys a job by jobname + username.
--
-- VERIFY: the 1:04 AM PT run (09:04 UTC) succeeds under cron_heavy and a `pack-pulls-id-neighbours`
-- pipeline_runs row lands.
--
-- REVERT:
--   SET LOCAL ROLE cron_heavy; SELECT cron.unschedule('rpc-pack-pulls-id-neighbours'); RESET ROLE;
--   SELECT cron.schedule('rpc-pack-pulls-id-neighbours', '4 3-21/6 * * *', 'SELECT public.name_pack_pulls_by_id_neighbours();');
--   REVOKE EXECUTE ON FUNCTION public.name_pack_pulls_by_id_neighbours() FROM cron_heavy;

DO $$
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-pack-pulls-id-neighbours' AND username = 'postgres'
        AND schedule = '4 3-21/6 * * *' AND active AND command = 'SELECT public.name_pack_pulls_by_id_neighbours();') <> 1 THEN
    RAISE EXCEPTION 'pre-condition: expected one active postgres rpc-pack-pulls-id-neighbours on 4 3-21/6';
  END IF;
END $$;

GRANT EXECUTE ON FUNCTION public.name_pack_pulls_by_id_neighbours() TO cron_heavy;

SELECT cron.unschedule('rpc-pack-pulls-id-neighbours');

SET LOCAL ROLE cron_heavy;
SELECT cron.schedule('rpc-pack-pulls-id-neighbours', '4 3-21/6 * * *', 'SELECT public.name_pack_pulls_by_id_neighbours();');
RESET ROLE;

DO $$
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-pack-pulls-id-neighbours') <> 1
     OR (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-pack-pulls-id-neighbours' AND username = 'cron_heavy' AND active
           AND schedule = '4 3-21/6 * * *' AND command = 'SELECT public.name_pack_pulls_by_id_neighbours();') <> 1 THEN
    RAISE EXCEPTION 'post-condition: exactly one rpc-pack-pulls-id-neighbours job, cron_heavy, same schedule, same command';
  END IF;
  IF NOT has_function_privilege('cron_heavy', 'public.name_pack_pulls_by_id_neighbours()', 'execute') THEN
    RAISE EXCEPTION 'cron_heavy cannot execute name_pack_pulls_by_id_neighbours';
  END IF;
END $$;
