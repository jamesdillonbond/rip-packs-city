-- DB invariant: public.capture_topshot_price_at_sale (2027-01-01) keeps the price published when a Top Shot Moment sold.
-- fmv_snapshots loses it: each re-price deletes that day's earlier rows.
--
-- The function DDL below is a VERBATIM copy of the committed migration;
-- __tests__/db-invariants-drift-guard.test.ts fails CI if this copy drifts.
--
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE TABLE sales_market (
  id uuid, collection_id uuid, edition_id uuid, serial_number integer, price_usd numeric, sold_at timestamptz, ingested_at timestamptz);
CREATE TABLE fmv_snapshots (edition_id uuid, fmv_usd numeric, confidence text, computed_at timestamptz);
CREATE TABLE IF NOT EXISTS public.topshot_price_at_sale (
  sale_id         uuid PRIMARY KEY,
  edition_id      uuid NOT NULL,
  serial_number   integer,
  price_usd       numeric NOT NULL,
  sold_at         timestamptz NOT NULL,
  ingested_at     timestamptz,
  fmv_usd         numeric,                 -- NULL = no published price at the sale
  confidence      text,
  priced_at       timestamptz,
  price_replaced  boolean NOT NULL,        -- true = the price in force at the sale is not known
  captured_at     timestamptz NOT NULL DEFAULT now()
);

-- >>> BEGIN verbatim capture_topshot_price_at_sale (keep byte-identical to the migration) >>>
CREATE OR REPLACE FUNCTION public.capture_topshot_price_at_sale()
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_n integer;
BEGIN
  INSERT INTO public.topshot_price_at_sale
    (sale_id, edition_id, serial_number, price_usd, sold_at, ingested_at, fmv_usd, confidence, priced_at, price_replaced)
  SELECT s.id, s.edition_id, s.serial_number, s.price_usd, s.sold_at, s.ingested_at,
         p.fmv_usd, p.confidence, p.computed_at,
         -- A later row from the same UTC day, and none from that day before the sale: the day's earlier price, if
         -- there was one, was already replaced. The price in force at the sale is then not known.
         (l.next_at IS NOT NULL
           AND (p.computed_at IS NULL
                OR (p.computed_at AT TIME ZONE 'UTC')::date < (s.sold_at AT TIME ZONE 'UTC')::date))
    FROM public.sales_market s
    LEFT JOIN LATERAL (
      SELECT x.fmv_usd, x.confidence::text AS confidence, x.computed_at
        FROM public.fmv_snapshots x
       WHERE x.edition_id = s.edition_id AND x.computed_at <= s.sold_at
       ORDER BY x.computed_at DESC LIMIT 1) p ON true
    LEFT JOIN LATERAL (
      SELECT y.computed_at AS next_at
        FROM public.fmv_snapshots y
       WHERE y.edition_id = s.edition_id AND y.computed_at > s.sold_at
         AND y.computed_at < ((date_trunc('day', s.sold_at AT TIME ZONE 'UTC') + interval '1 day') AT TIME ZONE 'UTC')
       ORDER BY y.computed_at LIMIT 1) l ON true
   WHERE s.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid
     AND s.ingested_at > now() - interval '3 hours'
     AND s.sold_at > now() - interval '6 hours'
     AND s.price_usd > 0
     AND s.edition_id IS NOT NULL
  ON CONFLICT (sale_id) DO NOTHING;
  GET DIAGNOSTICS v_n = ROW_COUNT;

  DELETE FROM public.topshot_price_at_sale WHERE sold_at < now() - interval '180 days';
  RETURN v_n;
END;
$function$;
-- <<< END verbatim <<<

-- e1: priced 2 days ago, sold 30 min ago. e2: never priced. e3: priced 2 days ago and again just after its sale.
INSERT INTO fmv_snapshots VALUES
  ('00000000-0000-0000-0000-0000000000e1', 1.00, 'HIGH',   now() - interval '2 days'),
  ('00000000-0000-0000-0000-0000000000e3', 9.00, 'MEDIUM', now() - interval '2 days'),
  ('00000000-0000-0000-0000-0000000000e3', 2.00, 'MEDIUM', now());
INSERT INTO sales_market VALUES
  ('00000000-0000-0000-0000-000000000001', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-0000000000e1', 50, 1.10, now() - interval '30 minutes', now()),
  ('00000000-0000-0000-0000-000000000002', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-0000000000e2', 50, 5.00, now() - interval '30 minutes', now()),
  ('00000000-0000-0000-0000-000000000003', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-0000000000e3', 50, 2.10, now() - interval '1 microsecond', now()),
  -- left out: another collection, and an old sale that a backfill ingested just now
  ('00000000-0000-0000-0000-000000000004', 'dee28451-5d62-409e-a1ad-a83f763ac070', '00000000-0000-0000-0000-0000000000e1', 50, 1.10, now() - interval '30 minutes', now()),
  ('00000000-0000-0000-0000-000000000005', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-0000000000e1', 50, 1.10, now() - interval '3 days', now());

SELECT _assert_eq(capture_topshot_price_at_sale()::text, '3', 'captures the three recent Top Shot sales only');
SELECT _assert_eq((SELECT fmv_usd::text || ' ' || confidence || ' ' || price_replaced::text FROM topshot_price_at_sale WHERE sale_id = '00000000-0000-0000-0000-000000000001'), '1.00 HIGH false', 'the price in force at the sale');
SELECT _assert_eq((SELECT (fmv_usd IS NULL)::text || ' ' || price_replaced::text FROM topshot_price_at_sale WHERE sale_id = '00000000-0000-0000-0000-000000000002'), 'true false', 'never priced is kept as NULL, not dropped');
SELECT _assert_eq((SELECT price_replaced::text FROM topshot_price_at_sale WHERE sale_id = '00000000-0000-0000-0000-000000000003'), 'true', 'a price replaced before the capture is flagged as not known');

-- The re-price that follows deletes the old row and writes a new one: the record does not move.
UPDATE fmv_snapshots SET fmv_usd = 77 WHERE edition_id = '00000000-0000-0000-0000-0000000000e1';
SELECT _assert_eq(capture_topshot_price_at_sale()::text, '0', 'a second run adds nothing');
SELECT _assert_eq((SELECT fmv_usd::text FROM topshot_price_at_sale WHERE sale_id = '00000000-0000-0000-0000-000000000001'), '1.00', 'the first capture stands');

ROLLBACK;
