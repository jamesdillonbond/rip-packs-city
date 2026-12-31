-- DB invariant: public.fmv_snapshots_cap_thin_to_newest_special_sale — a STALE or ASK_ONLY Top Shot / All Day price is
-- capped at a special serial's sale when that sale is the edition's newest and lower (2026-12-30; backtest in the migration
-- header). The two last-sale caps skip those serials because they can run ABOVE an ordinary copy. Claims:
--   S1. <= 50 copies: a newest sale of #1, the jersey number or the last mint below the price caps it, for STALE and ASK_ONLY;
--   S2. > 50 copies: serial 25 and under does;
--   S3. a special sale ABOVE the price changes nothing (it only lowers);
--   S4. an ordinary newest sale is left to the older caps, even below the price;
--   S5. LOW / MEDIUM, Golazos, a 1-of-1, a sale with no serial, and an edition with no sale are untouched;
--   S6. the suffix is one readers already parse: _stalecap, _salescap inside 180 days, _histcap past it, never doubled;
--   S7. the trigger fires after both last-sale caps and before the offer floors and pulls (name order).
--
-- The function DDL is VERBATIM from supabase/migrations/20261231013300_audit_20261230_special_sale_ceiling_and_rip_ev_special_serials.sql;
-- __tests__/db-invariants-drift-guard.test.ts fails CI on drift. Runs inside a rolled-back transaction.

BEGIN;

CREATE TABLE sales_market (edition_id uuid, sold_at timestamptz, price_usd numeric, serial_number integer);
CREATE TABLE editions (id uuid, circulation_count integer, jersey_number smallint);
CREATE TABLE fmv_snapshots (k text, edition_id uuid, collection_id uuid, fmv_usd numeric, confidence text, algo_version text);

-- >>> BEGIN verbatim fmv_snapshots_cap_thin_to_newest_special_sale (byte-identical to the migration) >>>
CREATE OR REPLACE FUNCTION public.fmv_snapshots_cap_thin_to_newest_special_sale()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  c_topshot constant uuid := '95f28a17-224a-4025-96ad-adf8a4c63bfd';
  c_allday  constant uuid := 'dee28451-5d62-409e-a1ad-a83f763ac070';
  v_circ integer;
  v_jersey integer;
  v_price numeric;
  v_serial integer;
  v_sold timestamptz;
  v_suffix text;
BEGIN
  -- The two last-sale caps skip a SPECIAL serial's sale (#1, jersey match, last mint; serial 25 and under on an edition
  -- over 50 copies) because it can run ABOVE an ordinary copy. When it sold BELOW the price it is still a ceiling: a
  -- special serial is worth at least an ordinary copy. Acts only when that sale is the edition's NEWEST market sale.
  IF NEW.collection_id IN (c_topshot, c_allday)
     AND NEW.confidence IN ('STALE', 'ASK_ONLY')
     AND NEW.fmv_usd > 0
     AND NEW.edition_id IS NOT NULL
  THEN
    SELECT e.circulation_count, NULLIF(e.jersey_number, 0) INTO v_circ, v_jersey
      FROM public.editions e WHERE e.id = NEW.edition_id;
    SELECT y.price_usd, y.serial_number, y.sold_at INTO v_price, v_serial, v_sold
      FROM public.sales_market y
     WHERE y.edition_id = NEW.edition_id AND y.price_usd > 0
     ORDER BY y.sold_at DESC
     LIMIT 1;
    -- A 1-of-1 is left alone: it has no ordinary copy to compare with.
    IF v_price < NEW.fmv_usd AND v_serial IS NOT NULL AND v_circ > 1
       AND ((v_circ <= 50 AND (v_serial = 1 OR v_serial = v_circ OR v_serial IS NOT DISTINCT FROM v_jersey))
            OR (v_circ > 50 AND v_serial <= 25))
    THEN
      v_suffix := CASE WHEN NEW.confidence = 'STALE' THEN '_stalecap'
                       WHEN v_sold > now() - interval '180 days' THEN '_salescap'
                       ELSE '_histcap' END;
      NEW.fmv_usd := round(v_price, 2);
      IF right(COALESCE(NEW.algo_version, ''), length(v_suffix)) <> v_suffix THEN
        NEW.algo_version := COALESCE(NEW.algo_version, '') || v_suffix;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;
-- <<< END verbatim fmv_snapshots_cap_thin_to_newest_special_sale <<<

CREATE TRIGGER fmv_snapshots_cap_thin_to_newest_sale_trg
  BEFORE INSERT ON public.fmv_snapshots
  FOR EACH ROW EXECUTE FUNCTION public.fmv_snapshots_cap_thin_to_newest_special_sale();

