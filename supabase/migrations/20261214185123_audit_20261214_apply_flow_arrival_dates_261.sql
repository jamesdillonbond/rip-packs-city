-- audit_20261214_apply_flow_arrival_dates_261
--
-- #261 data step (2026-12-14 ~10:55 AM PT, Cowork). The arrivals lane staged Dune execution
-- 01M9TKH9NFR06PZCZ4MFWBYBHW at 10:41 AM PT: 73,122 rows (All Day 54,415 · Pinnacle 10,860 · UFC 5,600 ·
-- Golazos 2,247), completed=true. Dry count of apply_flow_arrival_dates()'s own filters (held, no row,
-- no later sale): All Day 11,487 · Pinnacle 7,768 · UFC 674 · Golazos 159 = 20,088 of the 20,092 gap
-- measured 7:40 AM PT (4 All Day items sold after their Dune arrival are left out).
-- Date-only rows: method 'unknown', buy_price NULL, source 'chain_arrival_flow_dune_20261214'.
--
-- REVERT: DELETE FROM moment_acquisitions WHERE source = 'chain_arrival_flow_dune_20261214';
--         UPDATE flow_arrival_stage SET applied_at = NULL, applied_result = NULL;
DO $apply$
DECLARE
  v jsonb;
BEGIN
  v := public.apply_flow_arrival_dates(25000);
  RAISE NOTICE 'apply_flow_arrival_dates: %', v;
  IF (v ->> 'inserted')::int < 20000 OR (v ->> 'inserted')::int > 20100 THEN
    RAISE EXCEPTION 'post-condition: expected ~20,088 inserts, got %', v;
  END IF;
END
$apply$;
