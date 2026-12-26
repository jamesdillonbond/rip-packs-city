-- audit_20261226_board_liveness_two_floor_budgets_rebaselined
--
-- APPLIED 2026-12-26 7:45 AM PT (Claude Code cloud, evening-audit thread) on Trevor's "Fix it all" of ~7:43 AM PT;
-- production recorded it as version 20261226154517. The "Written" and "When applied" lines below are as queued.
-- Written 2026-12-26 ~1:30 AM PT (Claude Code cloud, evening-audit thread). Production was read, not written.
-- When applied: name the migration audit_20261226_board_liveness_two_floor_budgets_rebaselined and copy this
-- file to supabase/migrations/<recorded version>_<that name>.sql.
--
-- WHY. The sentinel's Trust Health arm has read public_board_slow_count = 1 (breach at 1) since the
-- 10:28 PM PT sweep on 12-25. The board over its budget is candy_offer_spread_board: 4,152 ms against
-- max_ms 3000. (The 1:04 AM overnight handoff names v_topshot_parallel_premiums at 8,456 ms. That board's
-- budget is 25000 since 20261214024026 and it was inside it; public_board_liveness_probe counts
-- elapsed_ms > max_ms, not the slowest board.)
--   * 14 days of public_board_liveness_history, 56 sweeps of 48 boards: the metric breached on 25 sweeps.
--     On 17 of those 25 the only boards over budget were candy_offer_spread_board and
--     topshot_2025_rookie_cohort_stats, both on the 3000 ms FLOOR of the calibration rule.
--   * candy_offer_spread_board: 56 probes, p50 2,543 ms, p90 13,234, max 17,535, 0 errors; over 3000 on
--     21 of 56. Its own work is small: EXPLAIN (ANALYZE, BUFFERS) at about 1:24 AM PT 12-26 read 46,506 blocks
--     (147 from disk) in 155 ms. The sweep reads it cold, after 40-odd other boards in the same minute.
--     Its watchlist note of 12-16 left max_ms alone because "one post-fix sample is too few to
--     re-baseline"; there are 37 since.
--   * topshot_2025_rookie_cohort_stats: 56 probes, p50 1,571 ms, p90 4,580, max 10,134, 0 errors; over
--     3000 on 12 of 56. Since 12-26 12:03 AM PT the Rookie boards read their header figures from the
--     stored board copy, so this view is read by the 15-minute refresh and this probe, not by visitors.
--   * docs/reference/trust-board-and-safety.md (2026-09-19): public_board_slow_count is a saturation
--     instrument; a board whose p50 sits just under its budget makes it flag ordinary variance.
--
-- WHAT. The arm's own rule (6 x the 7-day probe p50, floor 3000, cap 25000; precedents 20261119130000 and
-- 20261214024026) applied to the last 7 days (28 probes each, read 1:25 AM PT 12-26):
--   candy_offer_spread_board          p50 2,226 ms  ->  13,356  ->  max_ms 13000
--   topshot_2025_rookie_cohort_stats  p50 1,740 ms  ->  10,440  ->  max_ms 10000
-- min_rows is not changed on either row.
--
-- WHAT TO EXPECT. Replayed over the same 56 sweeps, the metric breaches on 10 (25 today): 6 where
-- candy_offer_spread_board passed 13 s, 1 where the rookie view passed 10 s, and the sweeps where other
-- boards were over. Those are the saturated sweeps the instrument is for.
--
-- WHAT IT COSTS. A regression that takes candy_offer_spread_board from its usual 0.4 to 4 s to between
-- 3 and 13 s on every sweep would no longer breach. public_board_liveness_history still records every
-- probe, so the p50 stays readable; nothing reads it automatically. A statement timeout (57014) and an
-- empty or short board still count as before.
--
-- THE OTHER WAY. Leave both rows and acknowledge the arm on the Sentinel. It will then read WARN on
-- about 4 sweeps in 10.
--
-- CHECK AFTER APPLYING (read-only):
--   select view_name, max_ms, min_rows, left(note, 60) from public.public_board_liveness_watchlist
--    where view_name in ('candy_offer_spread_board', 'topshot_2025_rookie_cohort_stats');
--   The metric itself moves at the next sweep (4:28 PM, 10:28 PM, 6:28 AM, 12:28 PM PT) and the trust
--   refresh after it.
--
-- REVERT:
--   UPDATE public.public_board_liveness_watchlist SET max_ms = 3000,
--     note = substring(note FROM position('Previous note: ' IN note) + 15)
--    WHERE view_name IN ('candy_offer_spread_board', 'topshot_2025_rookie_cohort_stats')
--      AND note LIKE 'RECALIBRATED 2026-12-26 PT:%';

UPDATE public.public_board_liveness_watchlist
   SET max_ms = 13000,
       note = 'RECALIBRATED 2026-12-26 PT: max_ms 3000 -> 13000. 14-day history 56 probes: p50 2,543 ms, p90 13,234, max 17,535, 0 errors; over 3000 on 21 of 56, so the arm flagged ordinary variance. The board''s own work is 46,506 blocks and 155 ms warm (EXPLAIN about 1:24 AM PT 12-26); the sweep reads it cold. Same rule on the last 7 days: 6x the probe p50 (2,226 ms over 28 probes) = 13,356. min_rows unchanged. Previous note: ' || note
 WHERE view_name = 'candy_offer_spread_board' AND max_ms = 3000;

UPDATE public.public_board_liveness_watchlist
   SET max_ms = 10000,
       note = 'RECALIBRATED 2026-12-26 PT: max_ms 3000 -> 10000. 14-day history 56 probes: p50 1,571 ms, p90 4,580, max 10,134, 0 errors; over 3000 on 12 of 56. Since 12-26 the Rookie boards read their header figures from the stored board copy, so this view is read by the 15-minute refresh and this probe, not by visitors. Same rule on the last 7 days: 6x the probe p50 (1,740 ms over 28 probes) = 10,440. min_rows unchanged. Previous note: ' || coalesce(note, '')
 WHERE view_name = 'topshot_2025_rookie_cohort_stats' AND max_ms = 3000;

DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM public.public_board_liveness_watchlist
   WHERE (view_name = 'candy_offer_spread_board' AND max_ms = 13000)
      OR (view_name = 'topshot_2025_rookie_cohort_stats' AND max_ms = 10000);
  IF n <> 2 THEN
    RAISE EXCEPTION 'expected both rows re-baselined, found % (a row was not at max_ms 3000: re-read it before applying)', n;
  END IF;
END $$;
