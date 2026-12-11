-- 2026-12-10 (Cowork cloud, 4:25 PM PT; Trevor: "check sentinel status").
--
-- Sentinel 4:04 PM PT, Cadence Collapse: "1 cadence exemption(s) LAPSED and are no longer suppressing:
-- panini-sale-feed-status-refresh (due 2026-12-10) — review or extend them." A lapsed row floors that arm at
-- WARN until someone reviews it.
--
-- Review: the row was a BRIDGE for the 2026-11-28 cadence cut (job hourly -> every 3 h), written to lapse once
-- the 14-day baseline held only three-hourly days, "i.e. from 12-10". It has lapsed, it is no longer suppressing,
-- and the same sentinel run says "no lane is running below its own cadence" (208 lanes inspected). The lane runs
-- 8 a day, all ok (12-08 8/8, 12-09 8/8; job 983, `53 */3 * * *`, active). The bridge has done its job: retire it.
--
-- Read back after apply (20261211002549, 4:25 PM PT): 0 rows left for the pattern; 1 exemption remains
-- (moment-game-lines, review_by 2026-12-14).
--
-- Revert (the row as it stood, read 4:24 PM PT):
--   INSERT INTO public.cadence_exempt_lanes (pipeline_pattern, reason, evidence, review_by, created_at) VALUES (
--     'panini-sale-feed-status-refresh',
--     'Cadence deliberately cut 3x on 2026-11-28 (20261128224649: job 714 hourly -> every 3 h at :53). The 14 d baseline median still holds the hourly rate, so the arm reads a planned change as a collapse. Bridge only: lapses when the baseline is clean.',
--     'Sentinel 2026-11-30 4:13 AM PT: observed 8/day vs baseline 24/day, ratio 0.33. pipeline_runs_daily: 22-24/day through 11-27, 20 (11-28), 8 (11-29), all ok. Median drops once >= 8 three-hourly days are inside [today-17, today-3), i.e. from 12-10. Pipeline Silence watchlist 545/725 min.',
--     '2026-12-10', '2026-11-30T13:10:38.877213+00:00');

DELETE FROM public.cadence_exempt_lanes
 WHERE pipeline_pattern = 'panini-sale-feed-status-refresh'
   AND review_by = DATE '2026-12-10';
