-- DB invariant: public.fmv_snapshots_block_phantoms — the BEFORE INSERT guard on
-- fmv_snapshots that stops an impossible high FMV (> $10k) from landing unless it
-- is backed by HIGH confidence AND >= 3 recent sales, auditing every blocked
-- attempt to fmv_phantom_attempts. This is the guard that keeps a phantom grail
-- valuation off the public surface. The function DDL below is a VERBATIM copy of
-- the committed migration
-- (supabase/migrations/20261215214802_audit_20261215_withheld_over_cap_fmv_is_no_data.sql);
-- __tests__/db-invariants-drift-guard.test.ts fails CI if this copy drifts.
--
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

-- Minimal stand-ins for the three tables the guard touches.
CREATE TABLE editions (id uuid PRIMARY KEY, collection_id uuid, external_id text);
CREATE TABLE panini_sales (edition_external_id text, sold_at timestamptz, amount_usd numeric, buyer text, seller text);
CREATE TABLE big_spender_wallets (wallet_key text PRIMARY KEY, reciprocal_flag boolean NOT NULL DEFAULT false);
CREATE TABLE fmv_phantom_attempts (
  id bigserial PRIMARY KEY, edition_id uuid, collection_id uuid,
  attempted_fmv numeric, attempted_wap numeric, attempted_floor numeric,
  confidence text, sales_count_30d int, source_route text, created_at timestamptz DEFAULT now());
CREATE TABLE fmv_snapshots (
  edition_id uuid, fmv_usd numeric, asp_usd numeric, floor_price_usd numeric,
  confidence text, sales_count_30d int);

-- The helper the Panini arm calls (not the pinned function; body from 20261206192754, which stopped counting circular trades).
CREATE OR REPLACE FUNCTION public.panini_sales_backed_price(p_external_id text)
 RETURNS numeric
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT CASE WHEN count(*) >= 3
              THEN (percentile_cont(0.5) WITHIN GROUP (ORDER BY q.amount_usd::float8))::numeric
         END
    FROM (SELECT s.amount_usd
            FROM panini_sales s
           WHERE s.edition_external_id = p_external_id
             AND s.amount_usd > 0
             AND NOT EXISTS (SELECT 1 FROM big_spender_wallets b
                              WHERE b.reciprocal_flag
                                AND lower(b.wallet_key) IN (lower(s.buyer), lower(s.seller)))
           ORDER BY s.sold_at DESC
           LIMIT 3) q
$function$;

-- >>> BEGIN verbatim fmv_snapshots_block_phantoms (keep byte-identical to the migration) >>>
CREATE OR REPLACE FUNCTION public.fmv_snapshots_block_phantoms()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_collection_id uuid;
  v_external_id text;
  v_backed numeric;
BEGIN
  IF NEW.fmv_usd > 10000
     AND NOT (NEW.confidence::text = 'HIGH' AND COALESCE(NEW.sales_count_30d, 0) >= 3) THEN
    -- Look up collection_id from edition for the audit row
    SELECT collection_id, external_id INTO v_collection_id, v_external_id FROM editions WHERE id = NEW.edition_id;

    -- Panini (2026-12-06): its bridge carries no sales count, so the HIGH + 3 exemption can never be met.
    -- A Panini price is kept when the card has >= 3 recorded sales, at no more than the median of its last 3.
    IF v_collection_id = 'd1a0a7f5-609a-49f4-a1a7-4eaac55b020b'::uuid THEN
      v_backed := public.panini_sales_backed_price(v_external_id);
      IF v_backed IS NOT NULL THEN
        NEW.fmv_usd := LEAST(NEW.fmv_usd, v_backed);
        RETURN NEW;
      END IF;
    END IF;

    -- Audit-log what would have been written
    INSERT INTO fmv_phantom_attempts (
      edition_id, collection_id, attempted_fmv, attempted_wap, attempted_floor,
      confidence, sales_count_30d, source_route
    )
    VALUES (
      NEW.edition_id, v_collection_id, NEW.fmv_usd, NEW.asp_usd, NEW.floor_price_usd,
      NEW.confidence::text, NEW.sales_count_30d, 'trigger_intercept'
    );

    -- Null the phantom values, preserving the audit row
    NEW.fmv_usd := NULL;
    NEW.asp_usd := NULL;
    NEW.floor_price_usd := NULL;
    -- 2026-12-15 (deep-audit C-3): the label goes with the price. Leaving it as written published
    -- LOW / ASK_ONLY / MEDIUM rows with no FMV (87 of the 110 such edition_fmv_current rows on
    -- 2026-12-15); a confidence count read them as priced. Same withdrawn shape as
    -- fmv_snapshots_cap_ufc_to_aptos_ask and the cold-tail writer (NULL / NO_DATA).
    NEW.confidence := 'NO_DATA';
  END IF;
  RETURN NEW;
END;
$function$;
-- <<< END verbatim fmv_snapshots_block_phantoms <<<

CREATE TRIGGER trg_block_phantoms BEFORE INSERT ON fmv_snapshots
  FOR EACH ROW EXECUTE FUNCTION fmv_snapshots_block_phantoms();

INSERT INTO editions VALUES ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222');

-- Case 1 — phantom: > $10k with LOW confidence → fmv/asp/floor nulled, audited.
INSERT INTO fmv_snapshots VALUES ('11111111-1111-1111-1111-111111111111', 42000, 40000, 39000, 'LOW', 0);
SELECT _assert(
  (SELECT fmv_usd IS NULL AND asp_usd IS NULL AND floor_price_usd IS NULL
     FROM fmv_snapshots WHERE sales_count_30d = 0),
  'phantom high FMV with LOW confidence must be nulled');
