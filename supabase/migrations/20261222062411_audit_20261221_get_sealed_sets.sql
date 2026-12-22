-- 2026-12-21 night (Trevor: "Keep going"): /sealed/sets — every set of a game with at least one board-type product
-- priced $5+ in the last 14 days (the set page's own bar), newest release first: product count, how many carry a
-- verified MSRP, and the top market price. Service-role only (the page reads it server-side).
CREATE OR REPLACE FUNCTION public.get_sealed_sets(p_game text)
RETURNS TABLE(group_id bigint, group_name text, released_on date, products integer, with_msrp integer, top_market numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH latest AS (
    SELECT DISTINCT ON (s.product_id) s.product_id, s.market_usd
      FROM public.sealed_price_snapshots s JOIN public.sealed_products p ON p.id = s.product_id
     WHERE p.game = p_game AND s.market_usd IS NOT NULL AND s.snapshot_date >= current_date - 14
       AND p.product_type IN ('booster_box','etb','booster_bundle','collection','tin','booster_pack','booster_box_case')
     ORDER BY s.product_id, s.snapshot_date DESC, (s.sub_type = 'Normal') DESC
  )
  SELECT p.group_id::bigint, max(p.group_name), max(p.group_published_on)::date, count(*)::int,
         count(*) FILTER (WHERE p.msrp_source ~* '^verified' AND p.msrp_usd > 0)::int, max(l.market_usd)
    FROM latest l JOIN public.sealed_products p ON p.id = l.product_id
   WHERE l.market_usd >= 5
   GROUP BY p.group_id
   ORDER BY max(p.group_published_on) DESC NULLS LAST, max(p.group_name)
$$;
COMMENT ON FUNCTION public.get_sealed_sets(text) IS 'Sets of a game with a board-type product priced $5+ in 14 days, newest first, for /sealed/sets. Service-role only. 2026-12-21.';
-- anon-exec: revoked (get_sealed_sets) — new SECDEF read; only the server (service_role) calls it.
REVOKE EXECUTE ON FUNCTION public.get_sealed_sets(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_sealed_sets(text) TO service_role;
