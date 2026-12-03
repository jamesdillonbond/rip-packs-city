-- DB invariant: public.moment_acquisitions_skip_placeholder_twin — the BEFORE INSERT guard (fires
-- only for `ws:` / `smm:` placeholder rows) that skips a placeholder when the same purchase is
-- already recorded. Shipped 2026-12-02 with the delete of 20 historical twins.
-- Claims:
--   R1. a ws: placeholder identical to an existing real row (wallet, Moment, collection, date, price) is skipped;
--   R2. an smm: placeholder identical to an existing row is skipped;
--   R3. a placeholder for a NEW purchase (other date or price) is kept;
--   R4. a placeholder with no existing row is kept;
--   R5. a real-hash insert is never skipped (the WHEN clause), even with an identical twin;
--   R6. the same Moment in ANOTHER collection is not a twin.
--
-- The function DDL below is a VERBATIM copy of the committed migration
-- (supabase/migrations/20261203052358_audit_20261203_moment_acquisitions_placeholder_twins.sql); __tests__/db-invariants-drift-guard.test.ts fails CI if this copy drifts.
--
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE TABLE moment_acquisitions (id uuid DEFAULT gen_random_uuid(), nft_id text, wallet text, buy_price numeric,
  acquired_date timestamptz, transaction_hash text, collection_id uuid);

-- >>> BEGIN verbatim moment_acquisitions_skip_placeholder_twin (keep byte-identical to the migration) >>>
CREATE OR REPLACE FUNCTION public.moment_acquisitions_skip_placeholder_twin()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  -- A `ws:` / `smm:` placeholder for a purchase that is already recorded (same wallet, Moment,
  -- collection, date and price) is a second copy of that purchase: skip it.
  IF EXISTS (
    SELECT 1 FROM public.moment_acquisitions m
    WHERE m.nft_id = NEW.nft_id
      AND m.wallet = NEW.wallet
      AND m.collection_id IS NOT DISTINCT FROM NEW.collection_id
      AND m.acquired_date = NEW.acquired_date
      AND m.buy_price = NEW.buy_price
  ) THEN
    RETURN NULL;
  END IF;
  RETURN NEW;
END;
$function$;
-- <<< END verbatim <<<

CREATE TRIGGER moment_acquisitions_skip_placeholder_twin_trg
  BEFORE INSERT ON moment_acquisitions
  FOR EACH ROW
  WHEN (NEW.transaction_hash LIKE 'ws:%' OR NEW.transaction_hash LIKE 'smm:%')
  EXECUTE FUNCTION public.moment_acquisitions_skip_placeholder_twin();

INSERT INTO moment_acquisitions (nft_id, wallet, buy_price, acquired_date, transaction_hash, collection_id) VALUES
  ('1', '0xa', 10, '2024-01-01T00:00:00Z', 'abc123', '95f28a17-224a-4025-96ad-adf8a4c63bfd');

INSERT INTO moment_acquisitions (nft_id, wallet, buy_price, acquired_date, transaction_hash, collection_id) VALUES
  ('1', '0xa', 10, '2024-01-01T00:00:00Z', 'ws:1', '95f28a17-224a-4025-96ad-adf8a4c63bfd');
SELECT _assert_eq((SELECT count(*)::text FROM moment_acquisitions WHERE nft_id = '1'), '1', 'R1: a ws: twin of a recorded purchase is skipped');

INSERT INTO moment_acquisitions (nft_id, wallet, buy_price, acquired_date, transaction_hash, collection_id) VALUES
  ('1', '0xa', 10, '2024-01-01T00:00:00Z', 'smm:1', '95f28a17-224a-4025-96ad-adf8a4c63bfd');
SELECT _assert_eq((SELECT count(*)::text FROM moment_acquisitions WHERE nft_id = '1'), '1', 'R2: an smm: twin is skipped');

INSERT INTO moment_acquisitions (nft_id, wallet, buy_price, acquired_date, transaction_hash, collection_id) VALUES
  ('1', '0xa', 12, '2024-01-01T00:00:00Z', 'ws:1', '95f28a17-224a-4025-96ad-adf8a4c63bfd');
SELECT _assert_eq((SELECT count(*)::text FROM moment_acquisitions WHERE nft_id = '1'), '2', 'R3: another price is a new purchase and is kept');

INSERT INTO moment_acquisitions (nft_id, wallet, buy_price, acquired_date, transaction_hash, collection_id) VALUES
  ('2', '0xa', 5, '2024-02-01T00:00:00Z', 'ws:2', '95f28a17-224a-4025-96ad-adf8a4c63bfd');
SELECT _assert_eq((SELECT count(*)::text FROM moment_acquisitions WHERE nft_id = '2'), '1', 'R4: a placeholder with no twin is kept');

INSERT INTO moment_acquisitions (nft_id, wallet, buy_price, acquired_date, transaction_hash, collection_id) VALUES
  ('2', '0xa', 5, '2024-02-01T00:00:00Z', 'realhash2', '95f28a17-224a-4025-96ad-adf8a4c63bfd');
SELECT _assert_eq((SELECT count(*)::text FROM moment_acquisitions WHERE nft_id = '2'), '2', 'R5: a real-hash insert is never skipped');

INSERT INTO moment_acquisitions (nft_id, wallet, buy_price, acquired_date, transaction_hash, collection_id) VALUES
  ('1', '0xa', 10, '2024-01-01T00:00:00Z', 'ws:1x', 'e2c8e57e-1f53-4ba0-a3ce-44cb0e1b2e1e');
SELECT _assert_eq((SELECT count(*)::text FROM moment_acquisitions WHERE nft_id = '1' AND collection_id = 'e2c8e57e-1f53-4ba0-a3ce-44cb0e1b2e1e'), '1', 'R6: another collection is not a twin');

ROLLBACK;
