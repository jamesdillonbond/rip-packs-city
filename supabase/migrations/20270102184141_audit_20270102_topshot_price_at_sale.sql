-- audit_20270102_topshot_price_at_sale
--
-- 2027-01-01 (Claude Code cloud, strategy review follow-up; Trevor: "Keep going and do what you can that makes sense").
-- WHY: the Top Shot gate has a drop-day leg, ">= 70 % within +/-25 % AT the sale" (go-live-2026-09.md section 6 item 5).
-- It could not be read after the day. fmv_snapshots keeps about one row per edition per UTC day (each re-price deletes
-- that day's earlier rows), so a later read scores a sale against the day before. Read 2027-01-01: on 12-30 PT, 87 % of
-- sales were scored against a price that may have been replaced (64.5 % within 25), the other 13 % read 79.3.
-- WHAT: one row per Top Shot market sale with the price published when it sold. /api/fmv-recalc calls the function at the
-- START of each run, before that run replaces anything. No new cron job (lane budget, strategy-2026-11-22.md Move 4).
-- APPROVED: Trevor, 2027-01-02: "Yes, turn on the Top Shot price record".
-- COST: the read is ~2.4k buffers, ~50 ms; 2.6 s on a cold, busy disk (850 sales, 2027-01-02). The caller stops waiting at 8 s. ~3-5k rows a day, kept 180 days.
-- READ IT: docs/strategy/topshot-gate-read.sql, query 2. Internal: confidence is never shown to users.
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
