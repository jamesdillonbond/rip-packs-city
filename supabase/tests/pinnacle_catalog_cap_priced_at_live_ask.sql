-- DB invariant: public.pinnacle_catalog_cap_priced_at_live_ask — the BEFORE INSERT/UPDATE ceiling on
-- pinnacle_catalog that holds a HIGH / MEDIUM / LOW price to the pin's own live floor ask (<= 7 days old),
-- marking fmv_algo_version '_askcap' once. Shipped 2026-12-02 (out-of-sample read in the migration header).
-- Claims:
--   R1. HIGH above a fresh ask is set to the ask and marked _askcap;
--   R2. a price at or below the ask is untouched;
--   R3. ASK_ONLY and STALE rows are never touched by this guard;
--   R4. an ask older than 7 days, a NULL ask, or a zero ask is not a ceiling;
--   R5. an ask DROP (UPDATE OF floor_ask alone) caps a priced row in place;
--   R6. re-capping does not stack the suffix.
--
-- The function DDL below is a VERBATIM copy of the committed migration
-- (supabase/migrations/20261203013410_audit_20261203_pinnacle_priced_fmv_capped_at_live_ask.sql); __tests__/db-invariants-drift-guard.test.ts fails CI if this copy drifts.
--
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE TABLE pinnacle_catalog (render_id text, fmv_usd numeric, fmv_confidence text, fmv_algo_version text,
  floor_ask numeric, floor_ask_updated_at timestamptz);

-- >>> BEGIN verbatim pinnacle_catalog_cap_priced_at_live_ask (keep byte-identical to the migration) >>>
CREATE OR REPLACE FUNCTION public.pinnacle_catalog_cap_priced_at_live_ask()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  -- A sales-based Pinnacle price (HIGH / MEDIUM / LOW) above the pin's own live floor ask is held to
  -- that ask and marked _askcap. Only a fresh ask (<= 7 days) is a ceiling; no ask leaves it alone.
  IF NEW.fmv_confidence::text IN ('HIGH', 'MEDIUM', 'LOW')
     AND NEW.fmv_usd IS NOT NULL
     AND NEW.floor_ask IS NOT NULL AND NEW.floor_ask > 0
     AND NEW.floor_ask_updated_at IS NOT NULL
     AND NEW.floor_ask_updated_at > now() - interval '7 days'
     AND NEW.fmv_usd > NEW.floor_ask THEN
    NEW.fmv_usd := NEW.floor_ask;
    IF coalesce(NEW.fmv_algo_version, '') NOT LIKE '%\_askcap%' THEN
      NEW.fmv_algo_version := coalesce(NEW.fmv_algo_version, '') || '_askcap';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;
-- <<< END verbatim <<<

CREATE TRIGGER pinnacle_catalog_cap_priced_at_live_ask_trg
  BEFORE INSERT OR UPDATE OF fmv_usd, fmv_confidence, floor_ask ON pinnacle_catalog
  FOR EACH ROW EXECUTE FUNCTION public.pinnacle_catalog_cap_priced_at_live_ask();

INSERT INTO pinnacle_catalog VALUES
  ('A', 15, 'HIGH',     'pinnacle-2.0.0-render',     10, now() - interval '2 hours'),
  ('B',  8, 'MEDIUM',   'pinnacle-2.0.0-render',     10, now() - interval '2 hours'),
  ('C', 10, 'LOW',      'pinnacle-2.0.0-render',     10, now() - interval '2 hours'),
  ('D', 40, 'ASK_ONLY', 'pinnacle-2.0.0-render-ask', 10, now() - interval '2 hours'),
  ('E', 40, 'STALE',    'pinnacle-2.0.0-render',     10, now() - interval '2 hours'),
  ('F', 40, 'HIGH',     'pinnacle-2.0.0-render',     10, now() - interval '8 days'),
  ('G', 40, 'MEDIUM',   'pinnacle-2.0.0-render',   NULL, NULL),
  ('H', 40, 'LOW',      'pinnacle-2.0.0-render',      0, now() - interval '2 hours'),
  ('I', 20, 'MEDIUM',   'pinnacle-2.0.0-render',     30, now() - interval '2 hours');

SELECT _assert_eq((SELECT fmv_usd || '/' || fmv_algo_version FROM pinnacle_catalog WHERE render_id = 'A'),
  '10/pinnacle-2.0.0-render_askcap', 'R1: a $15 HIGH price over a $10 live ask is held to the ask');
SELECT _assert_eq((SELECT fmv_usd || '/' || fmv_algo_version FROM pinnacle_catalog WHERE render_id = 'B'),
  '8/pinnacle-2.0.0-render', 'R2: below the ask is untouched');
SELECT _assert_eq((SELECT fmv_usd || '/' || fmv_algo_version FROM pinnacle_catalog WHERE render_id = 'C'),
  '10/pinnacle-2.0.0-render', 'R2: exactly at the ask is untouched');
SELECT _assert_eq((SELECT fmv_usd::text FROM pinnacle_catalog WHERE render_id = 'D'), '40', 'R3: ASK_ONLY is never touched');
SELECT _assert_eq((SELECT fmv_usd::text FROM pinnacle_catalog WHERE render_id = 'E'), '40', 'R3: STALE is never touched');
SELECT _assert_eq((SELECT fmv_usd::text FROM pinnacle_catalog WHERE render_id = 'F'), '40', 'R4: an 8-day-old ask is not a ceiling');
SELECT _assert_eq((SELECT fmv_usd::text FROM pinnacle_catalog WHERE render_id = 'G'), '40', 'R4: no ask is not a ceiling');
SELECT _assert_eq((SELECT fmv_usd::text FROM pinnacle_catalog WHERE render_id = 'H'), '40', 'R4: a zero ask is not a ceiling');

UPDATE pinnacle_catalog SET floor_ask = 12, floor_ask_updated_at = now() WHERE render_id = 'I';
SELECT _assert_eq((SELECT fmv_usd || '/' || fmv_algo_version FROM pinnacle_catalog WHERE render_id = 'I'),
  '12/pinnacle-2.0.0-render_askcap', 'R5: an ask drop caps a priced row in place');

UPDATE pinnacle_catalog SET fmv_usd = 18 WHERE render_id = 'A';
SELECT _assert_eq((SELECT fmv_usd || '/' || fmv_algo_version FROM pinnacle_catalog WHERE render_id = 'A'),
  '10/pinnacle-2.0.0-render_askcap', 'R6: re-capping does not stack the suffix');

ROLLBACK;
