-- 2026-12-21 (Trevor: "Keep digging and probing"): the public /sealed board read every view out of ONE
-- 300-row slice (MSRP rows first, then by price), so on Pokémon and Magic any product without an MSRP
-- under ~$600 never reached the page — the Elite Trainer Box filter, "Moving" and "Most valuable" were
-- silently partial. This reads the view itself: filter by type, apply the board's rules (verified MSRP
-- only, no vs-MSRP on a pre-order, no price >3 days behind the game's newest), order by the view, and
-- return the full count so the page can say "first N of M".
SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public.get_sealed_board_view(p_game text, p_view text, p_types text[], p_limit integer)
RETURNS TABLE(product_id uuid, game text, group_name text, name text, product_type text, tcgplayer_url text,
              image_url text, msrp_usd numeric, msrp_source text, released_on date, market_usd numeric,
              priced_on date, spread_pct numeric, change_7d_pct numeric, change_30d_pct numeric, total_count bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH prods AS (
    SELECT p.* FROM public.sealed_products p
     WHERE p.game = p_game AND (p_types IS NULL OR p.product_type = ANY (p_types))
  ), latest AS (
    SELECT DISTINCT ON (s.product_id) s.product_id, s.market_usd, s.snapshot_date
      FROM public.sealed_price_snapshots s JOIN prods p ON p.id = s.product_id
     WHERE s.market_usd IS NOT NULL AND s.snapshot_date >= current_date - 14
     ORDER BY s.product_id, s.snapshot_date DESC, (s.sub_type = 'Normal') DESC
  ), newest AS (
    SELECT max(snapshot_date) AS d FROM latest
  ), base AS (
    SELECT p.id, p.game, p.group_name, p.name, p.product_type, p.tcgplayer_url, p.image_url,
           CASE WHEN p.msrp_source ~* '^verified' AND p.msrp_usd > 0 THEN p.msrp_usd END AS msrp,
           p.msrp_source, p.group_published_on, l.market_usd, l.snapshot_date,
           COALESCE(p.group_published_on > (now() AT TIME ZONE 'America/Los_Angeles')::date, false) AS preorder
      FROM prods p JOIN latest l ON l.product_id = p.id
     WHERE l.market_usd >= 5 AND l.snapshot_date >= (SELECT d FROM newest) - 3
  ), scored AS (
    SELECT b.*,
           CASE WHEN b.msrp IS NOT NULL AND NOT b.preorder THEN round((b.market_usd / b.msrp - 1) * 100, 1) END AS spread,
           (SELECT round((b.market_usd / NULLIF(o.market_usd, 0) - 1) * 100, 1)
              FROM public.sealed_price_snapshots o
             WHERE o.product_id = b.id AND o.market_usd IS NOT NULL AND o.snapshot_date <= b.snapshot_date - 7
             ORDER BY o.snapshot_date DESC, (o.sub_type = 'Normal') DESC LIMIT 1) AS c7,
           (SELECT round((b.market_usd / NULLIF(o.market_usd, 0) - 1) * 100, 1)
              FROM public.sealed_price_snapshots o
             WHERE o.product_id = b.id AND o.market_usd IS NOT NULL AND o.snapshot_date <= b.snapshot_date - 30
             ORDER BY o.snapshot_date DESC, (o.sub_type = 'Normal') DESC LIMIT 1) AS c30
      FROM base b
  ), filtered AS (
    SELECT * FROM scored WHERE p_view IS DISTINCT FROM 'below' OR spread < 0
  )
  SELECT f.id, f.game, f.group_name, f.name, f.product_type, f.tcgplayer_url, f.image_url, f.msrp, f.msrp_source,
         f.group_published_on, f.market_usd, f.snapshot_date, f.spread, f.c7, f.c30, count(*) OVER ()
    FROM filtered f
   ORDER BY
     CASE WHEN p_view = 'below' THEN f.spread END ASC NULLS LAST,
     CASE WHEN p_view = 'market' THEN f.market_usd END DESC NULLS LAST,
     CASE WHEN p_view = 'change30' THEN f.c30 END DESC NULLS LAST,
     CASE WHEN p_view IS NULL OR p_view NOT IN ('below', 'market', 'change30') THEN f.spread END DESC NULLS LAST,
     f.market_usd DESC, f.id
   LIMIT LEAST(GREATEST(COALESCE(p_limit, 100), 1), 500);
$$;

COMMENT ON FUNCTION public.get_sealed_board_view(text, text, text[], integer) IS
  'Public /sealed board, one view (spread | below | market | change30), types filtered, full count in total_count. Service-role only (the page reads it server-side). 2026-12-21.';

-- anon-exec: revoked (get_sealed_board_view) — new SECDEF read; only the server (service_role) calls it.
REVOKE EXECUTE ON FUNCTION public.get_sealed_board_view(text, text, text[], integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_sealed_board_view(text, text, text[], integer) TO service_role;

-- Product types a game has on the board (priced ≥ $5 in the last 14 days), for the type chips.
CREATE OR REPLACE FUNCTION public.get_sealed_board_types(p_game text)
RETURNS TABLE(product_type text, n bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p.product_type, count(*)
    FROM public.sealed_products p
   WHERE p.game = p_game
     AND EXISTS (SELECT 1 FROM public.sealed_price_snapshots s
                  WHERE s.product_id = p.id AND s.snapshot_date >= current_date - 14 AND s.market_usd >= 5)
   GROUP BY p.product_type;
$$;
-- anon-exec: revoked (get_sealed_board_types) — new SECDEF read; only the server (service_role) calls it.
REVOKE EXECUTE ON FUNCTION public.get_sealed_board_types(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_sealed_board_types(text) TO service_role;
