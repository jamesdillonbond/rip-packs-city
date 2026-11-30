-- audit_20261130_two_cadence_bridges_soccer_backfill_and_sale_feed_3h
--
-- 2026-11-30 ~5:20 AM PT (Claude Code cloud, autonomous pass). Sentinel 4:13 AM PT WARN "Cadence Collapse: 2 lane(s)
-- running below their own cadence: panini-soccer-season-lines at 4% of baseline (4/day vs 105);
-- panini-sale-feed-status-refresh at 33% of baseline (8/day vs 24)". Both are PLANNED rate changes the 14 d baseline
-- median has not caught up with; neither lane is sick (pipeline_runs: every run ok).
--
-- panini-soccer-season-lines (20261126184303): demand-driven — the drain logs only when it drained requests. Launch
--   backfill 105 runs (11-26), 61 (11-27), then 2/day (11-28, 11-29, 11-30, all ok). The arm's baseline is the
--   MEDIAN of runs/day over the days present in [today-17, today-3); it falls to the post-backfill rate once the
--   three post-drain days (11-28..11-30) outnumber the two launch days inside the window: 12-04.
-- panini-sale-feed-status-refresh (job 714): moved hourly -> every 3 h at :53 on 11-28 (20261128224649, commit
--   fc5f89c32), which owed this bridge and did not carry one. 24/day through 11-27, 20 on 11-28, 8 from 11-29. The
--   median falls once >= 8 three-hourly days (11-29 ..) are inside the 14-day window: 12-10. Pipeline Silence keeps
--   watching it (watchlist 545 silent / 725 without success).
--
-- REVERT:
--   DELETE FROM public.cadence_exempt_lanes WHERE pipeline_pattern IN ('panini-soccer-season-lines', 'panini-sale-feed-status-refresh');
INSERT INTO public.cadence_exempt_lanes (pipeline_pattern, reason, evidence, review_by) VALUES
  ('panini-soccer-season-lines',
   'Demand-driven: espn_soccer_athlete_stats_drain logs a run ONLY when it drained requests. The launch backfill (lane shipped 2026-11-26) has drained; the 14 d baseline median still holds the launch days. Bridge only: lapses when the baseline is post-drain.',
   'Sentinel 2026-11-30 4:13 AM PT: observed 4/day vs baseline 105/day. pipeline_runs_daily runs 105 (11-26), 61 (11-27), 2 (11-28), 2 (11-29), 2 (11-30 partial), every run ok. Median over [today-17, today-3) is post-drain from 12-04.',
   DATE '2026-12-04'),
  ('panini-sale-feed-status-refresh',
   'Cadence deliberately cut 3x on 2026-11-28 (20261128224649: job 714 hourly -> every 3 h at :53). The 14 d baseline median still holds the hourly rate, so the arm reads a planned change as a collapse. Bridge only: lapses when the baseline is clean.',
   'Sentinel 2026-11-30 4:13 AM PT: observed 8/day vs baseline 24/day, ratio 0.33. pipeline_runs_daily: 22-24/day through 11-27, 20 (11-28), 8 (11-29), all ok. Median drops once >= 8 three-hourly days are inside [today-17, today-3), i.e. from 12-10. Pipeline Silence watchlist 545/725 min.',
   DATE '2026-12-10')
ON CONFLICT (pipeline_pattern) DO NOTHING;