-- 2026-12-15 (deep-audit C-3): the label goes with the price — a withheld row is NO_DATA, never LOW-with-no-FMV.
SELECT _assert_eq((SELECT confidence FROM fmv_snapshots WHERE sales_count_30d = 0), 'NO_DATA',
  'a withheld phantom carries NO_DATA, not the confidence it was written with');
SELECT _assert_eq((SELECT confidence FROM fmv_phantom_attempts WHERE attempted_fmv = 42000), 'LOW',
  'the audit row keeps the confidence that was attempted');
SELECT _assert_eq(
  (SELECT count(*)::text FROM fmv_phantom_attempts WHERE attempted_fmv = 42000 AND source_route = 'trigger_intercept'),
  '1', 'phantom attempt must be audited with the original values + collection_id');
SELECT _assert_eq(
  (SELECT collection_id::text FROM fmv_phantom_attempts WHERE attempted_fmv = 42000),
  '22222222-2222-2222-2222-222222222222', 'audit row carries the edition collection_id');

-- Case 2 — legitimate: > $10k WITH HIGH confidence AND >= 3 sales → allowed through.
INSERT INTO fmv_snapshots VALUES ('11111111-1111-1111-1111-111111111111', 42000, 40000, 39000, 'HIGH', 3);
SELECT _assert_eq(
  (SELECT fmv_usd::text FROM fmv_snapshots WHERE confidence = 'HIGH'),
  '42000', 'HIGH + >=3 sales high FMV must pass untouched');

-- Case 3 — HIGH but only 2 sales → still a phantom (both conditions required).
INSERT INTO fmv_snapshots VALUES ('11111111-1111-1111-1111-111111111111', 50000, NULL, NULL, 'HIGH', 2);
SELECT _assert(
  (SELECT fmv_usd IS NULL FROM fmv_snapshots WHERE sales_count_30d = 2),
  'HIGH confidence with < 3 sales must still be blocked');
SELECT _assert_eq((SELECT confidence FROM fmv_snapshots WHERE sales_count_30d = 2), 'NO_DATA',
  'a withheld HIGH is NO_DATA too');

-- Case 4 — ordinary sub-$10k FMV → untouched regardless of confidence.
INSERT INTO fmv_snapshots VALUES ('11111111-1111-1111-1111-111111111111', 500, 480, 470, 'LOW', 0);
SELECT _assert_eq(
  (SELECT fmv_usd::text FROM fmv_snapshots WHERE fmv_usd = 500),
  '500', 'a normal low FMV is never touched');

-- Exactly one phantom was audited across all four inserts.
SELECT _assert_eq((SELECT count(*)::text FROM fmv_phantom_attempts), '2', 'exactly the two phantoms are audited');

-- Case 5 (2026-12-06) — Panini: the bridge carries no sales count. A price above $10k is kept when the card has
-- >= 3 recorded sales, at no more than the median of its last 3, with no audit row; with fewer it is a phantom.
INSERT INTO editions VALUES
  ('33333333-3333-3333-3333-333333333333', 'd1a0a7f5-609a-49f4-a1a7-4eaac55b020b', 'packcard-sold'),
  ('44444444-4444-4444-4444-444444444444', 'd1a0a7f5-609a-49f4-a1a7-4eaac55b020b', 'packcard-unsold'),
  ('55555555-5555-5555-5555-555555555555', '22222222-2222-2222-2222-222222222222', 'packcard-sold');
INSERT INTO panini_sales VALUES
  ('packcard-sold', now() - interval '3 days', 14000), ('packcard-sold', now() - interval '2 days', 15000), ('packcard-sold', now() - interval '1 days', 22000);
INSERT INTO fmv_snapshots VALUES ('33333333-3333-3333-3333-333333333333', 62000, NULL, NULL, 'LOW', NULL);
SELECT _assert_eq((SELECT fmv_usd::text FROM fmv_snapshots WHERE edition_id = '33333333-3333-3333-3333-333333333333'),
  '15000', 'Panini with 3 recorded sales: kept at the last-3 median');
SELECT _assert_eq((SELECT confidence FROM fmv_snapshots WHERE edition_id = '33333333-3333-3333-3333-333333333333'),
  'LOW', 'a price KEPT at the sales-backed ceiling keeps its label');
INSERT INTO fmv_snapshots VALUES ('44444444-4444-4444-4444-444444444444', 500000, NULL, NULL, 'ASK_ONLY', NULL);
SELECT _assert((SELECT fmv_usd IS NULL FROM fmv_snapshots WHERE edition_id = '44444444-4444-4444-4444-444444444444'),
  'Panini with no recorded sale: still a phantom');
INSERT INTO fmv_snapshots VALUES ('55555555-5555-5555-5555-555555555555', 62000, NULL, NULL, 'LOW', NULL);
SELECT _assert((SELECT fmv_usd IS NULL FROM fmv_snapshots WHERE edition_id = '55555555-5555-5555-5555-555555555555'),
  'another collection gets no sales exemption, whatever its external_id');
SELECT _assert_eq((SELECT count(*)::text FROM fmv_phantom_attempts), '4', 'the kept Panini price is not audited; the two new phantoms are');

SELECT '✓ fmv_snapshots_block_phantoms invariants pass' AS result;
ROLLBACK;
