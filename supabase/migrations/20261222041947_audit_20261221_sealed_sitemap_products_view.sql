-- 2026-12-21 evening (Trevor: "Keep going"): the /sealed/<id> product pages for the sitemap — products of a type the
-- board shows, with a market price of $5+ read in the last 14 days (the board's own floor), and their latest read date.
-- The app keeps only the games that are launched on /sealed. security_invoker: the reader is service_role.
CREATE OR REPLACE VIEW public.sealed_sitemap_products WITH (security_invoker = on) AS
SELECT p.id, p.game, max(s.snapshot_date) AS last_priced_on
  FROM public.sealed_products p
  JOIN public.sealed_price_snapshots s ON s.product_id = p.id
 WHERE p.product_type IN ('booster_box','etb','booster_bundle','collection','tin','booster_pack','booster_box_case')
   AND s.snapshot_date >= current_date - 14 AND s.market_usd >= 5
 GROUP BY p.id, p.game;
COMMENT ON VIEW public.sealed_sitemap_products IS 'Sealed product pages worth a sitemap URL (public types, priced $5+ in 14 days). Read by lib/sitemap-data.ts with service_role. 2026-12-21.';
REVOKE ALL ON public.sealed_sitemap_products FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.sealed_sitemap_products TO service_role;
