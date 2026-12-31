-- The all-collections sales summary and leaderboard read one month of the sales index, not all of it.
--
-- anon-exec: unchanged (analytics_sales_summary) — CREATE OR REPLACE of an existing function; ACL kept, anon has no EXECUTE.
-- anon-exec: unchanged (analytics_sales_leaderboard) — CREATE OR REPLACE of an existing function; ACL kept, service role only.
--
-- WHY. In the 24 h to 10:40 AM PT 12-31 analytics_sales_summary averaged 16 s and hit the 30 s limit on 4 of 30 calls. With no
-- collection asked for, the read filtered on sold_at alone. idx_sales_2026_summary_cover leads with collection_id, so
-- Postgres walked the whole 204 MB index for 30 days of sales: 28,564 blocks for 113,823 rows.
-- WHAT. "Every collection" is passed as the list of every collection id: 4,670 blocks for the same 113,823 rows.
-- SAFE BY CONSTRUCTION. collection_id is nullable (0 of all sales are NULL on 12-31). If a sale since the floor has none,
-- both functions read exactly as before, so no sale is left out.
-- Revert: delete the ELSIF branch in each body; in the summary test p_collections, not v_ids, before each EXECUTE.
DO $guard$
BEGIN
  IF (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace
        AND (proname, md5(prosrc)) IN (('analytics_sales_summary', '0ff7cdd2a6cd228a7868b6b7eda73828'), ('analytics_sales_leaderboard', '2f640a7266ed63a63d662300e2c38d61'))) <> 2 THEN
    RAISE EXCEPTION 'a live body is not the one this migration was written against';
  END IF;
