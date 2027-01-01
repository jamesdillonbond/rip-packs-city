-- 2026-12-31: a wallet's totals look each edition up once, and take its price from the current-price table.
--
-- holdings_summary is the read inside refresh_seeded_wallet_stats, which every wallet walk ends with. On 12-31 that call
-- hit its 30 s limit 10 times between 4:52 and 5:01 PM PT (4 the evening before), and the walkers swallow the error, so
-- the wallet silently keeps its old totals. It looked up the edition and its latest price once per MOMENT held (53,662
-- times for one wallet, which holds far fewer editions), and each price was a probe of the price history, which has
-- covered two yearly tables since 4:00 PM PT.
--
-- Now: the wallet's rows are grouped by edition first; the price is edition_fmv_current's (one small table, refreshed
-- hourly, the one get_wallet_summary and get_wallet_total_fmv read), and the history is read only where that row is
-- missing or unpriced. The meaning is unchanged: the latest price the edition ever had. A price can lag by up to an hour.
-- Also: collections with equal counts are returned in slug order (their order was arbitrary).
--
-- Measured on production: about 90,000 blocks for a 43,748-Moment wallet; the old body took 380,000 on one of about 60,000.
-- Old against new on 94 wallets, 298 wallet and collection pairs: every count, coverage and tier identical; values within
-- 0.06 %, from prices newer than the hourly table.
--
-- anon-exec: unchanged (holdings_summary) — CREATE OR REPLACE of an existing fn; ACL preserved.
-- Revert: re-apply holdings_summary from 20261224043143.

SET LOCAL lock_timeout = '3s';

DO $assert$ BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.holdings_summary(text)'::regprocedure)
     NOT IN ('c220c6e6362508e69d511a5fa12bf0ff', '0fc55094ddfd20d0528aaa9ee318c243') THEN
    RAISE EXCEPTION 'holdings_summary drifted -- re-read the live body before replacing';
  END IF;
END $assert$;

