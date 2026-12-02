-- scripts/fmv-paired-read.sql — the weekly R125 PAIRED read for every collection priced from
-- sales_market + fmv_snapshots (nfl_all_day, nba_top_shot, laliga_golazos, candy_mlb, ...).
-- Panini has its own (scripts/panini-fmv-paired-read.sql); Pinnacle has pinnacle_fmv_sales_backtest().
--
-- WHY PAIRED. fmv_sales_backtest(collection, days) scores `published` on every sale with a snapshot
-- but `last3_median_30d` only on sales WITH a prior sale, so the two rows rank estimators on
-- DIFFERENT populations (11-22 All Day: n 3,938 vs 3,543) — that is not a comparison. Here both
-- are scored on the SAME sales (those the naive can price). Same definitions as the function:
-- serial > 25, the snapshot in force 1 day before the sale, naive = median of the edition's last
-- <= 3 sales between 31 d and 1 d before it.
--
-- THE RULE IT FEEDS (nfl-all-day.md "Weekly paired backtest read"): R125 reopens if a tier's
-- paired within-25 share sits > 3 pts below naive on TWO CONSECUTIVE weeks. So this prints the
-- last two full 7-day windows (wk 0 = the 7 d to now, wk 1 = the 7 d before) side by side.
-- ⚠ A rule firing is a hypothesis, not a lever (11-22: LOW fired but the 8-week distribution did
-- not support one) — read the gap's history before acting.
--
-- ⚠ READ IT PER PRICE BAND (first run 2026-12-02). All Day's median sale is $0.08–0.15, so a
-- count-share like within-±25 % is decided by PENNY sales, where one tick ($0.08 vs $0.12) is 50 %.
-- 12-02: All Day ALL fell to -3.2 pts vs naive (HIGH -8.1, ratio 1.33) — entirely in the <$1 band
-- (92 % of sales, 37 % of dollars) as prices drifted $0.12 → $0.08; on >= $1 published was level on
-- count and better dollar-weighted (WAPE 44 vs 58). Judge the rule on the >= $1 band and on WAPE.
--
-- Codified 2026-12-02 (Claude Code cloud) after the weekly read lapsed twice (11-05 → 11-22 → 12-02).
-- Read-only. Set the collection on the marked line (long-form slug). ~5–30 s per collection.

WITH s AS (
  SELECT s.edition_id, s.price_usd::numeric AS p, s.sold_at AS t,
         CASE WHEN s.sold_at > now() - interval '7 days' THEN 0 ELSE 1 END AS wk
  FROM public.sales_market s
  WHERE s.collection = 'nfl_all_day'                                   -- ← the collection
    AND s.sold_at > now() - interval '14 days'
    AND s.price_usd > 0 AND s.edition_id IS NOT NULL
    AND COALESCE(s.serial_number, 999999) > 25
), j AS (
  SELECT s.wk, s.p, f.fmv_usd::numeric AS pub, f.confidence::text AS conf, l.last3::numeric AS naive
  FROM s
  CROSS JOIN LATERAL (
    SELECT x.fmv_usd, x.confidence FROM public.fmv_snapshots x
    WHERE x.edition_id = s.edition_id AND x.computed_at < s.t - interval '1 day'
    ORDER BY x.computed_at DESC LIMIT 1) f
  CROSS JOIN LATERAL (
    SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY q.price_usd) AS last3
    FROM (SELECT y.price_usd FROM public.sales_market y
          WHERE y.edition_id = s.edition_id
            AND y.sold_at < s.t - interval '1 day' AND y.sold_at > s.t - interval '31 days'
            AND y.price_usd > 0 AND COALESCE(y.serial_number, 999999) > 25
          ORDER BY y.sold_at DESC LIMIT 3) q) l
  WHERE f.fmv_usd > 0 AND l.last3 IS NOT NULL                          -- PAIRED: naive must price it too
)
SELECT CASE WHEN p >= 1 THEN '>=1' ELSE '<1' END AS band, COALESCE(conf, 'ALL') AS tier, wk, count(*) AS n,
       round(100.0 * avg((abs(pub / p - 1) <= 0.25)::int), 1)   AS pub_within25,
       round(100.0 * avg((abs(naive / p - 1) <= 0.25)::int), 1) AS naive_within25,
       round(100.0 * avg((abs(pub / p - 1) <= 0.25)::int) - 100.0 * avg((abs(naive / p - 1) <= 0.25)::int), 1) AS gap_pts,
       round(100.0 * sum(abs(pub - p)) / sum(p), 1)             AS pub_wape,
       round(100.0 * sum(abs(naive - p)) / sum(p), 1)           AS naive_wape,
       round((percentile_cont(0.5) WITHIN GROUP (ORDER BY (pub / p)::double precision))::numeric, 3) AS pub_ratio,
       round(sum(p), 0) AS usd
FROM j
GROUP BY 1, ROLLUP(conf), wk
HAVING wk IS NOT NULL
ORDER BY band, tier, wk;
