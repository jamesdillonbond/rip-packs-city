-- audit_20261224: the RPC Index for Disney Pinnacle learns the "Limited Release" edition type (2026-12-24).
--
-- WHY. Disney Pinnacle introduced a sixth sold edition type with Holiday 2026 (12-23). The view's CASE did not know it,
-- so its sales fell to UNKNOWN: 250 sales in the first 19 hours, in 'ALL' but in no tier's line.
-- WHAT. By the official rules (disney-pinnacle-holiday-2026-official-rules, 4b) Standard, Silver Sparkle, Golden and
-- Digital Display are "minted to demand and have no mint cap" → OPEN; Radiant Glass (35 a design) and Holographic
-- Titanium (3 a design) are capped → LIMITED. Nothing else in the view changes: same columns, same grain, same rows.
-- REVERT: re-run the CREATE OR REPLACE VIEW of 20261123221000.

CREATE OR REPLACE VIEW public.pinnacle_market_index_daily WITH (security_invoker = on) AS
WITH s AS (
  SELECT ps.sold_at::date AS d,
         CASE WHEN pc.edition_type IN ('Legendary Edition', 'Genesis Edition') THEN 'LEGENDARY'
              WHEN pc.edition_type IN ('Limited Edition', 'Limited Event Edition') THEN 'LIMITED'
              WHEN pc.edition_type = 'Limited Release' AND pc.variant IN ('Radiant Glass', 'Holographic Titanium') THEN 'LIMITED'
              WHEN pc.edition_type IN ('Open Edition', 'Open Event Edition', 'Starter Edition', 'Limited Release') THEN 'OPEN'
              ELSE 'UNKNOWN' END AS tier,
         ps.sale_price_usd AS price_usd
    FROM public.pinnacle_sales ps
    LEFT JOIN public.pinnacle_catalog pc ON pc.render_id = ps.render_id
   WHERE ps.sold_at >= (CURRENT_DATE - 120)
     AND ps.sale_price_usd > 0
)
SELECT s.d, s.tier,
       count(*)::integer AS sales,
       round(sum(s.price_usd), 2) AS volume_usd,
       round((percentile_cont(0.5) WITHIN GROUP (ORDER BY s.price_usd::double precision))::numeric, 2) AS median_px,
       round(avg(s.price_usd), 2) AS avg_px,
       round(max(s.price_usd), 2) AS max_px
  FROM s
 GROUP BY s.d, s.tier
UNION ALL
SELECT s.d, 'ALL'::text AS tier,
       count(*)::integer AS sales,
       round(sum(s.price_usd), 2) AS volume_usd,
       round((percentile_cont(0.5) WITHIN GROUP (ORDER BY s.price_usd::double precision))::numeric, 2) AS median_px,
       round(avg(s.price_usd), 2) AS avg_px,
       round(max(s.price_usd), 2) AS max_px
  FROM s
 GROUP BY s.d;

REVOKE ALL ON TABLE public.pinnacle_market_index_daily FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.pinnacle_market_index_daily TO service_role;

COMMENT ON VIEW public.pinnacle_market_index_daily IS
  'The RPC Index for Disney Pinnacle (2026-11-23): daily sales / volume / median / avg / max per edition-type tier (LEGENDARY = Legendary+Genesis, LIMITED = Limited+Limited Event+the capped Limited Release finishes (Radiant Glass, Holographic Titanium), OPEN = Open+Open Event+Starter+the uncapped Limited Release finishes, UNKNOWN = uncatalogued render) plus ALL, trailing 120 days, real sales only. Same shape as allday_market_index_daily.';
