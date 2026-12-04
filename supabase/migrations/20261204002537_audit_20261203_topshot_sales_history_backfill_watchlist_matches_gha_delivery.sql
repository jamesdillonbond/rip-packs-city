-- audit_20261203_topshot_sales_history_backfill_watchlist_matches_gha_delivery
--
-- 2026-12-03 ~4:26 PM PT (Claude Code, laptop). Closes inbox 2026-12-03T1617Z.
-- `topshot-sales-history-backfill` trips `cron_silent` (info) on healthy ticks. Its watchlist row was
-- seeded 2026-09-04 at max_silent_minutes=1014 from a 14-day profile (max gap 338 min, ~5-8 runs/day).
-- Re-derived 12-03: the lane is a GitHub-scheduled queue drain (topshot-sales-history-backfill.yml asks
-- 96/day); GitHub now delivers it ~1/day (12-02: 1, 12-03: 1; 3-5/day through 11-29), so observed gaps
-- are 1,135-1,521 min, every run ok, rows_written 0 on every day for 90 days (queue_empty). The filing's
-- suggested 1,300-1,500 is already exceeded by the 12-02 -> 12-03 gap (1,521 min).
-- Scheduler delivery itself is watched repo-wide by rpc_gha_schedule_watchdog() (gha-schedule-heartbeat),
-- so this row only needs to catch the LANE dying while delivery is fine. 48 h for both arms: above the
-- observed max with room for one missed day, still inside pipeline_runs' ~73 h retention (a threshold past
-- retention cannot be watched, #56). Severity stays info.
-- Revert: UPDATE public.pipeline_cadence_watchlist SET max_silent_minutes = 1014, max_minutes_without_success = 2028
--         WHERE pipeline = 'topshot-sales-history-backfill';

UPDATE public.pipeline_cadence_watchlist
   SET max_silent_minutes = 2880,
       max_minutes_without_success = 2880,
       notes = notes || ' | 2026-12-03: raised 1014/2028 -> 2880/2880 (48 h). GitHub delivers this workflow ~1/day since 12-02 (gaps 1,135-1,521 min, all ok, queue empty 90 d); delivery is watched by rpc_gha_schedule_watchdog. Inbox 2026-12-03T1617Z.'
 WHERE pipeline = 'topshot-sales-history-backfill';

DO $$
BEGIN
  IF (SELECT max_silent_minutes FROM public.pipeline_cadence_watchlist
       WHERE pipeline = 'topshot-sales-history-backfill') IS DISTINCT FROM 2880 THEN
    RAISE EXCEPTION 'watchlist row not updated';
  END IF;
END $$;