END
$guard$;
CREATE OR REPLACE FUNCTION public.analytics_sales_summary(p_start_at timestamptz DEFAULT NULL, p_end_at timestamptz DEFAULT NULL, p_collections text[] DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public','pg_temp'
AS $function$
DECLARE
  current_period jsonb;
  prior_period jsonb;
  prior_raw jsonb;
  d1 jsonb;
  d2 jsonb;
  prior_start timestamptz;
  prior_end timestamptz;
  collection_breakdown jsonb;
  marketplace_breakdown jsonb;
  v_lo timestamptz;
  v_hi timestamptz;
  v_plo timestamptz;
  v_ids uuid[];
  v_pin boolean;
  v_sql text;
  v_sales_pred text := '';
  v_pin_pred text := '';
  c_floor constant timestamptz := '2025-01-01 00:00:00+00';
BEGIN
  IF p_start_at IS NOT NULL AND p_end_at IS NOT NULL THEN
    prior_end := p_start_at;
    prior_start := p_start_at - (p_end_at - p_start_at);
  END IF;

  v_pin := (p_collections IS NULL OR 'pinnacle' = ANY(p_collections));

  IF p_collections IS NOT NULL THEN
    SELECT COALESCE(array_agg(c.id), ARRAY[]::uuid[]) INTO v_ids
    FROM collections c
    WHERE c.slug IN (
      SELECT CASE q
               WHEN 'topshot'        THEN 'nba_top_shot'
               WHEN 'allday'         THEN 'nfl_all_day'
               WHEN 'golazos'        THEN 'laliga_golazos'
               WHEN 'ufc'            THEN 'ufc_strike'
               WHEN 'nba_top_shot'   THEN NULL
               WHEN 'nfl_all_day'    THEN NULL
               WHEN 'laliga_golazos' THEN NULL
               WHEN 'ufc_strike'     THEN NULL
               ELSE q
             END
      FROM unnest(p_collections) AS q
    );
    v_sales_pred := ' AND s.collection_id = ANY($4) ';
    IF NOT v_pin THEN
      v_pin_pred := ' AND false ';
    END IF;
  ELSIF NOT EXISTS (SELECT 1 FROM sales x WHERE x.collection_id IS NULL AND x.sold_at >= c_floor) THEN
    -- 2026-12-31: every collection is NAMED. The covering index leads with collection_id, so a read that names none
    -- walks the whole index for one month. A sale with no collection would be missed, so with one the read names none.
    v_ids := ARRAY(SELECT c.id FROM collections c);
    v_sales_pred := ' AND s.collection_id = ANY($4) ';
  END IF;

  v_sql := format($q$
    WITH w AS MATERIALIZED (
      SELECT s.price_usd,
             s.buyer_address::text  AS buyer_address,
             s.seller_address::text AS seller_address,
             CASE s.collection
               WHEN 'nba_top_shot'   THEN 'topshot'
               WHEN 'nfl_all_day'    THEN 'allday'
               WHEN 'laliga_golazos' THEN 'golazos'
               WHEN 'ufc_strike'     THEN 'ufc'
               ELSE s.collection
             END AS collection,
             s.marketplace::text AS marketplace
      FROM sales s
      WHERE s.sold_at >= $1 AND s.sold_at < $2 %1$s
      UNION ALL
      SELECT ps.sale_price_usd, ps.buyer_address, ps.seller_address,
             'pinnacle'::text, 'pinnacle'::text
      FROM pinnacle_sales ps
      WHERE ps.sold_at >= $3 AND ps.sold_at < $2 %2$s
    ),
    cur AS (
      SELECT jsonb_build_object(
        'total_sales', COUNT(*),
        'total_volume_usd', COALESCE(ROUND(SUM(price_usd)::numeric, 2), 0),
        'unique_buyers', COUNT(DISTINCT buyer_address) FILTER (WHERE buyer_address IS NOT NULL),
        'unique_sellers', COUNT(DISTINCT seller_address) FILTER (WHERE seller_address IS NOT NULL),
        'avg_price_usd', COALESCE(ROUND(AVG(price_usd)::numeric, 2), 0),
        'median_price_usd', COALESCE(ROUND(PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY price_usd)::numeric, 2), 0),
        'p90_price_usd', COALESCE(ROUND(PERCENTILE_CONT(0.9) WITHIN GROUP (ORDER BY price_usd)::numeric, 2), 0),
        'max_price_usd', COALESCE(ROUND(MAX(price_usd)::numeric, 2), 0)
      ) AS j FROM w
    ),
    col AS (
      SELECT jsonb_object_agg(collection, jsonb_build_object('count', n, 'volume_usd', vol)) AS j
      FROM (SELECT collection, COUNT(*) AS n, COALESCE(ROUND(SUM(price_usd)::numeric, 2), 0) AS vol
            FROM w GROUP BY collection) c
    ),
    mkt AS (
      SELECT jsonb_object_agg(marketplace, jsonb_build_object('count', n, 'volume_usd', vol)) AS j
      FROM (SELECT COALESCE(marketplace, 'unknown') AS marketplace, COUNT(*) AS n,
                   COALESCE(ROUND(SUM(price_usd)::numeric, 2), 0) AS vol
            FROM w GROUP BY 1) m
    )
    SELECT cur.j, col.j, mkt.j FROM cur, col, mkt
  $q$, v_sales_pred, v_pin_pred);

  v_hi  := COALESCE(p_end_at, 'infinity'::timestamptz);
  v_plo := COALESCE(p_start_at, '-infinity'::timestamptz);
  v_lo  := GREATEST(v_plo, c_floor);

  IF v_ids IS NULL THEN
    EXECUTE v_sql INTO current_period, collection_breakdown, marketplace_breakdown
      USING v_lo, v_hi, v_plo;
  ELSE
    EXECUTE v_sql INTO current_period, collection_breakdown, marketplace_breakdown
      USING v_lo, v_hi, v_plo, v_ids;
  END IF;

  IF prior_start IS NOT NULL THEN
    IF v_ids IS NULL THEN
      EXECUTE v_sql INTO prior_raw, d1, d2
        USING GREATEST(prior_start, c_floor), prior_end, prior_start;
    ELSE
      EXECUTE v_sql INTO prior_raw, d1, d2
        USING GREATEST(prior_start, c_floor), prior_end, prior_start, v_ids;
    END IF;
    prior_period := jsonb_build_object(
      'total_sales',      prior_raw->'total_sales',
      'total_volume_usd', prior_raw->'total_volume_usd',
      'unique_buyers',    prior_raw->'unique_buyers',
      'unique_sellers',   prior_raw->'unique_sellers');
  END IF;

  RETURN current_period
    || jsonb_build_object('prior_period', COALESCE(prior_period, 'null'::jsonb))
    || jsonb_build_object('collection_breakdown', COALESCE(collection_breakdown, '{}'::jsonb))
    || jsonb_build_object('marketplace_breakdown', COALESCE(marketplace_breakdown, '{}'::jsonb));
END;
$function$;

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
  ELSIF NOT EXISTS (SELECT 1 FROM sales x WHERE x.collection_id IS NULL AND x.sold_at >= sales_floor) THEN
    -- 2026-12-31: a board over every collection NAMES them all: the 2026+ covering index leads with collection_id, so a
    -- read that names none walks the whole index. A sale with no collection would be missed; with one, name none.
    v_ids := ARRAY(SELECT c.id FROM public.collections c);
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
