-- DB invariant: public.fmv_snapshots_cap_ufc_to_aptos_ask — the BEFORE INSERT guard on fmv_snapshots that caps a
-- UFC Strike FMV at the edition's cheapest LIVE single-Moment Rarible ask on Aptos (priced at the latest APT/USD close).
-- Decided 2026-11-26 (Trevor, "Do it all") on the 2026-11-26 read: FMV above the live ask on 350 of 438 editions, median
-- FMV / ask 1.81, UFC's store wallet setting 95 % of floors, 1 sale in ~5 weeks (claude/ufc-aptos-status-2026-11-25.md).
-- Claims:
--   R1. a UFC row above the cheapest live single ask is capped at ask_apt x latest APT close, algo_version gains _aptoscap;
--   R2. a UFC row at or below that ask is untouched (the cap only ever LOWERS);
--   R3. only a SINGLE listing with price_apt > 0 re-confirmed within 3 days sets the cap — a bundle, a $0 listing and a
--       5-day-old check do not;
--   R4. every confidence tier is in scope except NO_DATA (STALE and ASK_ONLY included);
--   R5. a non-UFC row is untouched even with a matching listing row;
--   R6. (2026-12-04) a UFC row with NO live single ask AND no market sale (sales_market) of the edition in the trailing 365 days is written
--       as a withdrawn price: fmv_usd NULL, confidence NO_DATA, algo_version gains _silent;
--   R7. a sale inside 365 days keeps the price (no ask, sold 200 days ago -> untouched);
--   R8. a live ask keeps the price whatever the sale age (R1/R2 decide it) — the ask is the ceiling, not the silence;
--   R9. with the listings lane dark (no row re-confirmed within 3 days) nothing is withdrawn: "no ask" is then not a
--       reading. Decided 2026-12-04 (Trevor: "make decisions on these yourself") on that day's read: 29 priced editions
--       had neither, carrying $13,717 of the $20,567 catalog sum — a 1/1 at $6,300 on one sale 680 days old, a /10 at
--       $4,500 on a sale 594 days old that went back to its seller's wallet.
--
-- The function DDL below is a VERBATIM copy of the committed migration
-- (supabase/migrations/20261204184705_audit_20261204_ufc_price_withdrawal_reads_sales_market.sql); __tests__/db-invariants-drift-guard.test.ts fails CI if this copy drifts.
--
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE TABLE ufc_aptos_listings (
  edition_id uuid, kind text, price_apt numeric, last_checked_at timestamptz);