CREATE OR REPLACE FUNCTION public.holdings_summary(p_wallet text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_wallet text := lower(trim(p_wallet));
  v_username text;
  v_collections jsonb;
  v_total_moments int := 0;
  v_total_fmv_usd numeric := 0;
  v_collections_held int := 0;
  v_top_collection text;
  v_concentration_pct numeric;
  v_concentration_label text;
  v_diversity_score numeric;
  v_sum_squared_shares numeric := 0;
BEGIN
  SELECT COALESCE(sw.username, wu.username) INTO v_username
  FROM (SELECT 1) dummy
  LEFT JOIN seeded_wallets sw ON LOWER(sw.wallet_address) = v_wallet
  LEFT JOIN wallet_usernames wu ON wu.wallet_addr = v_wallet
  LIMIT 1;

  WITH
  -- 2026-12-31: one row per edition held, not one per moment. The edition and its price are the
  -- same for every copy, and were looked up again for each (53,662 times for one wallet).
  held AS MATERIALIZED (
    SELECT
      wmc.collection_id,
      wmc.edition_key,
      wmc.tier,
      COUNT(*) AS n,
      COUNT(wmc.fmv_usd) AS n_row_fmv,
      SUM(wmc.fmv_usd) AS sum_row_fmv
    FROM wallet_moments_cache wmc
    WHERE wmc.wallet_address = v_wallet
    GROUP BY wmc.collection_id, wmc.edition_key, wmc.tier
  ),
  resolved AS (
    SELECT
      c.slug,
      c.id AS collection_id,
      c.market_closed_at,
      COALESCE(e.tier::text, h.tier) AS resolved_tier,
      h.n,
      -- June 6 (Wave 2): Pinnacle reads wmc.fmv_usd -- the per-render FMV
      -- denormalized hourly from pinnacle_catalog (Wave 1a).
      CASE
        WHEN c.slug = 'disney_pinnacle' THEN h.n_row_fmv
        WHEN COALESCE(lf.fmv_usd, uf.fmv_usd) IS NOT NULL THEN h.n
        ELSE 0
      END AS n_fmv,
      CASE
        WHEN c.slug = 'disney_pinnacle' THEN h.sum_row_fmv
        ELSE COALESCE(lf.fmv_usd, uf.fmv_usd) * h.n
      END AS resolved_fmv_usd,
      h.edition_key
    FROM held h
    JOIN collections c ON c.id = h.collection_id
    LEFT JOIN editions e ON e.external_id = h.edition_key
      AND e.collection_id = h.collection_id
      AND c.slug != 'disney_pinnacle'
    -- 2026-12-31: the edition's current price (one row per edition, refreshed hourly, the table the
    -- wallet page's own totals read). The price history is read only where that row is missing or
    -- holds no price, for the latest price it ever had.
    LEFT JOIN edition_fmv_current lf ON lf.edition_id = e.id
    -- Correlated latest-non-null FMV for ONLY the editions this wallet holds.
    -- Replaces a DISTINCT ON over all 914,600 snapshot rows.
    -- No computed_at age filter, deliberately (May 7 fix).
    -- 2026-12-23: reads the parent table, not one year's partition by name. Named by
    -- year, every wallet would have been priced from that year's last snapshot for good
    -- once the next year's partition took the new rows.
    -- The two computed_at bounds are NOT an age filter and change no row: no snapshot
    -- is older than the floor (the partition before it holds 0 rows) and none is dated
    -- in the future. They let the planner skip the partitions that cannot hold a row,
    -- which otherwise cost 2 buffers per held edition each.
    LEFT JOIN LATERAL (
      SELECT fs.fmv_usd
      FROM fmv_snapshots fs
      WHERE lf.fmv_usd IS NULL
        AND fs.edition_id = e.id
        AND fs.fmv_usd IS NOT NULL
        AND fs.computed_at >= '2026-01-01 00:00:00+00'::timestamptz
        AND fs.computed_at <= now()
      ORDER BY fs.computed_at DESC
      LIMIT 1
    ) uf ON true
  ),
  per_coll_basics AS (
    SELECT
      slug,
      collection_id,
      MIN(market_closed_at) AS market_closed_at,
      SUM(n) AS moment_count,
      COALESCE(SUM(n) FILTER (WHERE edition_key IS NOT NULL), 0) AS with_edition_key,
      SUM(n_fmv) AS with_fmv,
      COALESCE(SUM(n) FILTER (WHERE resolved_tier IS NOT NULL), 0) AS with_tier,
      COALESCE(SUM(resolved_fmv_usd), 0) AS sum_fmv_usd
    FROM resolved GROUP BY slug, collection_id
  ),
  per_coll_tiers AS (
    SELECT
      slug,
      collection_id,
      jsonb_object_agg(resolved_tier, cnt) AS tier_breakdown
    FROM (
      SELECT slug, collection_id, resolved_tier, SUM(n) AS cnt
      FROM resolved
      WHERE resolved_tier IS NOT NULL
      GROUP BY slug, collection_id, resolved_tier
    ) sub
    GROUP BY slug, collection_id
  ),
  joined AS (
    SELECT pcb.*, pct.tier_breakdown
    FROM per_coll_basics pcb
    LEFT JOIN per_coll_tiers pct USING (slug, collection_id)
  )
  SELECT
    jsonb_agg(jsonb_build_object(
      'slug', slug,
      'moment_count', moment_count,
      'metadata_coverage_pct', ROUND(100.0 * with_edition_key / NULLIF(moment_count, 0), 1),
      'fmv_coverage_pct', ROUND(100.0 * with_fmv / NULLIF(moment_count, 0), 1),
      'tier_coverage_pct', ROUND(100.0 * with_tier / NULLIF(moment_count, 0), 1),
      'sum_fmv_usd', ROUND(sum_fmv_usd, 2),
      'market_closed_at', market_closed_at,
      'tier_breakdown', COALESCE(tier_breakdown, '{}'::jsonb),
      'render_status', CASE
        WHEN moment_count = 0 THEN 'empty'
        WHEN with_edition_key::numeric / NULLIF(moment_count, 0) >= 0.95 THEN 'full'
        WHEN with_edition_key::numeric / NULLIF(moment_count, 0) >= 0.5 THEN 'partial'
        ELSE 'metadata_pending'
      END
    ) ORDER BY moment_count DESC, slug),
    SUM(moment_count),
    -- Grand FMV excludes closed markets (dead-market value is not a portfolio
    -- total). Per-collection sum_fmv_usd is retained above for reference/UI, but
    -- the wallet-level cached total this feeds (seeded_wallets.cached_fmv_usd)
    -- must not include a closed collection.
    SUM(sum_fmv_usd) FILTER (WHERE market_closed_at IS NULL),
    COUNT(*)
  INTO v_collections, v_total_moments, v_total_fmv_usd, v_collections_held
  FROM joined
  WHERE moment_count > 0;

  IF v_total_moments > 0 THEN
    SELECT slug, ROUND(100.0 * moment_count / v_total_moments, 1)
    INTO v_top_collection, v_concentration_pct
    FROM (
      SELECT slug, moment_count
      FROM jsonb_to_recordset(v_collections) AS r(slug text, moment_count int)
      ORDER BY moment_count DESC, slug LIMIT 1
    ) top;

    SELECT SUM(POWER(moment_count::numeric / v_total_moments, 2))
    INTO v_sum_squared_shares
    FROM jsonb_to_recordset(v_collections) AS r(moment_count int);

    v_diversity_score := ROUND(1 - v_sum_squared_shares, 3);

    v_concentration_label := CASE
      WHEN v_concentration_pct >= 95 THEN 'mono-collection'
      WHEN v_concentration_pct >= 75 THEN 'primary + light dabbler'
      WHEN v_concentration_pct >= 50 THEN 'primary + secondary'
      ELSE 'genuinely diversified'
    END;
  END IF;

  RETURN jsonb_build_object(
    'wallet', v_wallet,
    'username', v_username,
    'total_moments', COALESCE(v_total_moments, 0),
    'total_fmv_usd', ROUND(COALESCE(v_total_fmv_usd, 0), 2),
    'collections_held', COALESCE(v_collections_held, 0),
    'top_collection', v_top_collection,
    'top_collection_pct', v_concentration_pct,
    'concentration_label', v_concentration_label,
    'diversity_score', v_diversity_score,
    'collections', COALESCE(v_collections, '[]'::jsonb)
  );
END;
$function$;
