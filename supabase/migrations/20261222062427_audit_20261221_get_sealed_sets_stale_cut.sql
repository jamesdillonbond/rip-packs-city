-- 2026-12-21 night: get_sealed_sets counts a product only when its price is within 3 days of the game's newest read —
-- the board's and set page's own stale cut — so the index never links a set whose page would be 404.
-- anon-exec: unchanged (get_sealed_sets) — CREATE OR REPLACE of the function created minutes earlier; ACL preserved (service_role only).
CREATE OR REPLACE FUNCTION public.get_sealed_sets(p_game text)
RETURNS TABLE(group_id bigint, group_name text, released_on date, products integer, with_msrp integer, top_market numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH newest AS (
    SELECT max(s.snapshot_date) AS d
      FROM public.sealed_price_snapshots s JOIN public.sealed_products p ON p.id = s.product_id
     WHERE p.game = p_game AND s.snapshot_date >= current_date - 14 AND s.market_usd IS NOT NULL
  ), latest AS (
    SELECT DISTINCT ON (s.product_id) s.product_id, s.market_usd, s.snapshot_date
      FROM public.sealed_price_snapshots s JOIN public.sealed_products p ON p.id = s.product_id
     WHERE p.game = p_game AND s.market_usd IS NOT NULL AND s.snapshot_date >= current_date - 14
       AND p.product_type IN ('booster_box','etb','booster_bundle','collection','tin','booster_pack','booster_box_case')
     ORDER BY s.product_id, s.snapshot_date DESC, (s.sub_type = 'Normal') DESC
  )
  SELECT p.group_id::bigint, max(p.group_name), max(p.group_published_on)::date, count(*)::int,
         count(*) FILTER (WHERE p.msrp_source ~* '^verified' AND p.msrp_usd > 0)::int, max(l.market_usd)
    FROM latest l JOIN public.sealed_products p ON p.id = l.product_id
   WHERE l.market_usd >= 5 AND l.snapshot_date >= (SELECT d FROM newest) - 3
   GROUP BY p.group_id
   ORDER BY max(p.group_published_on) DESC NULLS LAST, max(p.group_name)
$$;
