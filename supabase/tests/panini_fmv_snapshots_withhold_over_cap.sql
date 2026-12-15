-- DB invariant: public.panini_fmv_snapshots_withhold_over_cap — the BEFORE INSERT/UPDATE guard on
-- panini_fmv_snapshots for any FMV above $10,000. Added 2026-11-04 (the twin table fed the public Panini boards
-- a $500,000 ask-only FMV and a "30 % off" $44,000 Ronaldo deal); since 2026-12-06 a price above the cap is
-- kept when the card's own sales support it, because the blanket withhold also blanked Panini's real top cards
-- (Messi Kaboom /49, 24 sales).
-- Claims:
--   R1. above $10,000 with fewer than 3 recorded sales -> fmv_usd NULL (every confidence, HIGH included);
--   R2. exactly $10,000 and anything below pass unchanged; a NULL stays NULL;
--   R3. an UPDATE that raises fmv_usd above the cap follows the same rule; the other columns are untouched;
--   R4. above $10,000 with >= 3 recorded sales -> kept, at no more than the median of the LAST 3 sales
--       (a price under that median passes as written; an older, larger sale does not lift the ceiling;
--       a zero-amount row is not a sale);
--   R5. a sale with a reciprocal-flagged big_spender_wallets account as buyer or seller is not counted
--       (Panini's six-figure prints are largely a few accounts trading with each other).
--
-- The function DDL below is a VERBATIM copy of the committed migration
-- (supabase/migrations/20261215214802_audit_20261215_withheld_over_cap_fmv_is_no_data.sql); __tests__/db-invariants-drift-guard.test.ts fails CI if this copy drifts.
--
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE TABLE panini_fmv_snapshots (id bigint, edition_id text, fmv_usd numeric, confidence text, algo_version text);
CREATE TABLE panini_editions (id text PRIMARY KEY, external_id text);
CREATE TABLE panini_sales (edition_external_id text, sold_at timestamptz, amount_usd numeric, buyer text, seller text);
CREATE TABLE big_spender_wallets (wallet_key text PRIMARY KEY, reciprocal_flag boolean NOT NULL DEFAULT false);

-- The helper the guard calls (not the pinned function; body from 20261206192754, which stopped counting circular trades).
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

-- >>> BEGIN verbatim panini_fmv_snapshots_withhold_over_cap (keep byte-identical to the migration) >>>
CREATE OR REPLACE FUNCTION public.panini_fmv_snapshots_withhold_over_cap()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_backed numeric;
BEGIN
  -- Same ceiling as fmv_snapshots_block_phantoms. Above it a Panini price is kept only when the card has
  -- at least 3 recorded sales, and then at no more than the median of its last 3 (2026-12-06); otherwise
  -- it is withheld. One number per edition across the site.
  IF NEW.fmv_usd > 10000 THEN
    SELECT public.panini_sales_backed_price(pe.external_id) INTO v_backed
      FROM panini_editions pe WHERE pe.id = NEW.edition_id;
    IF v_backed IS NULL THEN
      NEW.fmv_usd := NULL;
      -- 2026-12-15 (deep-audit C-3): a withheld price is NO_DATA, never a confidence with no price.
      NEW.confidence := 'NO_DATA';
    ELSE
      NEW.fmv_usd := LEAST(NEW.fmv_usd, v_backed);
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;
-- <<< END verbatim <<<

CREATE TRIGGER panini_fmv_snapshots_withhold_over_cap_trg
  BEFORE INSERT OR UPDATE OF fmv_usd ON panini_fmv_snapshots
  FOR EACH ROW EXECUTE FUNCTION public.panini_fmv_snapshots_withhold_over_cap();

INSERT INTO panini_editions VALUES ('e1','x1'),('e2','x2'),('e3','x3'),('e4','x4'),('e5','x5'),('e6','x6'),('e7','x7'),('e8','x8');
-- x6: three sales, last-3 median 15,000, plus an OLDER 150,000 sale that must not lift the ceiling.
-- x7: two real sales and a zero-amount row: not three sales. x8: three sales, median 12,000.
INSERT INTO panini_sales VALUES
  ('x6', now() - interval '400 days', 150000),
  ('x6', now() - interval '30 days', 14000), ('x6', now() - interval '20 days', 15000), ('x6', now() - interval '10 days', 22000),
  ('x7', now() - interval '9 days', 20000), ('x7', now() - interval '8 days', 21000), ('x7', now() - interval '7 days', 0),
  ('x8', now() - interval '3 days', 12000), ('x8', now() - interval '2 days', 11000), ('x8', now() - interval '1 days', 13000);

INSERT INTO panini_fmv_snapshots VALUES
  (1, 'e1', 500000, 'ASK_ONLY', 'panini-1.4.0'),
  (2, 'e2', 62509,  'HIGH',     'panini-1.4.0'),
  (3, 'e3', 10000,  'LOW',      'panini-1.4.0'),
  (4, 'e4', 9999.99,'MEDIUM',   'panini-1.4.0'),
  (5, 'e5', NULL,   'ASK_ONLY', 'panini-1.4.0');

SELECT _assert((SELECT fmv_usd IS NULL FROM panini_fmv_snapshots WHERE id = 1), 'R1: a $500,000 ASK_ONLY insert is withheld');
SELECT _assert((SELECT fmv_usd IS NULL FROM panini_fmv_snapshots WHERE id = 2), 'R1: HIGH is not exempt (the published FMV withholds it too)');
SELECT _assert_eq((SELECT fmv_usd::text FROM panini_fmv_snapshots WHERE id = 3), '10000', 'R2: exactly the cap passes');
SELECT _assert_eq((SELECT fmv_usd::text FROM panini_fmv_snapshots WHERE id = 4), '9999.99', 'R2: below the cap passes');
SELECT _assert((SELECT fmv_usd IS NULL FROM panini_fmv_snapshots WHERE id = 5), 'R2: NULL stays NULL');
-- 2026-12-15 (deep-audit C-3): a withheld price is NO_DATA; a passing one keeps its label.
SELECT _assert_eq((SELECT string_agg(confidence, ',' ORDER BY id) FROM panini_fmv_snapshots WHERE id IN (1, 2, 3, 4)),
  'NO_DATA,NO_DATA,LOW,MEDIUM', 'R6: withheld rows are NO_DATA, rows at or under the cap keep their confidence');

UPDATE panini_fmv_snapshots SET fmv_usd = 25000 WHERE id = 4;
SELECT _assert_eq((SELECT coalesce(fmv_usd::text, 'null') || '/' || confidence || '/' || algo_version FROM panini_fmv_snapshots WHERE id = 4),
  'null/NO_DATA/panini-1.4.0', 'R3: an update above the cap is withheld as NO_DATA (2026-12-15, C-3); algo_version untouched');

INSERT INTO panini_fmv_snapshots VALUES
  (6, 'e6', 62000, 'LOW',    'panini-1.4.2'),
  (7, 'e7', 20500, 'MEDIUM', 'panini-1.4.2'),
  (8, 'e8', 11500, 'MEDIUM', 'panini-1.4.2'),
  (9, 'e9', 30000, 'LOW',    'panini-1.4.2');
SELECT _assert_eq((SELECT fmv_usd::text FROM panini_fmv_snapshots WHERE id = 6), '15000', 'R4: kept at the median of the last 3 sales, not the written price or the old 150,000 sale');
SELECT _assert((SELECT fmv_usd IS NULL FROM panini_fmv_snapshots WHERE id = 7), 'R4: two sales and a zero-amount row are not three sales');
SELECT _assert_eq((SELECT fmv_usd::text FROM panini_fmv_snapshots WHERE id = 8), '11500', 'R4: a price under the last-3 median passes as written');
SELECT _assert((SELECT fmv_usd IS NULL FROM panini_fmv_snapshots WHERE id = 9), 'R1: an edition the catalogue does not know is withheld');

-- R5 (2026-12-06): a sale with a reciprocal-flagged account on either side backs nothing.
-- x10: three $150k sales, each with flagged "ringA" on one side (case differs), and nothing else -> withheld.
-- x11: the three newest sales are ring trades at $200k; three older clean sales (median 20,000) are what count.
INSERT INTO big_spender_wallets VALUES ('ringa', true), ('RingB', true), ('honest', false);
INSERT INTO panini_editions VALUES ('e10','x10'),('e11','x11');
INSERT INTO panini_sales VALUES
  ('x10', now() - interval '3 days', 150000, 'RingA', 'collector1'), ('x10', now() - interval '2 days', 150000, 'collector2', 'RINGA'), ('x10', now() - interval '1 days', 150000, 'ringb', 'ringa'),
  ('x11', now() - interval '3 days', 200000, 'ringa', 'ringb'), ('x11', now() - interval '2 days', 200000, 'ringb', 'ringa'), ('x11', now() - interval '1 days', 200000, 'RingA', 'honest'),
  ('x11', now() - interval '90 days', 18000, 'honest', 'c3'), ('x11', now() - interval '80 days', 20000, 'c4', 'honest'), ('x11', now() - interval '70 days', 26000, 'c5', NULL);
INSERT INTO panini_fmv_snapshots VALUES
  (10, 'e10', 150000, 'MEDIUM', 'panini-1.4.2'),
  (11, 'e11', 200000, 'MEDIUM', 'panini-1.4.2');
SELECT _assert((SELECT fmv_usd IS NULL FROM panini_fmv_snapshots WHERE id = 10), 'R5: three sales that all involve a reciprocal-flagged account back no price');
SELECT _assert_eq((SELECT fmv_usd::text FROM panini_fmv_snapshots WHERE id = 11), '20000', 'R5: the price is held to the last 3 sales between unflagged accounts, not the newer ring trades');

UPDATE panini_fmv_snapshots SET fmv_usd = 99000 WHERE id = 8;
SELECT _assert_eq((SELECT fmv_usd::text FROM panini_fmv_snapshots WHERE id = 8), '12000', 'R3/R4: an update above the cap is held to the last-3 median');

SELECT '✓ panini_fmv_snapshots_withhold_over_cap: all assertions passed' AS result;

ROLLBACK;
