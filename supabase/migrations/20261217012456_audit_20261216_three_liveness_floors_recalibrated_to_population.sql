-- audit_20261216_three_liveness_floors_recalibrated_to_population
--
-- 2026-12-16 (~5:25 PM PT; Claude Code cloud; Trevor "Keep going"). APPLIED as version 20261217012456; read back.
--
-- WHY. A sweep after 20261217012314 (candy_offer_spread_board 5 -> 647) compared every active watch row's min_rows with the
-- arm's own rule (25 % of the population) on 7 days of public_board_liveness_history (28 probes each, 0 errors). Three more
-- rows sat 4x+ below the rule, sized on 08-01 / 11-28 populations that have since grown:
--   candy_special_serials_board  151 -> 9,715   (p50 38,860 rows; min seen 38,830)
--   mv_insights_trophies          206 -> 2,264   (p50  9,058; min seen  8,796)
--   candy_holder_board             93 ->   443   (p50  1,772; min seen  1,745)
-- public_board_liveness_probe() counts row_count < min_rows as an EMPTY board, so a floor far below the population
-- cannot see a collapse to a small fraction of it. Every current count is well above its new floor.
-- max_ms unchanged on all three.
--
-- REVERT: UPDATE public.public_board_liveness_watchlist w SET min_rows = v.old_min,
--   note = substring(w.note FROM position('Previous note: ' IN w.note) + 15)
--   FROM (VALUES ('candy_special_serials_board',151),('mv_insights_trophies',206),('candy_holder_board',93)) v(view_name, old_min)
--  WHERE w.view_name = v.view_name;

UPDATE public.public_board_liveness_watchlist w
   SET min_rows = v.new_min,
       note = 'RECALIBRATED 2026-12-16 PT: min_rows ' || v.old_min || ' -> ' || v.new_min || ' (25% of the 7-day p50 of ' || v.p50 || ' rows over 28 probes, 0 errors). The old floor came from a much smaller population and sat 4x+ below the rule, so a collapse to a small fraction of the board would not alarm. max_ms unchanged. Previous note: ' || w.note
  FROM (VALUES ('candy_special_serials_board', 151, 9715, 38860),
               ('mv_insights_trophies',        206, 2264,  9058),
               ('candy_holder_board',           93,  443,  1772)) AS v(view_name, old_min, new_min, p50)
 WHERE w.view_name = v.view_name AND w.min_rows = v.old_min;

DO $mig$
BEGIN
  IF (SELECT count(*) FROM public.public_board_liveness_watchlist
       WHERE (view_name, min_rows) IN (('candy_special_serials_board', 9715), ('mv_insights_trophies', 2264), ('candy_holder_board', 443))
         AND is_active) <> 3 THEN
    RAISE EXCEPTION 'post-condition: the three watch rows did not all land at their recalibrated min_rows';
  END IF;
END
$mig$;
