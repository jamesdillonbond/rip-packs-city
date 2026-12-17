-- audit_20261216_candy_offer_spread_liveness_min_rows_recalibrated
--
-- 2026-12-16 (~5:23 PM PT; Claude Code cloud; Trevor "Keep going"). APPLIED as version 20261217012314; read back min_rows 647.
--
-- WHY. The candy_offer_spread_board watch row carried min_rows = 5 from 11-10, when the board held 22 rows. It now holds
-- 2,351-2,735 (public_board_liveness_history, 7 days, 28 probes, p50 2,587, 0 errors). A floor of 5 could not see a
-- collapse to 10 rows, i.e. the arm was silent about the failure it exists to catch.
-- WHAT. The arm's own rule (25 % of the population; precedent 20261214024026) on today's population: 25 % of 2,587 = 647.
-- max_ms stays 3000: the 20261216205138 floor-once view change dropped the first production probe to 1,042 ms (from
-- 3,349-3,701 ms), and one post-fix sample is too few to re-baseline.
--
-- REVERT: UPDATE public.public_board_liveness_watchlist SET min_rows = 5,
--   note = substring(note FROM position('Previous note: ' IN note) + 15)
--  WHERE view_name = 'candy_offer_spread_board';

UPDATE public.public_board_liveness_watchlist
   SET min_rows = 647,
       note = 'RECALIBRATED 2026-12-16 PT: min_rows 5 -> 647. The 11-10 note sized the board at 22 rows; it now carries 2,351-2,735 (7-day history, 28 probes, p50 2,587, 0 errors), so a floor of 5 could not see a collapse to 10 rows. Same rule on the current population: 25% of p50 2,587 = 647. max_ms stays 3000: the 20261216205138 floor-once view change dropped the first production probe to 1,042 ms (from 3,349-3,701), and one post-fix sample is too few to re-baseline. Previous note: ' || note
 WHERE view_name = 'candy_offer_spread_board' AND min_rows = 5 AND max_ms = 3000;

DO $mig$
BEGIN
  IF (SELECT count(*) FROM public.public_board_liveness_watchlist
       WHERE view_name = 'candy_offer_spread_board' AND min_rows = 647 AND max_ms = 3000 AND is_active) <> 1 THEN
    RAISE EXCEPTION 'post-condition: candy_offer_spread_board watch row did not land at min_rows 647';
  END IF;
END
$mig$;
