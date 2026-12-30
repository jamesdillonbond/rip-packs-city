-- audit_20261229_sales_leaderboard_filters_by_collection_id — 2026-12-29 5:57 PM PT (Claude Code cloud; Trevor: "Keep going").
--
-- WHY: the stored Sales panels (analytics_answer_store, pg_cron 1091) were falling behind: 22 runs in 7 hours took
-- still_due from 156 to 127, because one buyer or seller board for a tiny collection took 27-83 s. The window read
-- filtered on sales.collection, which is indexed on the 2026+ partitions only, so every board that reaches 2025 read
-- all of sales_2025: 85,000 blocks for Ballerz, which has no 2025 sale.
-- WHAT: the window filters on collection_id, which every partition is indexed on. Nothing else changes.
-- EQUIVALENCE: since 2025-01-01 no sale has a NULL collection_id and each slug has exactly one id (read before applying).
-- Output md5 equal before and after on three calls: golazos buyers 2026, ufc + golazos sellers 2025, topshot buyers 30 d.
-- COST: ballerz sellers, all time: 5,489 ms / 87,490 blocks -> 18 ms / 3,228. A large collection is unchanged
-- (All Day sellers 2026: 57,334 blocks on the slug index, 58,269 on the id index, both index-only).
--
-- PIN: supabase/tests/analytics_sales_leaderboard.sql (re-pinned to this file).
-- anon-exec: unchanged (analytics_sales_leaderboard) — CREATE OR REPLACE of an existing fn; ACL preserved (read back: anon false, authenticated false, service_role true).
-- Revert: re-apply the body from 20261121030008_audit_20261120_sales_leaderboard_pinnacle_skips_flow_sales.sql
--   (prosrc md5 6c626d912cf6974926b00f1b1942aeda; this one is 2f640a7266ed63a63d662300e2c38d61).

