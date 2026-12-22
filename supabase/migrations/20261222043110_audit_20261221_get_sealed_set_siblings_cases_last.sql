-- 2026-12-21 evening: cases sort after single products (they crowded the list: 11 of 12 on Prismatic Evolutions), and a
-- price counts only within 4 days (the product page's own staleness line, not 14).
-- anon-exec: unchanged (get_sealed_set_siblings) — CREATE OR REPLACE of the function created minutes earlier; ACL preserved (service_role only).
CREATE OR REPLACE FUNCTION public.get_sealed_set_siblings(p_product_id uuid)
RETURNS TABLE(id uuid, name text, product_type text, image_url text, market_usd numeric, priced_on date, msrp_usd numeric, msrp_source text, group_published_on date)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT o.id, o.name, o.product_type, o.image_url, l.market_usd, l.snapshot_date, o.msrp_usd, o.msrp_source, o.group_published_on::date
    FROM sealed_products me
    JOIN sealed_products o ON o.game = me.game AND o.group_name = me.group_name AND o.id <> me.id
    CROSS JOIN LATERAL (
      SELECT s.market_usd, s.snapshot_date FROM sealed_price_snapshots s
       WHERE s.product_id = o.id AND s.snapshot_date >= current_date - 4 AND s.market_usd > 0
       ORDER BY s.snapshot_date DESC LIMIT 1) l
   WHERE me.id = p_product_id
     AND o.product_type IN ('booster_box','etb','booster_bundle','collection','tin','booster_pack','booster_box_case')
   ORDER BY (o.product_type = 'booster_box_case'), l.market_usd DESC, o.id
   LIMIT 12
$$;
