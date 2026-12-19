-- 2026-12-19 ~11:10 AM PT (Claude Code cloud; Trevor: "Do not stop until there are no remaining sentinel issues").
--
-- Sentinel 10:04 AM PT, Cadence Collapse (WARN):
--   "sold-pack-opener-names at 33% of baseline (8/day vs 24)"
--   "1 cadence exemption(s) LAPSED and are no longer suppressing: moment-game-lines (due 2026-12-14, 5d ago)"
--
-- 1) sold-pack-opener-names: a PLANNED cut, not a collapse. Job 952 moved from hourly to every 3 h on
--    2026-12-13 (migration 20261213152206, ledger 12-13 7:23 AM PT: 49 s / 226k buffers per run, 13 names in
--    30 h, 5 runs in 72 h killed at 120 s). No bridge was added at the time. pipeline_runs_daily: 24/day through
--    12-12, 17 on 12-13, then 8/day 12-14 → 12-18 (ok 6-8 each). The 14-day baseline median still holds the hourly
--    days; it drops once >= 8 three-hourly days sit inside [today-17, today-3), i.e. from 12-25. Bridge only,
--    review_by 2026-12-26: same shape as the panini-sale-feed-status-refresh bridge (retired 20261211002549).
--
-- 2) moment-game-lines: the bridge (20261201071246) lapsed on 12-14 and is no longer suppressing anything; the
--    same 10:04 AM run does not list this lane as below its cadence. The lane is demand-driven (logs only when it
--    drains: 12-10 61 runs, 12-15 2, 12-17 61, all ok). Retire the row.
--
-- REVERT:
--   DELETE FROM public.cadence_exempt_lanes WHERE pipeline_pattern = 'sold-pack-opener-names' AND review_by = DATE '2026-12-26';
--   and re-run the INSERT in 20261201071246_audit_20261130_cadence_bridge_moment_game_lines.sql (review_by 2026-12-14).

INSERT INTO public.cadence_exempt_lanes (pipeline_pattern, reason, evidence, review_by) VALUES
  ('sold-pack-opener-names',
   'Cadence deliberately cut 3x on 2026-12-13 (20261213152206: job 952 hourly -> every 3 h at :17). The 14 d baseline median still holds the hourly rate, so the arm reads a planned change as a collapse. Bridge only: lapses when the baseline is clean.',
   'Sentinel 2026-12-19 10:04 AM PT: observed 8/day vs baseline 24/day, ratio 0.33. pipeline_runs_daily: 24/day through 12-12, 17 (12-13), 8/day 12-14..12-18, ok 6-8. Median drops once >= 8 three-hourly days are inside [today-17, today-3), i.e. from 12-25.',
   DATE '2026-12-26')
ON CONFLICT DO NOTHING;

DELETE FROM public.cadence_exempt_lanes
 WHERE pipeline_pattern = 'moment-game-lines'
   AND review_by = DATE '2026-12-14';