CREATE TABLE apt_usd_daily (day date, usd numeric);
-- sales_market is the view every FMV function reads (sales minus issuer buy-backs, #169); a table stands in for it.
CREATE TABLE sales_market (edition_id uuid, sold_at timestamptz);
CREATE TABLE fmv_snapshots (
  edition_id uuid, collection_id uuid, fmv_usd numeric, confidence text, algo_version text);

-- >>> BEGIN verbatim fmv_snapshots_cap_ufc_to_aptos_ask (keep byte-identical to the migration) >>>
CREATE OR REPLACE FUNCTION public.fmv_snapshots_cap_ufc_to_aptos_ask()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  -- UFC Strike (collections.id). Scoped by measurement (2026-11-26, claude/ufc-aptos-status-2026-11-25.md).
  c_ufc constant uuid := '9b4824a8-736d-4a96-b450-8dcc0c46b023';
  v_ask_apt numeric;
  v_apt_usd numeric;
  v_ask numeric;
BEGIN
  IF NEW.collection_id = c_ufc
     AND NEW.confidence IS DISTINCT FROM 'NO_DATA'
     AND NEW.fmv_usd IS NOT NULL
     AND NEW.edition_id IS NOT NULL
  THEN
    SELECT min(l.price_apt)
      INTO v_ask_apt
      FROM public.ufc_aptos_listings l
     WHERE l.edition_id = NEW.edition_id
       AND l.kind = 'single'
       AND l.price_apt > 0
       AND l.last_checked_at > now() - interval '3 days';
    IF v_ask_apt IS NOT NULL THEN
      SELECT d.usd INTO v_apt_usd FROM public.apt_usd_daily d WHERE d.usd > 0 ORDER BY d.day DESC LIMIT 1;
      v_ask := round(v_ask_apt * v_apt_usd, 2);
      IF v_ask IS NOT NULL AND v_ask > 0 AND NEW.fmv_usd > v_ask THEN
        NEW.fmv_usd := v_ask;
        NEW.algo_version := COALESCE(NEW.algo_version, '') || '_aptoscap';
      END IF;
    ELSIF EXISTS (SELECT 1 FROM public.ufc_aptos_listings k WHERE k.last_checked_at > now() - interval '3 days')
      AND NOT EXISTS (SELECT 1 FROM public.sales_market s
                       WHERE s.edition_id = NEW.edition_id
                         AND s.sold_at > now() - interval '365 days')
    THEN
      -- 2026-12-04: no live single ask on the one venue UFC trades on (and the listings lane IS reporting, so
      -- "no ask" is a reading, not a dark lane), and no market sale of this edition in a year (sales_market:
      -- sales minus issuer buy-backs, #169). Nothing current stands
      -- behind a price, so none is published: the row is written as a withdrawn price (NULL / NO_DATA), the
      -- shape the cold-tail writer already uses and every wallet reader already treats as "last price, stale".
      NEW.fmv_usd := NULL;
      NEW.confidence := 'NO_DATA';
      NEW.algo_version := COALESCE(NEW.algo_version, '') || '_silent';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;
-- <<< END verbatim fmv_snapshots_cap_ufc_to_aptos_ask <<<

CREATE TRIGGER fmv_snapshots_cap_ufc_to_aptos_ask_trg
  BEFORE INSERT ON fmv_snapshots FOR EACH ROW
  EXECUTE FUNCTION public.fmv_snapshots_cap_ufc_to_aptos_ask();

-- APT closes: the LATEST day (0.40) is the one used, not the older 0.50.
INSERT INTO apt_usd_daily VALUES (current_date - 3, 0.50), (current_date - 1, 0.40);
-- U1: live singles 5 and 4 APT (cheapest 4 -> $1.60), a bundle at 1, a $0 listing, a 5-day-old check at 2.
-- U2: live single 10 APT ($4.00).  U3: nothing live, sold 200 days ago.  T1: a Top Shot edition with a "listing" row
-- (out of scope).  U5: nothing live, last sale 400 days ago.  U6: nothing live, never sold.  U7: live single, last sale
-- 400 days ago.
INSERT INTO ufc_aptos_listings VALUES
  ('00000000-0000-0000-0000-000000000001', 'single', 5, now() - interval '1 day'),
  ('00000000-0000-0000-0000-000000000001', 'single', 4, now() - interval '12 hours'),
  ('00000000-0000-0000-0000-000000000001', 'bundle', 1, now() - interval '1 hour'),
  ('00000000-0000-0000-0000-000000000001', 'single', 0, now() - interval '1 hour'),
  ('00000000-0000-0000-0000-000000000001', 'single', 2, now() - interval '5 days'),
  ('00000000-0000-0000-0000-000000000002', 'single', 10, now() - interval '1 day'),
  ('00000000-0000-0000-0000-000000000003', 'single', 1, now() - interval '10 days'),
  ('00000000-0000-0000-0000-000000000004', 'single', 1, now() - interval '1 hour'),
  ('00000000-0000-0000-0000-000000000007', 'single', 10, now() - interval '1 hour');

INSERT INTO sales_market VALUES
  ('00000000-0000-0000-0000-000000000003', now() - interval '200 days'),
  ('00000000-0000-0000-0000-000000000005', now() - interval '400 days'),
  ('00000000-0000-0000-0000-000000000005', now() - interval '900 days'),
  ('00000000-0000-0000-0000-000000000007', now() - interval '400 days');

INSERT INTO fmv_snapshots VALUES
  ('00000000-0000-0000-0000-000000000001', '9b4824a8-736d-4a96-b450-8dcc0c46b023', 3.00, 'MEDIUM',   '1.8.3'),
  ('00000000-0000-0000-0000-000000000001', '9b4824a8-736d-4a96-b450-8dcc0c46b023', 2.50, 'STALE',    'cold-tail-1.0'),
  ('00000000-0000-0000-0000-000000000001', '9b4824a8-736d-4a96-b450-8dcc0c46b023', 2.40, 'ASK_ONLY', '1.8.3'),
  ('00000000-0000-0000-0000-000000000001', '9b4824a8-736d-4a96-b450-8dcc0c46b023', 9.99, 'NO_DATA',  'cold-tail-1.0'),
  ('00000000-0000-0000-0000-000000000002', '9b4824a8-736d-4a96-b450-8dcc0c46b023', 3.00, 'HIGH',     '1.8.3'),
  ('00000000-0000-0000-0000-000000000003', '9b4824a8-736d-4a96-b450-8dcc0c46b023', 7.00, 'LOW',      '1.8.3'),
  ('00000000-0000-0000-0000-000000000004', '95f28a17-224a-4025-96ad-adf8a4c63bfd', 50, 'LOW',       '1.8.3'),
  ('00000000-0000-0000-0000-000000000005', '9b4824a8-736d-4a96-b450-8dcc0c46b023', 6300, 'STALE',  'thin-sales-guard-v3'),
  ('00000000-0000-0000-0000-000000000006', '9b4824a8-736d-4a96-b450-8dcc0c46b023', 12.00, 'ASK_ONLY', '1.8.3'),
  ('00000000-0000-0000-0000-000000000007', '9b4824a8-736d-4a96-b450-8dcc0c46b023', 3.00, 'STALE',  'cold-tail-1.0'),
  ('00000000-0000-0000-0000-000000000008', '95f28a17-224a-4025-96ad-adf8a4c63bfd', 9.00, 'STALE',  'cold-tail-1.0');

SELECT _assert_eq((SELECT fmv_usd::text || '|' || algo_version FROM fmv_snapshots WHERE edition_id = '00000000-0000-0000-0000-000000000001' AND confidence = 'MEDIUM'),
                  '1.60|1.8.3_aptoscap', 'R1+R3: capped at the cheapest LIVE single (4 APT x 0.40) — not the bundle, the $0 or the 5-day-old 2 APT');
SELECT _assert_eq((SELECT fmv_usd::text || '|' || algo_version FROM fmv_snapshots WHERE edition_id = '00000000-0000-0000-0000-000000000001' AND confidence = 'STALE'),
                  '1.60|cold-tail-1.0_aptoscap', 'R4: a STALE row is capped too');
SELECT _assert_eq((SELECT fmv_usd::text || '|' || algo_version FROM fmv_snapshots WHERE edition_id = '00000000-0000-0000-0000-000000000001' AND confidence = 'ASK_ONLY'),
                  '1.60|1.8.3_aptoscap', 'R4: an ASK_ONLY row is capped too');
SELECT _assert_eq((SELECT fmv_usd::text || '|' || algo_version FROM fmv_snapshots WHERE edition_id = '00000000-0000-0000-0000-000000000001' AND confidence = 'NO_DATA'),
                  '9.99|cold-tail-1.0', 'R4: a NO_DATA row is untouched');
SELECT _assert_eq((SELECT fmv_usd::text || '|' || algo_version FROM fmv_snapshots WHERE edition_id = '00000000-0000-0000-0000-000000000002'),
                  '3.00|1.8.3', 'R2: below the ask ($4.00) is untouched — the cap only lowers');
SELECT _assert_eq((SELECT fmv_usd::text || '|' || algo_version FROM fmv_snapshots WHERE edition_id = '00000000-0000-0000-0000-000000000003'),
                  '7.00|1.8.3', 'R3+R7: only listing checked 10 days ago, sold 200 days ago — not capped, not withdrawn');
SELECT _assert_eq((SELECT fmv_usd::text || '|' || algo_version FROM fmv_snapshots WHERE edition_id = '00000000-0000-0000-0000-000000000004'),
                  '50|1.8.3', 'R5: a non-UFC row is out of scope');

SELECT _assert_eq((SELECT coalesce(fmv_usd::text, 'NULL') || '|' || confidence || '|' || algo_version FROM fmv_snapshots WHERE edition_id = '00000000-0000-0000-0000-000000000005'),
                  'NULL|NO_DATA|thin-sales-guard-v3_silent', 'R6: no live ask and the newest sale 400 days old — the price is withdrawn');
SELECT _assert_eq((SELECT coalesce(fmv_usd::text, 'NULL') || '|' || confidence || '|' || algo_version FROM fmv_snapshots WHERE edition_id = '00000000-0000-0000-0000-000000000006'),
                  'NULL|NO_DATA|1.8.3_silent', 'R6: no live ask and never sold — withdrawn');
SELECT _assert_eq((SELECT fmv_usd::text || '|' || confidence || '|' || algo_version FROM fmv_snapshots WHERE edition_id = '00000000-0000-0000-0000-000000000007'),
                  '3.00|STALE|cold-tail-1.0', 'R8: a live ask ($4.00) keeps a price whose last sale is 400 days old');
SELECT _assert_eq((SELECT fmv_usd::text || '|' || confidence || '|' || algo_version FROM fmv_snapshots WHERE edition_id = '00000000-0000-0000-0000-000000000008'),
                  '9.00|STALE|cold-tail-1.0', 'R5: a non-UFC row with no ask and no sale is out of scope');

-- R9: the listings lane goes dark (every row older than 3 days). The same shape as U5 is now left alone.
UPDATE ufc_aptos_listings SET last_checked_at = now() - interval '4 days';
INSERT INTO fmv_snapshots VALUES
  ('00000000-0000-0000-0000-000000000009', '9b4824a8-736d-4a96-b450-8dcc0c46b023', 44.00, 'STALE', 'cold-tail-1.0');
SELECT _assert_eq((SELECT fmv_usd::text || '|' || confidence || '|' || algo_version FROM fmv_snapshots WHERE edition_id = '00000000-0000-0000-0000-000000000009'),
                  '44.00|STALE|cold-tail-1.0', 'R9: a dark listings lane withdraws nothing');

SELECT '✓ fmv_snapshots_cap_ufc_to_aptos_ask invariants pass' AS result;

ROLLBACK;
