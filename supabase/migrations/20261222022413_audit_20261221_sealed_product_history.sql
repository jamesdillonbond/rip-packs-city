-- 2026-12-21 (Trevor: "Do it all"): one sealed product's nightly TCGplayer market price, for its /sealed/<id>
-- page. One row per day (the Normal printing when a product has several). Service-role only.
CREATE OR REPLACE FUNCTION public.get_sealed_product_history(p_product_id uuid)
RETURNS TABLE(snapshot_date date, market_usd numeric, low_usd numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT DISTINCT ON (s.snapshot_date) s.snapshot_date, s.market_usd, s.low_usd
    FROM public.sealed_price_snapshots s
   WHERE s.product_id = p_product_id AND s.market_usd IS NOT NULL
   ORDER BY s.snapshot_date, (s.sub_type = 'Normal') DESC;
$$;
COMMENT ON FUNCTION public.get_sealed_product_history(uuid) IS
  'One sealed product''s nightly market price (one row per day), for /sealed/<id>. Service-role only. 2026-12-21.';
-- anon-exec: revoked (get_sealed_product_history) — new SECDEF read; only the server (service_role) calls it.
REVOKE EXECUTE ON FUNCTION public.get_sealed_product_history(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_sealed_product_history(uuid) TO service_role;
