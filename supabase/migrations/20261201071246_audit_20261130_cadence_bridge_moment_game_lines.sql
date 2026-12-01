-- 2026-11-30 ~11:15 PM PT · dated cadence bridge for moment-game-lines (Sentinel Cadence Collapse, 11:04 PM PT:
-- "moment-game-lines at 2% of baseline (2/day vs 127)").
--
-- Not a failure: pg_cron 930 (dispatch) and 931 (drain) succeeded 144/144 each in the 24 h to 11:10 PM PT, and
-- moment_gamelog_targets() returns 0 — every covered game already has its line. moment_gamelog_drain logs a run
-- ONLY when it drained requests (`if v_reqs = 0 then return` before log_pipeline_run), so once the launch backlog
-- drained (pipeline_runs_daily: 127 runs / 17,401 lines on 11-26 UTC, then nothing until 1 run / 8 lines on 12-01)
-- the logged count follows new games, not the schedule. The 14 d baseline still holds 11-26.
-- Bridge only: lapses when the baseline window [today-17, today-3) is post-drain (12-14). Same shape as the
-- espn-athlete-bio / espn-search-crosswalk bridges (retired 20261201022400) and panini-soccer-season-lines.
--
-- REVERT: DELETE FROM public.cadence_exempt_lanes WHERE pipeline_pattern = 'moment-game-lines';

INSERT INTO public.cadence_exempt_lanes (pipeline_pattern, reason, evidence, review_by) VALUES
  ('moment-game-lines',
   'Demand-driven: moment_gamelog_drain logs a run ONLY when it drained requests. The launch backfill (lane shipped 2026-11-25) drained on 11-26; the 14 d baseline still holds that day. Bridge only: lapses when the baseline is post-drain.',
   'Sentinel 2026-11-30 11:04 PM PT: observed 2/day vs baseline 127/day. pipeline_runs_daily 127 runs / 17,401 lines (11-26), 1 run / 8 lines (12-01). Jobs 930/931 144/144 succeeded in 24 h; moment_gamelog_targets() = 0. Baseline window post-drain from 12-14.',
   DATE '2026-12-14')
ON CONFLICT DO NOTHING;