CREATE OR REPLACE FUNCTION public.analytics_sales_leaderboard(p_role text, p_start_at timestamptz DEFAULT NULL, p_end_at timestamptz DEFAULT NULL, p_collections text[] DEFAULT NULL, p_limit integer DEFAULT 25, p_min_volume numeric DEFAULT 100, p_include_contracts boolean DEFAULT false)
RETURNS TABLE(rank integer, addr text, sale_count bigint, total_volume_usd numeric, avg_price_usd numeric, is_returning boolean, first_seen_at timestamptz, last_seen_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public','pg_temp'
AS $function$
DECLARE
  contract_addrs text[] := ARRAY[
    '0x3cdbb3d569211ff3',  -- NFTStorefrontV2 (Flowty fork)
    '0x4eb8a10cb9f87357',  -- NFTStorefrontV2 (Dapper)
    '0xb8ea91944fd51c43',  -- DapperOffersV2
    '0xc1e4f4f4c4257510',  -- Dapper merchant
    '0xead892083b3e2c6c',  -- DUC vault
    '0xedf9df96c92f4595',  -- Pinnacle contract
    '0x5c57f79c6694797f',  -- Flowty lending contract
    '0x0b2a3299cc857e29',  -- Top Shot contract
    '0xe4cf4bdc1751c65d',  -- AllDay contract
    '0x87ca73a41bb50ad5'   -- Golazos contract
  ];
  -- analytics_sales floors its sales leg at 2025-01-01 and carries no floor on pinnacle_sales. Preserved verbatim.
  sales_floor constant timestamptz := '2025-01-01 00:00:00+00';
  v_long text[];
  v_ids uuid[];
  v_pinnacle boolean;
  v_flow boolean;
  v_start timestamptz;
BEGIN
  IF p_role NOT IN ('buyer', 'seller') THEN
    RAISE EXCEPTION 'p_role must be ''buyer'' or ''seller''';
  END IF;

  -- Map the collection filter to long-form slugs (then to ids, below) instead of filtering
  -- on the CASE-mapped analytics_sales.collection, which can never be an Index Cond. Short-form names map back to
  -- long-form; 'pinnacle' selects the pinnacle_sales leg; anything else passes through unmapped like the view's ELSE.
  IF p_collections IS NULL THEN
    v_long := NULL; v_pinnacle := true;
  ELSE
    v_long := ARRAY(SELECT CASE x WHEN 'topshot' THEN 'nba_top_shot' WHEN 'allday' THEN 'nfl_all_day'
                                  WHEN 'golazos' THEN 'laliga_golazos' WHEN 'ufc' THEN 'ufc_strike' ELSE x END
                    FROM unnest(p_collections) AS x);
    v_pinnacle := ('pinnacle' = ANY(p_collections));
    -- 2026-11-20: 'pinnacle' lives only in pinnacle_sales (0 rows in sales). Left in v_long it made a
    -- Pinnacle-only board walk each top address's ENTIRE sales history in the is_returning probes to prove a
    -- negative (~28k rows for the top 10 sellers; one call hit the statement timeout during a 10-board burst).
    v_long := ARRAY(SELECT x FROM unnest(v_long) AS x WHERE x <> 'pinnacle');
  END IF;
  v_flow := (v_long IS NULL OR cardinality(v_long) > 0);
  -- 2026-12-29: the window read filters on collection_id, the key every sales partition is indexed on. The slug is
  -- indexed only from 2026 on, so a small collection's board read all of sales_2025 (85,000 blocks for no rows).
  IF v_long IS NOT NULL THEN
    v_ids := ARRAY(SELECT c.id FROM public.collections c WHERE c.slug = ANY(v_long));
  END IF;
  v_start := GREATEST(COALESCE(p_start_at, sales_floor), sales_floor);

  RETURN QUERY
  WITH window_sales AS (
    SELECT (CASE WHEN p_role = 'buyer' THEN s.buyer_address ELSE s.seller_address END)::text AS w_addr,
           s.price_usd, s.sold_at
    FROM sales s
    WHERE v_flow
      AND s.sold_at >= v_start
      AND (p_end_at IS NULL OR s.sold_at < p_end_at)
      AND (v_ids IS NULL OR s.collection_id = ANY(v_ids))
      AND (CASE WHEN p_role='buyer' THEN s.buyer_address ELSE s.seller_address END) IS NOT NULL
      AND (p_include_contracts OR NOT ((CASE WHEN p_role='buyer' THEN s.buyer_address ELSE s.seller_address END)::text = ANY(contract_addrs)))
      AND (p_include_contracts OR p_role <> 'buyer' OR NOT EXISTS (SELECT 1 FROM public.buyback_wallets b JOIN public.collections c ON c.id = b.collection_id WHERE c.slug = s.collection AND b.wallet_address = s.buyer_address))  -- #169: an issuer buy-back is not a buyer; a seller's sell-back proceeds still count. Matched on the long-form slug, which idx_sales_*_summary_cover carries, so the 2026+ window read stays index-only
    UNION ALL
    SELECT (CASE WHEN p_role = 'buyer' THEN ps.buyer_address ELSE ps.seller_address END)::text,
           ps.sale_price_usd, ps.sold_at
    FROM pinnacle_sales ps
    WHERE v_pinnacle
      AND (p_start_at IS NULL OR ps.sold_at >= p_start_at)
      AND (p_end_at IS NULL OR ps.sold_at < p_end_at)
      AND (CASE WHEN p_role='buyer' THEN ps.buyer_address ELSE ps.seller_address END) IS NOT NULL
      AND (p_include_contracts OR NOT ((CASE WHEN p_role='buyer' THEN ps.buyer_address ELSE ps.seller_address END)::text = ANY(contract_addrs)))
  ),
  agg AS (
    SELECT w_addr,
           COUNT(*)::bigint                                AS w_sale_count,
           COALESCE(ROUND(SUM(price_usd)::numeric, 2), 0)  AS w_volume_usd,
           COALESCE(ROUND(AVG(price_usd)::numeric, 2), 0)  AS w_avg_price,
           MIN(sold_at)                                    AS w_first_seen,
           MAX(sold_at)                                    AS w_last_seen
    FROM window_sales
    GROUP BY w_addr
    HAVING COALESCE(SUM(price_usd), 0) >= p_min_volume
  ),
  top AS (
    SELECT a.* FROM agg a ORDER BY a.w_volume_usd DESC, a.w_sale_count DESC LIMIT p_limit
  )
  SELECT
    ROW_NUMBER() OVER (ORDER BY t.w_volume_usd DESC, t.w_sale_count DESC)::int AS rank,
    t.w_addr, t.w_sale_count, t.w_volume_usd, t.w_avg_price,
    -- is_returning: <= p_limit index probes on the address indexes, instead of a DISTINCT over every prior sale.
    (p_start_at IS NOT NULL AND (
       (v_flow AND p_role = 'buyer'  AND EXISTS (SELECT 1 FROM sales s2 WHERE s2.buyer_address  = t.w_addr AND s2.sold_at >= sales_floor AND s2.sold_at < p_start_at AND (v_long IS NULL OR s2.collection = ANY(v_long))))
       OR (v_flow AND p_role = 'seller' AND EXISTS (SELECT 1 FROM sales s2 WHERE s2.seller_address = t.w_addr AND s2.sold_at >= sales_floor AND s2.sold_at < p_start_at AND (v_long IS NULL OR s2.collection = ANY(v_long))))
       OR (v_pinnacle AND p_role = 'buyer'  AND EXISTS (SELECT 1 FROM pinnacle_sales p2 WHERE p2.buyer_address  = t.w_addr AND p2.sold_at < p_start_at))
       OR (v_pinnacle AND p_role = 'seller' AND EXISTS (SELECT 1 FROM pinnacle_sales p2 WHERE p2.seller_address = t.w_addr AND p2.sold_at < p_start_at))
    )) AS is_returning,
    t.w_first_seen AS first_seen_at,
    t.w_last_seen  AS last_seen_at
  FROM top t
  ORDER BY t.w_volume_usd DESC, t.w_sale_count DESC;
END;
$function$;
