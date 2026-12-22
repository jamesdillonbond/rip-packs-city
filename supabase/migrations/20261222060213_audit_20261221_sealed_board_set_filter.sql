-- 2026-12-21 night (Trevor: "Keep going"): /sealed/set/<group id> pages. get_sealed_board_view gains p_group_id (one
-- TCGCSV group = one set; group_id is unique across games), DEFAULT NULL so the live app's 5-argument named call keeps
-- resolving to it. Body otherwise identical to 20261222054336 (live body md5-verified equal before this migration).
-- The 5-arg function is dropped and the 6-arg one created in the same transaction, so no call sees neither.
SET LOCAL lock_timeout = '3s';

DROP FUNCTION public.get_sealed_board_view(text, text, text[], integer, text);

CREATE OR REPLACE FUNCTION public.get_sealed_board_view(p_game text, p_view text, p_types text[], p_limit integer, p_query text, p_group_id bigint DEFAULT NULL)
RETURNS TABLE(product_id uuid, game text, group_name text, name text, product_type text, tcgplayer_url text,
              image_url text, msrp_usd numeric, msrp_source text, released_on date, market_usd numeric,
              priced_on date, spread_pct numeric, change_7d_pct numeric, change_30d_pct numeric, total_count bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH prods AS (
    SELECT p.* FROM public.sealed_products p
     WHERE p.game = p_game AND (p_types IS NULL OR p.product_type = ANY (p_types))
       AND (p_group_id IS NULL OR p.group_id = p_group_id)
       AND (NULLIF(btrim(p_query), '') IS NULL
            OR p.name ILIKE '%' || btrim(p_query) || '%' OR p.group_name ILIKE '%' || btrim(p_query) || '%')
  ), latest AS (
    SELECT DISTINCT ON (s.product_id) s.product_id, s.market_usd, s.low_usd, s.snapshot_date
      FROM public.sealed_price_snapshots s JOIN prods p ON p.id = s.product_id
     WHERE s.market_usd IS NOT NULL AND s.snapshot_date >= current_date - 14
     ORDER BY s.product_id, s.snapshot_date DESC, (s.sub_type = 'Normal') DESC
  ), newest AS (
    -- the GAME's newest read, not the filtered set's: a search or type filter must not move the stale cut-off
    SELECT max(s.snapshot_date) AS d
      FROM public.sealed_price_snapshots s JOIN public.sealed_products p ON p.id = s.product_id
     WHERE p.game = p_game AND s.snapshot_date >= current_date - 14 AND s.market_usd IS NOT NULL
  ), base AS (
    SELECT p.id, p.game, p.group_name, p.name, p.product_type, p.tcgplayer_url, p.image_url,
           CASE WHEN p.msrp_source ~* '^verified' AND p.msrp_usd > 0 THEN p.msrp_usd END AS msrp,
           p.msrp_source, p.group_published_on, l.market_usd, l.low_usd, l.snapshot_date,
           COALESCE(p.group_published_on > (now() AT TIME ZONE 'America/Los_Angeles')::date, false) AS preorder
      FROM prods p JOIN latest l ON l.product_id = p.id
     WHERE l.market_usd >= 5 AND l.snapshot_date >= (SELECT d FROM newest) - 3
  ), scored AS (
    SELECT b.*,
           CASE WHEN b.msrp IS NOT NULL AND NOT b.preorder THEN round((b.market_usd / b.msrp - 1) * 100, 1) END AS spread,
           (SELECT round((b.market_usd / NULLIF(o.market_usd, 0) - 1) * 100, 1)
              FROM public.sealed_price_snapshots o
             WHERE o.product_id = b.id AND o.market_usd IS NOT NULL AND o.snapshot_date BETWEEN b.snapshot_date - 10 AND b.snapshot_date - 7
             ORDER BY o.snapshot_date DESC, (o.sub_type = 'Normal') DESC LIMIT 1) AS c7,
           (SELECT round((b.market_usd / NULLIF(o.market_usd, 0) - 1) * 100, 1)
              FROM public.sealed_price_snapshots o
             WHERE o.product_id = b.id AND o.market_usd IS NOT NULL AND o.snapshot_date BETWEEN b.snapshot_date - 37 AND b.snapshot_date - 30
             ORDER BY o.snapshot_date DESC, (o.sub_type = 'Normal') DESC LIMIT 1) AS c30
      FROM base b
  ), filtered AS (
    SELECT * FROM scored
     WHERE (p_view IS DISTINCT FROM 'below' OR spread < 0)
       -- 'change7' (Moved this week): a move of 5%+ against a read 7-10 days back, and a listing within 1.5x the market
       -- price, so a single sale far from any listing (an XY box at $10,500 with the cheapest at $30,000) cannot top it.
       AND (p_view IS DISTINCT FROM 'change7' OR (abs(c7) >= 5 AND low_usd IS NOT NULL AND low_usd <= 1.5 * market_usd))
       -- 'change30' takes the same listing rule (2026-12-21): its top rows were one-sale jumps with no listing near them.
       AND (p_view IS DISTINCT FROM 'change30' OR (c30 IS NOT NULL AND low_usd IS NOT NULL AND low_usd <= 1.5 * market_usd))
  )
  SELECT f.id, f.game, f.group_name, f.name, f.product_type, f.tcgplayer_url, f.image_url, f.msrp, f.msrp_source,
         f.group_published_on, f.market_usd, f.snapshot_date, f.spread, f.c7, f.c30, count(*) OVER ()
    FROM filtered f
   ORDER BY
     CASE WHEN p_view = 'below' THEN f.spread END ASC NULLS LAST,
     CASE WHEN p_view = 'market' THEN f.market_usd END DESC NULLS LAST,
     CASE WHEN p_view = 'change30' THEN f.c30 END DESC NULLS LAST,
     CASE WHEN p_view = 'change7' THEN abs(f.c7) END DESC NULLS LAST,
     CASE WHEN p_view IS NULL OR p_view NOT IN ('below', 'market', 'change30', 'change7') THEN f.spread END DESC NULLS LAST,
     f.market_usd DESC, f.id
   LIMIT LEAST(GREATEST(COALESCE(p_limit, 100), 1), 500);
$$;

COMMENT ON FUNCTION public.get_sealed_board_view(text, text, text[], integer, text, bigint) IS
  'Public /sealed board, one view (spread | below | market | change30 | change7), types filtered, full count in total_count; p_query matches product or set name (the caller escapes % and _); p_group_id narrows to one set (/sealed/set/<id>). 7d/30d moves need a read 7-10 / 30-37 days back; change7 and change30 keep products with a listing within 1.5x market. Service-role only. 2026-12-21.';
-- anon-exec: revoked (get_sealed_board_view) — new 6-arg signature; only the server (service_role) calls it.
REVOKE EXECUTE ON FUNCTION public.get_sealed_board_view(text, text, text[], integer, text, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_sealed_board_view(text, text, text[], integer, text, bigint) TO service_role;

-- The sitemap view gains group_id (appended, so CREATE OR REPLACE keeps its columns) for the set pages.
CREATE OR REPLACE VIEW public.sealed_sitemap_products WITH (security_invoker = on) AS
SELECT p.id, p.game, max(s.snapshot_date) AS last_priced_on, p.group_id
  FROM public.sealed_products p
  JOIN public.sealed_price_snapshots s ON s.product_id = p.id
 WHERE p.product_type IN ('booster_box','etb','booster_bundle','collection','tin','booster_pack','booster_box_case')
   AND s.snapshot_date >= current_date - 14 AND s.market_usd >= 5
 GROUP BY p.id, p.game, p.group_id;
