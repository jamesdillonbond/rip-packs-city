-- audit_20261207_parallel_on_base_watch_off_the_01utc_hour
-- 2026-12-07 ~9:05 PM PT (Claude Code local, attended). Inbox 2026-12-08 (daytime monitor 8:10 PM PT):
-- `topshot-parallel-on-base-watch` logged ok=false (statement timeout, 120 s) on its 5:27 PM PT tick on
-- 12-06 AND 12-07; the other ticks were fine.
-- MEASURED, not inferred:
--   * Quiet-window cost: check_topshot_parallel_sales_on_base(7) took 10.3 s at 8:55 PM PT (DO block,
--     rolled back). pg_stat_statements: 94 calls, mean 26 s, 174k buffers/call (17k read). Well under 120 s.
--   * 20 days of cron.job_run_details for job 885: the 01 UTC (5:27 PM PT) tick is the slowest of the four
--     on almost every day since 11-26 (36, 48, 81, 74, 50, 100 ... 121, 130 s) while the 07/13/19 ticks
--     ran 20-47 s. pg_cron records "succeeded" because the function catches its own timeout and logs it.
--   * 7-day busy-seconds by UTC hour: 01 UTC = 8,174 busy-s/day and 73 failed runs (the most of any hour).
--     Hour set {1,7,13,19} = 23,218 busy-s/day, 74 failures; {2,8,14,20} = 21,056, 6 failures.
--   * Startup-timeout spells (>=3 in an hour, 7 days): 12-04 4 AM, 12-06 7 PM, 12-07 1 AM, 12-07 5 PM PT
--     -- so 5 PM is not a nightly spell; the 01 UTC hour is a persistently loaded one.
-- WHAT. Same job name and command, hour set moved one hour later: `27 2,8,14,20 * * *`
-- (6:27 PM / 12:27 AM / 6:27 AM / 12:27 PM PST). Timeout unchanged (the read is 10 s quiet).
-- cron.alter_job is refused for this role, so unschedule + schedule as postgres (jobid changes).
-- Revert: SELECT cron.unschedule('rpc-topshot-parallel-on-base-watch');
--         SELECT cron.schedule('rpc-topshot-parallel-on-base-watch', '27 1,7,13,19 * * *',
--                              'SELECT public.check_topshot_parallel_sales_on_base(7);');

SET LOCAL lock_timeout = '3s';

DO $mig$
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-topshot-parallel-on-base-watch' AND username = 'postgres'
        AND schedule = '27 1,7,13,19 * * *'
        AND command = 'SELECT public.check_topshot_parallel_sales_on_base(7);') <> 1 THEN
    RAISE EXCEPTION 'expected exactly one postgres-owned rpc-topshot-parallel-on-base-watch at 27 1,7,13,19: re-read cron.job';
  END IF;
END
$mig$;

SELECT cron.unschedule('rpc-topshot-parallel-on-base-watch');
SELECT cron.schedule('rpc-topshot-parallel-on-base-watch', '27 2,8,14,20 * * *',
  'SELECT public.check_topshot_parallel_sales_on_base(7);');

DO $mig$
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-topshot-parallel-on-base-watch'
        AND username = 'postgres' AND schedule = '27 2,8,14,20 * * *' AND active
        AND command = 'SELECT public.check_topshot_parallel_sales_on_base(7);') <> 1
     OR (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-topshot-parallel-on-base-watch') <> 1 THEN
    RAISE EXCEPTION 'post-condition: the moved job did not land exactly once';
  END IF;
END
$mig$;
