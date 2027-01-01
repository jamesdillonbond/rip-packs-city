-- PREPARED 2027-01-01, NOT APPLIED. Auto mode blocked the apply; it waits for Trevor's yes.
-- TO SHIP: (1) apply the migration part; (2) save it as supabase/migrations/<applied version>_audit_20270101_topshot_price_at_sale.sql;
-- (3) git apply docs/pending-sql/20270101-topshot-price-at-sale.route-and-pin.patch and set that file name in the drift guard;
-- (4) npm run preflight, ledger, push. Order matters: the function must exist before the route calls it.
-- Tested: the DB test and the route test pass, a planted defect in each was caught. The full preflight has not finished.
--
-- audit_20270101_topshot_price_at_sale
--
-- 2027-01-01 (Claude Code cloud, strategy review follow-up; Trevor: "Keep going and do what you can that makes sense").
-- WHY: the Top Shot gate has a drop-day leg, ">= 70 % within +/-25 % AT the sale" (go-live-2026-09.md section 6 item 5).
-- It could not be read after the day. fmv_snapshots keeps about one row per edition per UTC day (each re-price deletes
-- that day's earlier rows), so a later read scores a sale against the day before. Read 2027-01-01: on 12-30 PT, 87 % of
-- sales were scored against a price that may have been replaced (64.5 % within 25), the other 13 % read 79.3.
-- WHAT: one row per Top Shot market sale with the price published when it sold. /api/fmv-recalc calls the function at the
-- START of each run, before that run replaces anything. No new cron job (lane budget, strategy-2026-11-22.md Move 4).
-- COST: the read is ~2.4k buffers, ~50 ms (595 sales, EXPLAIN ANALYZE 2027-01-01). ~3-5k rows a day, kept 180 days.
-- READ IT: the drop-day read at the end of this file. Internal: confidence is never shown to users.
-- anon-exec: REVOKED (capture_topshot_price_at_sale) -- service_role only, called by /api/fmv-recalc.
-- REVERT: remove the call in app/api/fmv-recalc/route.ts, then
--   DROP FUNCTION public.capture_topshot_price_at_sale(); DROP TABLE public.topshot_price_at_sale;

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
CREATE INDEX IF NOT EXISTS topshot_price_at_sale_sold_at_idx ON public.topshot_price_at_sale (sold_at);
ALTER TABLE public.topshot_price_at_sale ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.topshot_price_at_sale FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.topshot_price_at_sale TO service_role;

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

REVOKE EXECUTE ON FUNCTION public.capture_topshot_price_at_sale() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.capture_topshot_price_at_sale() TO service_role;

-- ---- Drop-day read (run by hand, not part of the migration) ----
/*
-- 2. DROP DAY, from topshot_price_at_sale (starts 2027-01-01). ⛔ Never score a past day from fmv_snapshots: it keeps
--    about one row per edition per UTC day, so it answers with the day before's price. `unknown_pct` is the share of
--    sales whose price had already been replaced when it was captured; they are left out. If it is over ~10 the day is
--    not measured. Unpriced sales count as misses in `within_25_of_all`.
-- 2
SELECT (sold_at AT TIME ZONE 'America/Los_Angeles')::date AS pt_day, count(*) AS sales,
       round(100.0 * avg(price_replaced::int), 1) AS unknown_pct,
       round(100.0 * avg((fmv_usd IS NULL OR fmv_usd <= 0)::int) FILTER (WHERE NOT price_replaced), 1) AS unpriced_pct,
       round(100.0 * avg((abs(fmv_usd / price_usd - 1) <= 0.25)::int) FILTER (WHERE NOT price_replaced AND fmv_usd > 0), 1) AS within_25,
       round(100.0 * avg((COALESCE(abs(fmv_usd / price_usd - 1) <= 0.25, false))::int) FILTER (WHERE NOT price_replaced), 1) AS within_25_of_all
  FROM public.topshot_price_at_sale
 WHERE COALESCE(serial_number, 999999) > 25
 GROUP BY 1 ORDER BY 1;
*/
