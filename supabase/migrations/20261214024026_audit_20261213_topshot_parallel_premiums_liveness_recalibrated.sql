-- audit_20261213_topshot_parallel_premiums_liveness_recalibrated
--
-- 2026-12-13 (~6:45 PM PT; Claude Code cloud; Trevor: "You do it", the held re-baseline of inbox
-- 2026-12-13T1635Z item 3). public_board_slow_count = 1 on the quiet 3:28 AM PT sweep was
-- v_topshot_parallel_premiums at 9,909 ms against max_ms 9100.
-- Its calibration (2026-08-01) was 3,670 rows / 498 ms. The board now has 5,506-5,515 rows. 7-day history
-- (public_board_liveness_history, 28 probes): p50 4,400 ms, p90 12,553, max 18,128, 0 errors. 7 of 28 breached 9100,
-- so the arm was flagging ordinary variance. The page is snapshot-backed (insights-parallel-premiums-snapshot-ladder),
-- so the live probe guards the snapshot writer, not visitors.
--
-- WHAT. Re-apply the arm's own rule to today's population (the 20261119130000 precedent): max_ms = 6x p50 =
-- 26,400 -> the 25000 cap; min_rows = 25% of 5,506 = 1,377. No warm EXPLAIN was taken, to stay within the
-- one-heavy-read pacing rule: 28 production probes measure more than one EXPLAIN would.
--
-- REVERT: UPDATE public.public_board_liveness_watchlist SET max_ms = 9100, min_rows = 917,
--   note = substring(note FROM position('Previous note: ' IN note) + 15)
--  WHERE view_name = 'v_topshot_parallel_premiums';

UPDATE public.public_board_liveness_watchlist
   SET max_ms = 25000,
       min_rows = 1377,
       note = 'RECALIBRATED 2026-12-13 PT: max_ms 9100 -> 25000, min_rows 917 -> 1377. The board grew from 3,670 rows (08-01 calibration) to 5,506-5,515; 7-day history 28 probes p50 4,400 ms, p90 12,553, max 18,128, 0 errors; 7 of 28 breached 9100, so the arm flagged ordinary variance (inbox 2026-12-13T1635Z item 3). Same rules on the current population: 6x p50 = 26,400 -> the 25000 cap; 25% of 5,506 = 1,377. Page is snapshot-backed (insights-parallel-premiums-snapshot-ladder), so the live probe guards the snapshot writer, not visitors. Previous note: ' || note
 WHERE view_name = 'v_topshot_parallel_premiums' AND max_ms = 9100 AND min_rows = 917;
