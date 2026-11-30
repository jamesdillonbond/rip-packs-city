-- audit_20261130_moment_id_editions_job_runs_as_cron_heavy_single_statement
--
-- 2026-11-30 (PT, ~7:15 AM; Claude Code cloud, autonomous pass).
--
-- WHY. Since 11-29 the whole pg_cron scheduler has frozen every morning at 2:23 AM PT for exactly as long as job
-- 632 `rpc-topshot-moment-id-editions` runs: NO job started between 2:23:00 and 2:24:40 on 11-30 (100 s) or between
-- 2:23:00 and 2:26:51 on 11-29 (231 s), and every job started at 2:23:00 recorded the full gap as its duration. Those
-- two mornings account for 34 of the 44 'job startup timeout' failures in 7 days, i.e. the Sentinel "pg_cron
-- Failures (6h)" WARN that sits over threshold from ~2:30 to ~8:30 AM PT.
--
-- MECHANISM (postgres_logs 11-30): `cron job 632 COMMAND completed: SET` at 10:23:00.338Z, then nothing from the
-- scheduler until the function's statement ended at 10:24:40.218Z (`duration: 99907.890 ms`). 20261128162818 gave the
-- job a `SET statement_timeout = '300s'; SELECT …` prefix (the first freeze is the next morning). In pg_cron's libpq
-- mode, when the launcher reads the first result of a multi-statement command on its own, it waits SYNCHRONOUSLY for
-- the rest — the scheduler is blocked for the remaining statement. Whether it reads the SET result separately is
-- timing-dependent: the 3:13 AM `rpc-chain-arrivals-seed` (same prefix, 209 s) logged no separate SET completion and
-- did not freeze anything (79 jobs started during it). ⚠ So every SET-prefixed long job (39 postgres jobs) carries
-- this hazard; this file fixes the one that is firing.
--
-- WHAT. The budget comes from the ROLE instead of a prefix: `cron_heavy` carries a 600 s role default (database.md),
-- and its 70 jobs all run single-statement commands. refresh_topshot_moment_id_editions() is SECURITY DEFINER owned
-- by postgres, so cron_heavy needs only EXECUTE. Same job name, same schedule (`23 10 * * *` = 2:23 AM PT), new jobid,
-- one statement: `SELECT public.refresh_topshot_moment_id_editions();`.
--
-- anon-exec: unchanged (refresh_topshot_moment_id_editions) — GRANT to cron_heavy only; anon EXECUTE asserted false below.
-- REVERT:
--   SET LOCAL ROLE cron_heavy; SELECT cron.unschedule('rpc-topshot-moment-id-editions'); RESET ROLE;
--   SELECT cron.schedule('rpc-topshot-moment-id-editions', '23 10 * * *',
--     $$SET statement_timeout = '300s'; SELECT public.refresh_topshot_moment_id_editions();$$);
--   REVOKE EXECUTE ON FUNCTION public.refresh_topshot_moment_id_editions() FROM cron_heavy;

DO $mig$
BEGIN
  IF (SELECT command FROM cron.job WHERE jobid = 632)
       IS DISTINCT FROM 'SET statement_timeout = ''300s''; SELECT public.refresh_topshot_moment_id_editions();'
     OR (SELECT username FROM cron.job WHERE jobid = 632) IS DISTINCT FROM 'postgres' THEN
    RAISE EXCEPTION 'jobid 632 is not the job this migration was written against — re-read cron.job';
  END IF;
END
$mig$;

GRANT EXECUTE ON FUNCTION public.refresh_topshot_moment_id_editions() TO cron_heavy;

SELECT cron.unschedule(632);

SET LOCAL ROLE cron_heavy;
SELECT cron.schedule('rpc-topshot-moment-id-editions', '23 10 * * *',
  $$SELECT public.refresh_topshot_moment_id_editions();$$);
RESET ROLE;

DO $mig$
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-topshot-moment-id-editions'
        AND username = 'cron_heavy' AND schedule = '23 10 * * *' AND active
        AND command = 'SELECT public.refresh_topshot_moment_id_editions();') <> 1 THEN
    RAISE EXCEPTION 'post-condition: the cron_heavy job did not land exactly once';
  END IF;
  IF has_function_privilege('anon', 'public.refresh_topshot_moment_id_editions()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.refresh_topshot_moment_id_editions()', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon/authenticated EXECUTE on refresh_topshot_moment_id_editions';
  END IF;
END
$mig$;
