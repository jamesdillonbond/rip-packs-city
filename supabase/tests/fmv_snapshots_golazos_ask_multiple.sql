-- DB invariant: public.fmv_snapshots_golazos_ask_multiple (2026-12-29) — every writer of a LaLiga Golazos ASK_ONLY price
-- lands at 75 % of the lowest ask, whatever multiple it applied itself. Pins: a 0.90 row is cut; a price already at or
-- below 75 % is left as written; a sales-backed row, a row with no ask and another collection are never touched; a one-cent
-- ask stays one cent, never zero.
-- VERBATIM from the migration; __tests__/db-invariants-drift-guard.test.ts fails CI on drift. Rolled back: no residue.
BEGIN;
CREATE TYPE fmv_confidence AS ENUM ('HIGH','MEDIUM','LOW','NO_DATA','ASK_ONLY','SALES_ONLY','STALE');
CREATE TABLE fmv_snapshots (n int, collection_id uuid, fmv_usd numeric, floor_price_usd numeric, confidence fmv_confidence, algo_version text);
CREATE OR REPLACE FUNCTION public.fmv_snapshots_golazos_ask_multiple()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $fn$
DECLARE
  c_golazos constant uuid := '06248cc4-b85f-47cd-af67-1855d14acd75';
  v_new numeric;
BEGIN
  IF NEW.collection_id = c_golazos AND NEW.confidence = 'ASK_ONLY'
     AND NEW.fmv_usd > 0 AND NEW.floor_price_usd > 0
  THEN
    v_new := greatest(round(NEW.floor_price_usd * 0.75, 2), 0.01);
    IF NEW.fmv_usd > v_new THEN
      NEW.fmv_usd := v_new;
      NEW.algo_version := COALESCE(NEW.algo_version, '') || '_ask75';
    END IF;
  END IF;
  RETURN NEW;
END;
$fn$;
CREATE TRIGGER fmv_snapshots_a_golazos_ask_multiple_trg BEFORE INSERT ON public.fmv_snapshots
  FOR EACH ROW EXECUTE FUNCTION public.fmv_snapshots_golazos_ask_multiple();
INSERT INTO fmv_snapshots VALUES
  (1, '06248cc4-b85f-47cd-af67-1855d14acd75', 9,    10,   'ASK_ONLY', '1.9.1'),
  (2, '06248cc4-b85f-47cd-af67-1855d14acd75', 5,    10,   'ASK_ONLY', '1.9.1'),
  (3, '06248cc4-b85f-47cd-af67-1855d14acd75', 9,    10,   'LOW',      '1.9.1'),
  (4, '06248cc4-b85f-47cd-af67-1855d14acd75', 9,    NULL, 'ASK_ONLY', '1.9.1'),
  (5, 'dee28451-5d62-409e-a1ad-a83f763ac070', 9,    10,   'ASK_ONLY', '1.9.1'),
  (6, '06248cc4-b85f-47cd-af67-1855d14acd75', 7.50, 10,   'ASK_ONLY', 'golazos-listing-ask-v1'),
  (7, '06248cc4-b85f-47cd-af67-1855d14acd75', 0.02, 0.01, 'ASK_ONLY', '1.9.1'),
  (8, '06248cc4-b85f-47cd-af67-1855d14acd75', NULL, 10,   'ASK_ONLY', '1.9.1');
SELECT _assert_eq((SELECT string_agg(n || ':' || coalesce(fmv_usd::text, 'null') || ':' || algo_version, ' ' ORDER BY n) FROM fmv_snapshots),
  '1:7.50:1.9.1_ask75 2:5:1.9.1 3:9:1.9.1 4:9:1.9.1 5:9:1.9.1 6:7.50:golazos-listing-ask-v1 7:0.01:1.9.1_ask75 8:null:1.9.1',
  'only a Golazos ask price above 75 % of its ask is cut');
SELECT '✓ fmv_snapshots_golazos_ask_multiple invariants pass' AS result;
ROLLBACK;
