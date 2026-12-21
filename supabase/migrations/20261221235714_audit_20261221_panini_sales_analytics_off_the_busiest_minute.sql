-- audit_20261221_panini_sales_analytics_off_the_busiest_minute — 2026-12-21 ~3:57 PM PT (Claude Code cloud,
-- autonomous pass; Trevor "Keep going" / "Don't stop"). Ready-queue item "job 984 at :02" (P3, open 4 nights).
--
-- WHY: job 984 `rpc-panini-sales-analytics-refresh` (`2,32 * * * *`, cron_heavy) does the same work every call
-- (`panini_sales_analytics(30)`), but its :02 runs are slower. 3 days of cron.job_run_details, 72 runs each:
--   :02  p50 49 s, p90 137 s, 1 kill at 600 s
--   :32  p50 32 s, p90  54 s, 1 kill at 600 s
-- Other pg_cron jobs' runtime (runs > 5 s) inside [m, m+3) of every hour, averaged over the same 72 hours:
--   :02 342 s (p90 640)   :32 246 s (p90 474)   :56 263 s (p90 420)   :55 262   :33 226   :03 287   :25 436
-- :02 is the busiest minute measured; :56 has 23 % less overlap on average and 34 % less at p90. Job 1046
-- (`panini-deal-board-all-mv`, the job moved off 984's minutes on 12-18) runs at :54 with p50 39 s / p90 73 s, so it
-- is normally done before :56. The 12-18 notes found the :02 slowness was NOT the 1046 collision and that the 10 PM
-- 544 s run sat on an fsync stall; this is a contention lever only, sized on the overlap read above.
--
-- WHAT: schedule `2,32` -> `32,56`. Gaps become 24 / 36 min (from 30 / 30). Same name, command and role
-- (cron_heavy, 600 s); the job id changes because a cron_heavy job is rescheduled under its own role.
-- anon-exec: not applicable — no function created or re-granted.
--
-- REVERT: SET LOCAL ROLE cron_heavy; SELECT cron.unschedule('rpc-panini-sales-analytics-refresh');
--   SELECT cron.schedule('rpc-panini-sales-analytics-refresh', '2,32 * * * *', 'SELECT public.refresh_panini_sales_analytics();');

DO $$
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-panini-sales-analytics-refresh' AND username = 'cron_heavy'
        AND schedule = '2,32 * * * *' AND active AND command = 'SELECT public.refresh_panini_sales_analytics();') <> 1 THEN
    RAISE EXCEPTION 'pre-condition: expected one active cron_heavy rpc-panini-sales-analytics-refresh on 2,32';
  END IF;
END $$;

SET LOCAL ROLE cron_heavy;
SELECT cron.unschedule('rpc-panini-sales-analytics-refresh');
SELECT cron.schedule('rpc-panini-sales-analytics-refresh', '32,56 * * * *', 'SELECT public.refresh_panini_sales_analytics();');
RESET ROLE;

DO $$
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-panini-sales-analytics-refresh') <> 1
     OR (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-panini-sales-analytics-refresh' AND username = 'cron_heavy' AND active
           AND schedule = '32,56 * * * *' AND command = 'SELECT public.refresh_panini_sales_analytics();') <> 1 THEN
    RAISE EXCEPTION 'post-condition: exactly one rpc-panini-sales-analytics-refresh job, cron_heavy, new schedule, same command';
  END IF;
END $$;