CREATE FUNCTION pg_temp.t(k text, coll text, circ int, jersey int, serial int, sale numeric, age_days int, price numeric, conf text, algo text)
RETURNS text LANGUAGE plpgsql AS $t$
DECLARE e uuid := gen_random_uuid(); r text;
BEGIN
  INSERT INTO editions VALUES (e, circ, jersey);
  INSERT INTO sales_market VALUES (e, now() - interval '900 days', 777, 30);                      -- an older ordinary sale
  IF sale IS NOT NULL THEN INSERT INTO sales_market VALUES (e, now() - make_interval(days => age_days), sale, serial); END IF;
  INSERT INTO sales_market VALUES (e, now(), 0, 1);                                               -- a $0 row never counts
  INSERT INTO fmv_snapshots VALUES (k, e, CASE coll WHEN 'ts' THEN '95f28a17-224a-4025-96ad-adf8a4c63bfd'
    WHEN 'ad' THEN 'dee28451-5d62-409e-a1ad-a83f763ac070' ELSE '06248cc4-b85f-47cd-af67-1855d14acd75' END::uuid, price, conf, algo);
  SELECT fmv_usd::text || '|' || COALESCE(algo_version, 'null') INTO r FROM fmv_snapshots f WHERE f.k = t.k;
  RETURN r;
END $t$;

SELECT _assert_eq(pg_temp.t('a', 'ad', 10, 16, 10, 1312, 25, 9999, 'STALE', 'g3'), '1312.00|g3_stalecap', 'S1: the last mint caps a STALE price (Joe Montana Marquee)');
SELECT _assert_eq(pg_temp.t('b', 'ts', 5, 22, 1, 120, 74, 1639.8, 'ASK_ONLY', '1.8.3'), '120.00|1.8.3_salescap', 'S1: #1 caps an ask-only price');
SELECT _assert_eq(pg_temp.t('c', 'ts', 50, 22, 22, 80, 300, 100, 'ASK_ONLY', '1.8.3'), '80.00|1.8.3_histcap', 'S1 + S6: the jersey match, past 180 days');
SELECT _assert_eq(pg_temp.t('d', 'ad', 70, 25, 20, 248, 300, 810, 'STALE', NULL), '248.00|_stalecap', 'S2: serial 20 on a /70');
SELECT _assert_eq(pg_temp.t('d2', 'ts', 70, 60, 25, 9, 3, 10, 'ASK_ONLY', 'x'), '9.00|x_salescap', 'S2: serial 25 is the edge');
SELECT _assert_eq(pg_temp.t('e', 'ts', 10, 3, 10, 500, 5, 400, 'ASK_ONLY', 'x'), '400|x', 'S3: a special sale above the price is no evidence it is worth more');
SELECT _assert_eq(pg_temp.t('f', 'ts', 10, 3, 7, 100, 5, 400, 'ASK_ONLY', 'x'), '400|x', 'S4: an ordinary serial is not this rule''s sale (<= 50)');
SELECT _assert_eq(pg_temp.t('g', 'ad', 99, 60, 26, 100, 5, 400, 'STALE', 'x'), '400|x', 'S4: nor serial 26 over 50');
SELECT _assert_eq(pg_temp.t('g2', 'ts', 99, 60, 60, 100, 5, 400, 'ASK_ONLY', 'x'), '400|x', 'S4: over 50 a jersey match past 25 is an ordinary sale to the older caps, so it is theirs');
SELECT _assert_eq(pg_temp.t('h', 'ts', 10, 3, 1, 100, 5, 400, 'LOW', 'x'), '400|x', 'S5: LOW');
SELECT _assert_eq(pg_temp.t('i', 'ts', 10, 3, 1, 100, 5, 400, 'MEDIUM', 'x'), '400|x', 'S5: MEDIUM');
SELECT _assert_eq(pg_temp.t('j', 'gz', 10, 3, 1, 100, 5, 400, 'ASK_ONLY', 'x'), '400|x', 'S5: Golazos');
SELECT _assert_eq(pg_temp.t('k', 'ts', 1, 3, 1, 100, 5, 400, 'ASK_ONLY', 'x'), '400|x', 'S5: a 1-of-1');
SELECT _assert_eq(pg_temp.t('l', 'ts', 10, NULL, NULL, 100, 5, 400, 'ASK_ONLY', 'x'), '400|x', 'S5: no serial and no jersey is not a match');
SELECT _assert_eq(pg_temp.t('m', 'ts', 10, 0, 7, NULL, 5, 400, 'ASK_ONLY', 'x'), '400|x', 'S5: only an older ordinary sale');
SELECT _assert_eq(pg_temp.t('n', 'ad', 10, 3, 10, 50, 5, 60, 'STALE', 'x_stalecap'), '50.00|x_stalecap', 'S6: never doubled');
SELECT _assert_eq(pg_temp.t('o', 'ad', 10, 3, 10, 50, 5, 60, 'ASK_ONLY', 'x_histcap'), '50.00|x_histcap_salescap', 'S6: the newer cap reads last');
SELECT _assert(
  'fmv_snapshots_cap_thin_to_newest_sale_trg' COLLATE "C" > 'fmv_snapshots_cap_stale_to_last_sale_trg'
  AND 'fmv_snapshots_cap_thin_to_newest_sale_trg' COLLATE "C" > 'fmv_snapshots_cap_allday_ask_only_to_recent_sales_trg'
  AND 'fmv_snapshots_cap_thin_to_newest_sale_trg' COLLATE "C" < 'fmv_snapshots_floor_allday_at_best_offer_trg'
  AND 'fmv_snapshots_cap_thin_to_newest_sale_trg' COLLATE "C" < 'fmv_snapshots_pull_topshot_thin_to_best_offer_trg', 'S7: firing order');

SELECT '✓ fmv_snapshots_cap_thin_to_newest_special_sale invariants pass' AS result;

ROLLBACK;
