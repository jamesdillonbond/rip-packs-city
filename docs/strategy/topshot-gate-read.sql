-- docs/strategy/topshot-gate-read.sql: the weekly read behind the Top Shot gate (go-live-2026-09.md section 6 item 5).
-- Read-only. ~10-30 s. The drop-day read waits for docs/pending-sql/20270101-topshot-price-at-sale.sql.
--
-- 1. WEEKLY, last 5 PT weeks. `gate` is the gate's own number: share of sales within +/-25 % of the price
--    published at least a day before (it matches fmv_accuracy_weekly to ~0.2). The columns beside it are context,
--    NOT the gate:
--      naive      the same sales scored by the median of the edition's last 3 sales. If `gate` falls and `naive`
--                 falls with it, the market moved; if only `gate` falls, the pricing did.
--      or_10c     within 25 % OR within 10 cents. Most of these sales are under $1, where 25 % is a few cents.
--      gate_ge1 / naive_ge1   both tests on sales of $1 and up.
-- DROP DAY: never score a past day from fmv_snapshots. It keeps about one row per edition per UTC day, so it answers
-- with the day before's price.

-- 1
WITH s AS (
  SELECT edition_id, price_usd::numeric AS p, sold_at AS t,
         date_trunc('week', sold_at AT TIME ZONE 'America/Los_Angeles')::date AS wk
    FROM public.sales_market
   WHERE collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
     AND sold_at >= (date_trunc('week', now() AT TIME ZONE 'America/Los_Angeles') - interval '28 days') AT TIME ZONE 'America/Los_Angeles'
     AND price_usd > 0 AND COALESCE(serial_number, 999999) > 25
), j AS (
  SELECT s.*, f.pub, f.conf, l.naive
    FROM s
    CROSS JOIN LATERAL (
      SELECT x.fmv_usd::numeric AS pub, x.confidence::text AS conf FROM public.fmv_snapshots x
       WHERE x.edition_id = s.edition_id AND x.computed_at <= s.t - interval '1 day'
       ORDER BY x.computed_at DESC LIMIT 1) f
    CROSS JOIN LATERAL (
      SELECT (percentile_cont(0.5) WITHIN GROUP (ORDER BY q.price_usd))::numeric AS naive
        FROM (SELECT y.price_usd FROM public.sales_market y
               WHERE y.edition_id = s.edition_id AND y.sold_at < s.t - interval '1 day' AND y.sold_at > s.t - interval '31 days'
                 AND y.price_usd > 0 AND COALESCE(y.serial_number, 999999) > 25
               ORDER BY y.sold_at DESC LIMIT 3) q) l
   WHERE f.pub > 0 AND f.conf IN ('HIGH', 'MEDIUM')
)
SELECT conf, wk, count(*) AS n,
       round(100.0 * avg((abs(pub / p - 1) <= 0.25)::int), 1) AS gate,
       round(100.0 * avg((abs(naive / p - 1) <= 0.25)::int) FILTER (WHERE naive IS NOT NULL), 1) AS naive,
       round(100.0 * avg((abs(pub / p - 1) <= 0.25 OR abs(pub - p) <= 0.10)::int), 1) AS or_10c,
       round(100.0 * avg((abs(pub / p - 1) <= 0.25)::int) FILTER (WHERE p >= 1), 1) AS gate_ge1,
       round(100.0 * avg((abs(naive / p - 1) <= 0.25)::int) FILTER (WHERE p >= 1 AND naive IS NOT NULL), 1) AS naive_ge1,
       round(100.0 * avg((p < 1)::int), 1) AS pct_under_1
  FROM j GROUP BY 1, 2 ORDER BY 1, 2;

