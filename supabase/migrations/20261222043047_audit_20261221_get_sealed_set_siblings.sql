-- 2026-12-21 evening (Trevor: "Keep going"): "More from this set" on /sealed/<id> — the other board-type products of the
-- same game and set, each with its latest market price (within 14 days) and MSRP fields; the app applies the verified-MSRP
-- rule and the pre-order rule. Most valuable first, at most 12.
CREATE OR REPLACE FUNCTION public.get_sealed_set_siblings(p_product_id uuid)
RETURNS TABLE(id uuid, name text, product_type text, image_url text, market_usd numeric, priced_on date, msrp_usd numeric, msrp_source text, group_published_on date)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT o.id, o.name, o.product_type, o.image_url, l.market_usd, l.snapshot_date, o.msrp_usd, o.msrp_source, o.group_published_on::date
    FROM sealed_products me
    JOIN sealed_products o ON o.game = me.game AND o.group_name = me.group_name AND o.id <> me.id
    CROSS JOIN LATERAL (
      SELECT s.market_usd, s.snapshot_date FROM sealed_price_snapshots s
       WHERE s.product_id = o.id AND s.snapshot_date >= current_date - 14 AND s.market_usd > 0
       ORDER BY s.snapshot_date DESC LIMIT 1) l
   WHERE me.id = p_product_id
     AND o.product_type IN ('booster_box','etb','booster_bundle','collection','tin','booster_pack','booster_box_case')
   ORDER BY l.market_usd DESC, o.id
   LIMIT 12
$$;
COMMENT ON FUNCTION public.get_sealed_set_siblings(uuid) IS 'Other board-type products of a sealed product''s set, latest price each, for /sealed/<id>. Service-role only. 2026-12-21.';
-- anon-exec: revoked (get_sealed_set_siblings) — new SECDEF read; only the server (service_role) calls it.
REVOKE EXECUTE ON FUNCTION public.get_sealed_set_siblings(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_sealed_set_siblings(uuid) TO service_role;
