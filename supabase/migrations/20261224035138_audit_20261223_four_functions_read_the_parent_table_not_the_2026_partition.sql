-- audit_20261223_four_functions_read_the_parent_table_not_the_2026_partition
--
-- WHY: `sales`, `fmv_snapshots` and `price_snapshots` are partitioned by year. From
-- 2027-01-01 00:00 UTC (Thu Dec 31, 4:00 PM PT) new rows land in the 2027 partitions.
-- Four functions named the 2026 partition in their code and would have gone quiet with
-- nothing failing:
--
--   populate_price_snapshots_hourly  read sales from, and wrote buckets into, the 2026
--                                    partitions: no sales found, no bucket written,
--                                    "nothing missing" reported. Price history stops.
--   get_platform_stats               24-hour volume and sales: 0 within a day.
--   get_collection_stats             7-day volume and the day's top sales: 0 within a week.
--   analytics_pipeline_health        "no sale / no FMV in 24 hours": the smoke test and
--                                    the health page go red on a healthy platform.
--
-- WHAT: each read names the parent table. Every one of them already carries a rolling
-- time bound (24 hours, 7 days, or the 48-hour window), so the planner removes the other
-- years' partitions before it reads. The price-history writer inserts into the parent and
-- its two "missing hour" probes gain the window bounds so they are pruned the same way.
-- The old `sales_2025` arms go: the parent covers every year.
--
-- PROVEN EQUAL on production before the apply (one statement, one snapshot, 12-23 7:42
-- and 7:44 PM PT): platform 24 h sum and count equal; per-collection 24 h and 7-day
-- figures 0 rows differing over 9 collections; the day's 3,479 sales the same set; newest
-- sale and newest FMV equal; the 48-hour window's 5,814 edition-hour buckets and 48
-- stored hours 0 differing. Cost on the parent: newest-sale and newest-FMV legs 14
-- buffers; the missing-hours probe 1,318; one hour's bucket read 134 (serial plan).
--
-- HOW IT WAS APPLIED: not by sending these four bodies, which total 30,000 characters,
-- but as an asserted in-place edit of each live function: the migration refused unless
-- the live body's md5 was the one this file was written against, swapped only the
-- fragments that differ, and refused again unless the result's md5 was the body below.
-- Volatility, SECURITY DEFINER, settings, owner and grants were compared before and after
-- and must be unchanged. The statement that ran is stored under this migration's name in
-- supabase_migrations.schema_migrations (md5 of the stored statement
-- 183ad9d7211b0bdd5fa359764e64a3a2, applied 2026-12-23 7:51 PM PT); the four statements
-- below are what the functions are now (md5 of each body, as stored in pg_proc.prosrc,
-- read back after the apply):
--
--   get_platform_stats               c2b51df6a392b0f97e758bafbf037eda  (was a707d0df57abcf3c1a15806392635d14)
--   get_collection_stats(p_slug)     b8943aace7a11983494ca805c2225b70  (was 21a7b1a112c2c1b4d249f0fcb7717fa3)
--   analytics_pipeline_health        196865ec61366e856b327ad710e07117  (was 97a5de9794b59a3d80efc8c310a85d9f)
--   populate_price_snapshots_hourly  9b55e508df4c68a791159d315ed0156b  (was d5471f5164d8d471875ed7c57f7e109e)
--
-- anon-exec: unchanged (get_platform_stats) - CREATE OR REPLACE of an existing function; ACL preserved, verified anon=false, authenticated=false.
-- anon-exec: unchanged (get_collection_stats) - CREATE OR REPLACE of an existing function; ACL preserved, verified anon=false, authenticated=false.
-- anon-exec: unchanged (analytics_pipeline_health) - CREATE OR REPLACE of an existing function; ACL preserved, verified anon=false, authenticated=false.
-- anon-exec: unchanged (populate_price_snapshots_hourly) - CREATE OR REPLACE of an existing function; ACL preserved, verified anon=false, authenticated=false.
--
-- Pinned: supabase/tests/populate_price_snapshots_hourly.sql (buckets land on both sides
-- of a partition boundary).
--
-- REVERT: re-apply each function from the migration that defined it before this one:
--   get_platform_stats               20261030172307_audit_20261030_listing_counts_read_the_onchain_book_not_flowty.sql
--   get_collection_stats             20261206195446_audit_20261206_pinnacle_price_drops_read_the_median_of_recent_sales.sql
--   analytics_pipeline_health        20261115172732_audit_20261115_analytics_pipeline_health_sales_leg_uses_index.sql
--   populate_price_snapshots_hourly  20260919001049_audit_20260918_price_snapshots_backfills_its_window_and_gets_a_pg_cron_driver.sql
-- (and re-point the pin's registration at that last file, or drop the pin).

CREATE OR REPLACE FUNCTION public.get_platform_stats()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_total_editions    INT;
  v_total_fmv_covered INT;
  v_total_fmv_pct     NUMERIC;
  v_volume_24h        NUMERIC;
  v_sales_24h         INT;
  v_per_collection    JSONB;
  PINNACLE_UUID CONSTANT UUID := '7dd9dd11-e8b6-45c4-ac99-71331f959714';
  TOPSHOT_UUID  CONSTANT UUID := '95f28a17-224a-4025-96ad-adf8a4c63bfd';
BEGIN
  -- 2026-09-26: Disney Pinnacle is counted from the render catalog (one row per
  -- PIN, its own FMV + confidence + floor ask), on the same "priced = not
  -- NO_DATA" rule as the other collections. The old read counted set-level
  -- legacy keys (594 for 2,732 pins) with a legacy ask column whose newest
  -- write was ~71 days old.
  SELECT
    (SELECT COUNT(*) FROM editions) + (SELECT COUNT(*) FROM pinnacle_catalog)
  INTO v_total_editions;

  -- Honest coverage: latest snapshot per edition must be priced (<> NO_DATA).
  SELECT
    (SELECT COUNT(*) FROM (
       SELECT DISTINCT ON (fs.edition_id) fs.edition_id, fs.confidence
       FROM fmv_snapshots fs
       ORDER BY fs.edition_id, fs.computed_at DESC
     ) latest WHERE latest.confidence <> 'NO_DATA') +
    (SELECT COUNT(*) FROM pinnacle_catalog WHERE fmv_usd IS NOT NULL AND fmv_confidence IS DISTINCT FROM 'NO_DATA')
  INTO v_total_fmv_covered;

  v_total_fmv_pct := ROUND(100.0 * v_total_fmv_covered / NULLIF(v_total_editions,0),1);

  SELECT
    COALESCE(SUM(price_usd), 0),
    COALESCE(COUNT(*), 0)::int
  INTO v_volume_24h, v_sales_24h
  FROM (
    SELECT price_usd FROM sales WHERE sold_at > NOW()-INTERVAL '24h'
    UNION ALL
    SELECT sale_price_usd AS price_usd FROM pinnacle_sales WHERE sold_at > NOW()-INTERVAL '24h'
  ) all_sales;

  SELECT jsonb_agg(col_stats ORDER BY col_stats->>'display_order') INTO v_per_collection
  FROM (
    SELECT jsonb_build_object(
      'slug', c.slug,
      'frontend_slug',
        CASE c.slug
          WHEN 'ufc_strike' THEN 'ufc'
          ELSE replace(c.slug, '_', '-')
        END,
      'name', c.name,
      'edition_count',
        CASE WHEN c.id = PINNACLE_UUID
          THEN (SELECT COUNT(*)::int FROM pinnacle_catalog)
          ELSE (SELECT COUNT(*)::int FROM editions WHERE collection_id = c.id)
        END,
      'fmv_covered',
        CASE WHEN c.id = PINNACLE_UUID
          THEN (SELECT COUNT(*)::int FROM pinnacle_catalog WHERE fmv_usd IS NOT NULL AND fmv_confidence IS DISTINCT FROM 'NO_DATA')
          ELSE (SELECT COUNT(*)::int FROM (
            SELECT DISTINCT ON (fs.edition_id) fs.edition_id, fs.confidence
            FROM fmv_snapshots fs WHERE fs.collection_id = c.id
            ORDER BY fs.edition_id, fs.computed_at DESC
          ) latest WHERE latest.confidence <> 'NO_DATA')
        END,
      'fmv_pct',
        CASE WHEN c.id = PINNACLE_UUID
          THEN ROUND(100.0 *
            (SELECT COUNT(*) FROM pinnacle_catalog WHERE fmv_usd IS NOT NULL AND fmv_confidence IS DISTINCT FROM 'NO_DATA') /
            NULLIF((SELECT COUNT(*) FROM pinnacle_catalog),0), 1)
          ELSE ROUND(100.0 *
            (SELECT COUNT(*) FROM (
              SELECT DISTINCT ON (fs.edition_id) fs.edition_id, fs.confidence
              FROM fmv_snapshots fs WHERE fs.collection_id = c.id
              ORDER BY fs.edition_id, fs.computed_at DESC
            ) latest WHERE latest.confidence <> 'NO_DATA') /
            NULLIF((SELECT COUNT(*) FROM editions WHERE collection_id = c.id),0), 1)
        END,
      'volume_24h',
        CASE WHEN c.id = PINNACLE_UUID
          THEN (SELECT COALESCE(SUM(sale_price_usd),0) FROM pinnacle_sales WHERE sold_at > NOW()-INTERVAL '24h')
          ELSE (SELECT COALESCE(SUM(price_usd),0) FROM (
            SELECT price_usd FROM sales WHERE collection_id = c.id AND sold_at > NOW()-INTERVAL '24h'
          ) s)
        END,
      'sales_24h',
        CASE WHEN c.id = PINNACLE_UUID
          THEN (SELECT COUNT(*)::int FROM pinnacle_sales WHERE sold_at > NOW()-INTERVAL '24h')
          ELSE (SELECT COUNT(*)::int FROM (
            SELECT id FROM sales WHERE collection_id = c.id AND sold_at > NOW()-INTERVAL '24h'
          ) s)
        END,
      'listing_count',
        CASE
          WHEN c.id = TOPSHOT_UUID
          THEN (SELECT COUNT(*)::int FROM badge_editions
                WHERE collection_id = TOPSHOT_UUID AND low_ask IS NOT NULL AND low_ask > 0)
          WHEN c.id = PINNACLE_UUID
          THEN (SELECT COUNT(*)::int FROM pinnacle_catalog WHERE floor_ask IS NOT NULL)
          ELSE (SELECT COUNT(DISTINCT cl.edition_id)::int FROM cached_listings_v2 cl
                 WHERE cl.collection_id = c.id AND cl.completed_at IS NULL AND cl.edition_id IS NOT NULL
                   AND cl.price_usd > 0 AND (cl.expiry_at IS NULL OR cl.expiry_at > now()))
        END,
      'fmv_age_minutes',
        CASE WHEN c.id = PINNACLE_UUID
          THEN ROUND(EXTRACT(EPOCH FROM (NOW() -
            (SELECT MAX(fmv_computed_at) FROM pinnacle_catalog)))/60.0, 1)
          ELSE ROUND(EXTRACT(EPOCH FROM (NOW() -
            (SELECT MAX(computed_at) FROM fmv_snapshots WHERE collection_id = c.id)))/60.0, 1)
        END,
      'display_order',
        CASE c.slug
          WHEN 'nba_top_shot'    THEN '1'
          WHEN 'nfl_all_day'     THEN '2'
          WHEN 'disney_pinnacle' THEN '3'
          WHEN 'laliga_golazos'  THEN '4'
          WHEN 'ufc_strike'      THEN '5'
          ELSE '9'
        END
    ) AS col_stats
    FROM collections c
    WHERE c.is_active = true
      AND c.slug <> 'panini_blockchain'  -- #64: Panini sales/listings are not in sales/cached_listings
  ) agg;

  RETURN jsonb_build_object(
    'total_editions',    v_total_editions,
    'total_fmv_covered', v_total_fmv_covered,
    'total_fmv_pct',     v_total_fmv_pct,
    'volume_24h',        v_volume_24h,
    'sales_24h',         v_sales_24h,
    'collection_count',  (SELECT COUNT(*) FROM collections WHERE is_active = true),
    'per_collection',    COALESCE(v_per_collection, '[]'::jsonb),
    'computed_at',       NOW()
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_collection_stats(p_slug text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_collection_id UUID;
  v_is_pinnacle BOOLEAN;
  v_is_topshot  BOOLEAN;
  v_is_allday   BOOLEAN;
  v_is_golazos  BOOLEAN;
  -- false where no arm below measures deals for the collection: sniper_deals is then JSON null
  -- ("not measured"), never an empty list ("we looked, none").
  v_deals_measured BOOLEAN := true;
  v_edition_count INT;
  v_fmv_covered INT;
  v_fmv_pct NUMERIC;
  v_fmv_hm_covered INT;
  v_fmv_hm_pct NUMERIC;
  v_fmv_age_minutes NUMERIC;
  v_fmv_last_at TIMESTAMPTZ;
  v_volume_24h NUMERIC;
  v_sales_24h INT;
  v_volume_7d NUMERIC;
  v_listing_count INT;
  v_listing_cache_at TIMESTAMPTZ;
  v_top_sales JSONB;
  v_sniper_deals JSONB;
  v_tier_breakdown JSONB;
  v_slug_norm TEXT;
BEGIN
  v_slug_norm := replace(p_slug, '-', '_');
  v_slug_norm := CASE v_slug_norm
    WHEN 'ufc'         THEN 'ufc_strike'
    WHEN 'nba'         THEN 'nba_top_shot'
    WHEN 'nfl'         THEN 'nfl_all_day'
    WHEN 'pinnacle'    THEN 'disney_pinnacle'
    WHEN 'golazos'     THEN 'laliga_golazos'
    ELSE v_slug_norm
  END;

  SELECT id INTO v_collection_id FROM collections WHERE slug = v_slug_norm LIMIT 1;
  IF v_collection_id IS NULL THEN
    RETURN jsonb_build_object('error', 'collection_not_found', 'slug', p_slug, 'normalized', v_slug_norm);
  END IF;

  v_is_pinnacle := (v_collection_id = '7dd9dd11-e8b6-45c4-ac99-71331f959714'::uuid);
  v_is_topshot  := (v_collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid);
  v_is_allday   := (v_collection_id = 'dee28451-5d62-409e-a1ad-a83f763ac070'::uuid);
  v_is_golazos  := (v_collection_id = '06248cc4-b85f-47cd-af67-1855d14acd75'::uuid);

  -- Edition count. D13b: Pinnacle uses the RENDER-grain catalog (2,457), the true
  -- per-pin grain, not the legacy 527-edition table (edition_key 91.6% wrong).
  IF v_is_pinnacle THEN
    SELECT COUNT(*) INTO v_edition_count FROM pinnacle_catalog;
  ELSE
    SELECT COUNT(*) INTO v_edition_count FROM editions WHERE collection_id = v_collection_id;
  END IF;

  -- FMV coverage. D13b: render-grain, self-contained on pinnacle_catalog.
  IF v_is_pinnacle THEN
    SELECT
      COUNT(*) FILTER (WHERE fmv_usd IS NOT NULL),
      ROUND(100.0 * COUNT(*) FILTER (WHERE fmv_usd IS NOT NULL)
            / NULLIF(v_edition_count, 0), 1),
      NULL::numeric,
      MAX(fmv_computed_at),
      COUNT(*) FILTER (WHERE fmv_confidence IN ('HIGH','MEDIUM')),
      ROUND(100.0 * COUNT(*) FILTER (WHERE fmv_confidence IN ('HIGH','MEDIUM'))
            / NULLIF(v_edition_count, 0), 1)
    INTO v_fmv_covered, v_fmv_pct, v_fmv_age_minutes, v_fmv_last_at,
         v_fmv_hm_covered, v_fmv_hm_pct
    FROM pinnacle_catalog;
    IF v_fmv_last_at IS NOT NULL THEN
      v_fmv_age_minutes := ROUND(EXTRACT(EPOCH FROM (NOW() - v_fmv_last_at)) / 60.0, 1);
    END IF;
  ELSE
    SELECT
      COUNT(*) FILTER (WHERE latest.confidence <> 'NO_DATA'),
      ROUND(100.0 * COUNT(*) FILTER (WHERE latest.confidence <> 'NO_DATA')
            / NULLIF(v_edition_count, 0), 1),
      COUNT(*) FILTER (WHERE latest.confidence IN ('HIGH','MEDIUM')),
      ROUND(100.0 * COUNT(*) FILTER (WHERE latest.confidence IN ('HIGH','MEDIUM'))
            / NULLIF(v_edition_count, 0), 1)
    INTO v_fmv_covered, v_fmv_pct, v_fmv_hm_covered, v_fmv_hm_pct
    FROM editions e
    -- 2026-09-06: latest-per-edition is maintained in edition_fmv_current;
    -- the lateral over fmv_snapshots cost 292K buffers / 46 s per call.
    JOIN edition_fmv_current latest
      ON latest.edition_id = e.id AND latest.collection_id = e.collection_id
    WHERE e.collection_id = v_collection_id;

    SELECT
      ROUND(EXTRACT(EPOCH FROM (NOW() - MAX(fs.computed_at))) / 60.0, 1),
      MAX(fs.computed_at)
    INTO v_fmv_age_minutes, v_fmv_last_at
    FROM fmv_snapshots fs WHERE fs.collection_id = v_collection_id;
  END IF;

  -- Sales volume (unchanged — pinnacle_sales are legacy-grain sale events).
  IF v_is_pinnacle THEN
    SELECT
      COALESCE(SUM(CASE WHEN sold_at > NOW() - INTERVAL '24h' THEN sale_price_usd END), 0),
      COALESCE(COUNT(CASE WHEN sold_at > NOW() - INTERVAL '24h' THEN 1 END), 0)::int,
      COALESCE(SUM(CASE WHEN sold_at > NOW() - INTERVAL '7 days' THEN sale_price_usd END), 0)
    INTO v_volume_24h, v_sales_24h, v_volume_7d
    FROM pinnacle_sales;
  ELSE
    SELECT
      COALESCE(SUM(CASE WHEN sold_at > NOW() - INTERVAL '24h' THEN price_usd END), 0),
      COALESCE(COUNT(CASE WHEN sold_at > NOW() - INTERVAL '24h' THEN 1 END), 0)::int,
      COALESCE(SUM(CASE WHEN sold_at > NOW() - INTERVAL '7 days' THEN price_usd END), 0)
    INTO v_volume_24h, v_sales_24h, v_volume_7d
    FROM (
      -- 2026-10-04: bounded. Only the last 7 days reach any output, and unbounded
      -- this read every 2026 sale (237 k buffers for Top Shot).
      -- 2026-12-23: reads the parent, not a year's partition by name. The 7-day bound
      -- removes every other year's partition when the query starts, so it costs the
      -- same, and it keeps working when a new year's partition takes the rows.
      SELECT price_usd, sold_at FROM sales WHERE collection_id = v_collection_id
        AND sold_at > NOW() - INTERVAL '7 days'
    ) s;
  END IF;

  -- Listing count and cache timestamp. D13b: Pinnacle uses the catalog's FRESH
  -- render-grain floor_ask (was the 23-day-old legacy pinnacle_editions.ask feed).
  IF v_is_pinnacle THEN
    SELECT COUNT(*) FILTER (WHERE floor_ask IS NOT NULL), MAX(floor_ask_updated_at)
    INTO v_listing_count, v_listing_cache_at
    FROM pinnacle_catalog;
  ELSIF v_is_topshot THEN
    SELECT
      COUNT(*) FILTER (WHERE be.low_ask > 0 AND be.low_ask IS NOT NULL),
      (SELECT MAX(ingested_at) FROM ts_listings)
    INTO v_listing_count, v_listing_cache_at
    FROM badge_editions be
    WHERE be.collection_id = v_collection_id;
  ELSIF v_is_allday THEN
    SELECT COUNT(*), MAX(floor_ask_listed_at)
    INTO v_listing_count, v_listing_cache_at
    FROM allday_edition_floor_ask;
  ELSE
    SELECT COUNT(DISTINCT cl.edition_id), MAX(cl.listed_at) INTO v_listing_count, v_listing_cache_at
    FROM cached_listings_v2 cl
    WHERE cl.collection_id = v_collection_id AND cl.completed_at IS NULL AND cl.edition_id IS NOT NULL
      AND cl.price_usd > 0 AND (cl.expiry_at IS NULL OR cl.expiry_at > now());
  END IF;

  -- Top 5 recent sales. 2026-09-28: Pinnacle names the PIN via ps.render_id →
  -- pinnacle_catalog (one row per render, no fan-out). pinnacle_editions is
  -- set-level and named an arbitrary character from the set.
  IF v_is_pinnacle THEN
    SELECT jsonb_agg(t ORDER BY t.price DESC)::jsonb INTO v_top_sales
    FROM (
      SELECT ps.sale_price_usd AS price, ps.serial_number, ps.sold_at,
             pc.character_name AS edition_name, pc.variant AS tier, pc.character_name,
             pc.set_name, pc.total_minted AS circulation_count
      FROM pinnacle_sales ps
      LEFT JOIN pinnacle_catalog pc ON pc.render_id = ps.render_id
      WHERE ps.sold_at > NOW() - INTERVAL '24h'
      ORDER BY ps.sale_price_usd DESC LIMIT 5
    ) t;
  ELSE
    SELECT jsonb_agg(t ORDER BY t.price DESC)::jsonb INTO v_top_sales
    FROM (
      SELECT s.price_usd AS price, s.serial_number, s.sold_at,
             e.player_name, e.set_name, e.tier::text AS tier, e.circulation_count
      FROM sales s
      LEFT JOIN editions e ON e.id = s.edition_id
      WHERE s.collection_id = v_collection_id AND s.sold_at > NOW() - INTERVAL '24h'
      ORDER BY s.price_usd DESC LIMIT 5
    ) t;
  END IF;

  -- Sniper deals. D4b: every branch now carries `confidence`, and TopShot +
  -- Pinnacle are gated to HIGH/MEDIUM FMV confidence (AllDay already was) so the
  -- Overview headline can't show thin-FMV fake "-91% off" bargains. D13b: Pinnacle
  -- reads the render-grain catalog with real fmv/discount (was ask-only, 23d stale).
  IF v_is_pinnacle THEN
    SELECT jsonb_agg(t ORDER BY t.discount DESC)::jsonb INTO v_sniper_deals
    FROM (
      SELECT pc.render_id AS flow_id, pc.character_name AS player_name,
             pc.set_name, pc.variant AS tier, NULL::int AS serial_number,
             pc.total_minted AS circulation_count, pc.floor_ask AS ask_price,
             m.median_usd AS fmv,
             ROUND((m.median_usd - pc.floor_ask) / NULLIF(m.median_usd, 0) * 100) AS discount,
             NULL::text AS buy_url, pc.thumbnail_url, ARRAY[]::text[] AS badge_slugs,
             pc.fmv_confidence::text AS confidence
      FROM pinnacle_catalog pc
      JOIN public.get_pinnacle_recent_sales_medians() m ON m.render_id = pc.render_id
      -- 2026-12-06: PRICE DROPS. Since the 12-02 ask cap a Pinnacle price is held to the pin's lowest
      -- live ask, so "ask under the price" was empty by construction. The comparison is the MEDIAN of
      -- the pin's sales in the last 30 days, for pins that are trading (3+ sales, the last within 14
      -- days). `fmv` in the row is that median, not the published price. The median, not the average
      -- (fmv_wap_usd): one $40 sale among five $1 sales made a $1 ask read "76% under".
      WHERE pc.floor_ask IS NOT NULL AND pc.floor_ask > 0
        AND pc.floor_ask < m.median_usd
        AND pc.fmv_confidence IN ('HIGH','MEDIUM')
        AND ROUND((m.median_usd - pc.floor_ask) / NULLIF(m.median_usd, 0) * 100) >= 15
      ORDER BY discount DESC LIMIT 5
    ) t;
  ELSIF v_is_topshot THEN
    SELECT jsonb_agg(t ORDER BY t.discount DESC)::jsonb INTO v_sniper_deals
    FROM (
      SELECT
        be.external_id                                                    AS flow_id,
        be.player_name,
        be.set_name,
        replace(COALESCE(be.tier, 'UNKNOWN'), 'MOMENT_TIER_', '')        AS tier,
        NULL::int                                                         AS serial_number,
        be.circulation_count,
        be.low_ask                                                        AS ask_price,
        latest_fmv.fmv_usd                                               AS fmv,
        ROUND((latest_fmv.fmv_usd - be.low_ask)
              / NULLIF(latest_fmv.fmv_usd, 0) * 100)                     AS discount,
        NULL::text                                                        AS buy_url,
        NULL::text                                                        AS thumbnail_url,
        ARRAY[]::text[]                                                   AS badge_slugs,
        latest_fmv.confidence::text                                       AS confidence
      FROM badge_editions be
      JOIN editions e ON e.external_id = be.external_id
        AND e.collection_id = v_collection_id
      JOIN edition_fmv_current latest_fmv
        ON latest_fmv.edition_id = e.id AND latest_fmv.fmv_usd > 0 AND latest_fmv.computed_at <= now()
      WHERE be.collection_id = v_collection_id
        AND be.flow_retired = false
        AND be.parallel_id = 0
        AND be.low_ask IS NOT NULL AND be.low_ask > 0
        AND be.low_ask < latest_fmv.fmv_usd
        AND latest_fmv.confidence IN ('HIGH','MEDIUM')
        AND (latest_fmv.fmv_usd - be.low_ask)
            / NULLIF(latest_fmv.fmv_usd, 0) * 100 >= 15
      ORDER BY discount DESC
      LIMIT 5
    ) t;
  ELSIF v_is_allday THEN
    SELECT jsonb_agg(t ORDER BY t.discount DESC)::jsonb INTO v_sniper_deals
    FROM (
      SELECT
        e.external_id                                                    AS flow_id,
        e.player_name,
        e.set_name,
        e.tier::text                                                     AS tier,
        NULL::int                                                        AS serial_number,
        e.circulation_count,
        afa.floor_ask                                                    AS ask_price,
        f.fmv_usd                                                        AS fmv,
        ROUND((f.fmv_usd - afa.floor_ask) / NULLIF(f.fmv_usd, 0) * 100)  AS discount,
        'https://nflallday.com/listing/' || afa.floor_listing_resource_id::text AS buy_url,
        e.thumbnail_url,
        ARRAY[]::text[]                                                  AS badge_slugs,
        f.confidence::text                                               AS confidence
      FROM allday_edition_floor_ask afa
      JOIN editions e ON e.id = afa.edition_id AND e.collection_id = v_collection_id
      JOIN edition_fmv_current f
        ON f.edition_id = e.id AND f.fmv_usd > 0 AND f.computed_at <= now()
      WHERE f.confidence::text IN ('HIGH','MEDIUM')
        AND afa.floor_ask >= 1
        AND afa.floor_ask < f.fmv_usd
        AND ROUND((f.fmv_usd - afa.floor_ask) / NULLIF(f.fmv_usd, 0) * 100) >= 15
      ORDER BY discount DESC
      LIMIT 5
    ) t;
  ELSIF v_is_golazos THEN
    -- 2026-12-04: Golazos reads the on-chain floor (golazos_edition_floor_ask, over cached_listings_v2)
    -- under the same rule as All Day: the edition's cheapest live ask, 15%+ under a HIGH / MEDIUM price.
    -- It read v1 cached_listings, which has held no Golazos row since Flowty's feed was retired, so this
    -- list was empty whatever the market did.
    SELECT jsonb_agg(t ORDER BY t.discount DESC)::jsonb INTO v_sniper_deals
    FROM (
      SELECT
        e.external_id                                                    AS flow_id,
        e.player_name,
        e.set_name,
        e.tier::text                                                     AS tier,
        NULL::int                                                        AS serial_number,
        e.circulation_count,
        gfa.floor_ask                                                    AS ask_price,
        f.fmv_usd                                                        AS fmv,
        ROUND((f.fmv_usd - gfa.floor_ask) / NULLIF(f.fmv_usd, 0) * 100)  AS discount,
        'https://laligagolazos.com/moments/' || gfa.floor_flow_id::text  AS buy_url,
        e.thumbnail_url,
        ARRAY[]::text[]                                                  AS badge_slugs,
        f.confidence::text                                               AS confidence
      FROM golazos_edition_floor_ask gfa
      JOIN editions e ON e.id = gfa.edition_id AND e.collection_id = v_collection_id
      JOIN edition_fmv_current f
        ON f.edition_id = e.id AND f.fmv_usd > 0 AND f.computed_at <= now()
      WHERE f.confidence::text IN ('HIGH','MEDIUM')
        AND gfa.floor_ask >= 1
        AND gfa.floor_ask < f.fmv_usd
        AND ROUND((f.fmv_usd - gfa.floor_ask) / NULLIF(f.fmv_usd, 0) * 100) >= 15
      ORDER BY discount DESC
      LIMIT 5
    ) t;
  ELSE
    -- 2026-12-04: every other collection (UFC Strike, Candy MLB, Panini, MFL, BALLERZ) has no deals arm
    -- here. This branch read v1 cached_listings, which holds none of their rows, and answered an empty
    -- list: "no deals" from a table that could not hold one. The answer is now "not measured".
    -- lib/collection-stats/read.ts supplies UFC's and Panini's lists from their own sources.
    v_deals_measured := false;
  END IF;

  -- Tier breakdown. D13b: Pinnacle render-grain, consistent with edition_count.
  IF v_is_pinnacle THEN
    SELECT jsonb_object_agg(tier_text, cnt) INTO v_tier_breakdown
    FROM (
      SELECT COALESCE(edition_type, 'UNKNOWN') AS tier_text, COUNT(*) AS cnt
      FROM pinnacle_catalog GROUP BY edition_type
    ) tb;
  ELSE
    SELECT jsonb_object_agg(tier_text, cnt) INTO v_tier_breakdown
    FROM (
      SELECT COALESCE(replace(tier::text, 'MOMENT_TIER_', ''), 'UNKNOWN') AS tier_text,
             COUNT(*) AS cnt
      FROM editions WHERE collection_id = v_collection_id GROUP BY tier
    ) tb;
  END IF;

  RETURN jsonb_build_object(
    'collection_id', v_collection_id,
    'slug', v_slug_norm,
    'edition_count', v_edition_count,
    'fmv_covered', v_fmv_covered,
    'fmv_pct', v_fmv_pct,
    'fmv_high_medium_count', v_fmv_hm_covered,
    'fmv_high_medium_pct', v_fmv_hm_pct,
    'fmv_age_minutes', v_fmv_age_minutes,
    'fmv_last_at', v_fmv_last_at,
    'volume_24h', v_volume_24h,
    'sales_24h', v_sales_24h,
    'volume_7d', v_volume_7d,
    'listing_count', v_listing_count,
    'listing_cache_at', v_listing_cache_at,
    'top_sales', COALESCE(v_top_sales, '[]'::jsonb),
    'sniper_deals', CASE WHEN v_deals_measured THEN COALESCE(v_sniper_deals, '[]'::jsonb) END,
    'tier_breakdown', COALESCE(v_tier_breakdown, '{}'::jsonb)
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.analytics_pipeline_health()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET statement_timeout TO '5s'
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  result jsonb;
  loan_lag    int;
  sales_lag   int;
  pack_lag    int;
  fmv_lag     int;
  listings_lag int;
  v_latest_sale     timestamptz;
  v_latest_pinnacle timestamptz;
BEGIN
  SELECT EXTRACT(EPOCH FROM (now() - updated_at))::int / 60
    INTO loan_lag
    FROM scan_checkpoint WHERE key = 'flowty_loans_indexer';

  -- Sales: the parent, with LIMIT 1. The 24h window removes every partition outside it
  -- when the query starts, and the descending index scan stops at the first row.
  -- 2026-12-23: this named one year's partition, which would have read "no sale in
  -- 24 hours" from the first day of the next year.
  SELECT sold_at INTO v_latest_sale
  FROM sales
  WHERE sold_at >= now() - interval '24 hours'
    AND price_usd > 0  -- 2026-11-15: lets the leg use each partition's fmv_recalc_window index (see header)
  ORDER BY sold_at DESC
  LIMIT 1;

  SELECT sold_at INTO v_latest_pinnacle
  FROM pinnacle_sales
  WHERE sold_at >= now() - interval '24 hours'
  ORDER BY sold_at DESC
  LIMIT 1;

  -- If both are null (no sales in last 24h), set lag to a high value (fall back to slow path)
  IF v_latest_sale IS NULL AND v_latest_pinnacle IS NULL THEN
    sales_lag := 1440;  -- 24 hours, will register as 'stale'
  ELSE
    sales_lag := EXTRACT(EPOCH FROM (
      now() - GREATEST(COALESCE(v_latest_sale, '1970-01-01'::timestamptz),
                       COALESCE(v_latest_pinnacle, '1970-01-01'::timestamptz))
    ))::int / 60;
  END IF;

  -- FMV: same LIMIT 1 ORDER BY DESC pattern
  SELECT EXTRACT(EPOCH FROM (now() - computed_at))::int / 60
    INTO fmv_lag
    FROM fmv_snapshots
    WHERE computed_at >= now() - interval '24 hours'
    ORDER BY computed_at DESC
    LIMIT 1;

  fmv_lag := COALESCE(fmv_lag, 1440);

  SELECT EXTRACT(EPOCH FROM (now() - snapshotted_at))::int / 60
    INTO pack_lag
    FROM pack_ev_history
    WHERE snapshotted_at >= now() - interval '7 days'
    ORDER BY snapshotted_at DESC
    LIMIT 1;

  pack_lag := COALESCE(pack_lag, 10080);

  SELECT EXTRACT(EPOCH FROM (now() - cached_at))::int / 60
    INTO listings_lag
    FROM cached_listings
    WHERE cached_at >= now() - interval '24 hours'
    ORDER BY cached_at DESC
    LIMIT 1;

  listings_lag := COALESCE(listings_lag, 1440);

  result := jsonb_build_object(
    'pipelines', jsonb_build_object(
      -- 2026-09-24: Flowty closed (May 2026) — the loan book is a historical
      -- archive, not a lagging feed. Reported, never graded.
      'loans',    jsonb_build_object(
        'lag_minutes', loan_lag,
        'expected_max_lag_min', 15,
        'status', 'archived',
        'cadence', 'historical archive — Flowty closed May 2026'
      ),
      'sales',    jsonb_build_object(
        'lag_minutes', sales_lag,
        'expected_max_lag_min', 30,
        'status', CASE WHEN sales_lag <= 30 THEN 'healthy' WHEN sales_lag <= 120 THEN 'degraded' ELSE 'stale' END,
        'cadence', 'continuous'
      ),
      'fmv',      jsonb_build_object(
        'lag_minutes', fmv_lag,
        'expected_max_lag_min', 30,
        'status', CASE WHEN fmv_lag <= 30 THEN 'healthy' WHEN fmv_lag <= 120 THEN 'degraded' ELSE 'stale' END,
        'cadence', '~10-15 minutes'
      ),
      'pack_ev',  jsonb_build_object(
        'lag_minutes', pack_lag,
        'expected_max_lag_min', 60,
        'status', CASE WHEN pack_lag <= 60 THEN 'healthy' WHEN pack_lag <= 240 THEN 'degraded' ELSE 'stale' END,
        'cadence', '~30 minutes (rotation-based)'
      ),
      'listings', jsonb_build_object(
        'lag_minutes', listings_lag,
        'expected_max_lag_min', 30,
        'status', CASE WHEN listings_lag <= 30 THEN 'healthy' WHEN listings_lag <= 120 THEN 'degraded' ELSE 'stale' END,
        'cadence', '~10-15 minutes'
      )
    ),
    'overall_status', CASE
      WHEN GREATEST(sales_lag, fmv_lag) > 120 THEN 'stale'
      WHEN GREATEST(sales_lag, fmv_lag) > 30  THEN 'degraded'
      ELSE 'healthy'
    END,
    'as_of', now()
  );

  RETURN result;
END;
$function$;

CREATE OR REPLACE FUNCTION public.populate_price_snapshots_hourly()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  c_window_hours constant integer := 48;
  v_prior_bucket   timestamptz := date_trunc('hour', now() - interval '1 hour');
  v_from           timestamptz := date_trunc('hour', now() - interval '1 hour') - make_interval(hours => 47);
  v_bucket         timestamptz;
  v_n              integer := 0;
  v_prior_n        integer := 0;
  v_total          integer := 0;
  v_filled         integer := 0;
  v_scanned        integer := 0;
  v_repaired       integer := 0;
  v_missing        timestamptz[];
BEGIN
  -- Hours in the window that HAVE qualifying sales and NO 1h bucket yet. One walk of the
  -- snapshot partition (bucket range on its pkey) plus 48 cheap EXISTS probes on the partial
  -- index. Measured: 0 of 168 recent hours had zero sales, so this set is exactly the loss.
  --
  -- 2026-12-23: every read and the write below name the PARENT table, never one year's
  -- partition. Named by year, the function would have found no sales from the first hour
  -- of the next year, written no bucket and reported nothing missing.
  -- The two window bounds on each probe change no row (h.h is always inside the window);
  -- they let the planner drop every partition outside the 48 hours before it reads.
  SELECT COALESCE(array_agg(h.h ORDER BY h.h), ARRAY[]::timestamptz[])
    INTO v_missing
    FROM generate_series(v_from, v_prior_bucket, interval '1 hour') AS h(h)
   WHERE NOT EXISTS (SELECT 1 FROM price_snapshots p
                      WHERE p.bucket = h.h AND p.bucket_size = '1h'
                        AND p.bucket >= v_from AND p.bucket <= v_prior_bucket)
     AND EXISTS (SELECT 1 FROM sales s
                  WHERE s.sold_at >= h.h AND s.sold_at < h.h + interval '1 hour'
                    AND s.sold_at >= v_from AND s.sold_at < v_prior_bucket + interval '1 hour'
                    AND s.price_usd > 0 AND s.edition_id IS NOT NULL);

  FOR v_bucket IN SELECT * FROM generate_series(v_from, v_prior_bucket, interval '1 hour') LOOP
    INSERT INTO price_snapshots (
      edition_id, collection_id, bucket, bucket_size,
      open_price, high_price, low_price, close_price, avg_price,
      volume_usd, sale_count, unique_buyers
    )
    SELECT
      s.edition_id, s.collection_id, v_bucket AS bucket, '1h' AS bucket_size,
      (array_agg(s.price_usd ORDER BY s.sold_at ASC))[1]  AS open_price,
      max(s.price_usd)                                     AS high_price,
      min(s.price_usd)                                     AS low_price,
      (array_agg(s.price_usd ORDER BY s.sold_at DESC))[1] AS close_price,
      ROUND(avg(s.price_usd), 2)                           AS avg_price,
      ROUND(sum(s.price_usd), 2)                           AS volume_usd,
      count(*)                                             AS sale_count,
      count(DISTINCT s.buyer_address)                      AS unique_buyers
    FROM sales s
    WHERE s.sold_at >= v_bucket AND s.sold_at < v_bucket + interval '1 hour'
      -- Plan-shaping predicate: rides each partition's fmv_recalc_window index. Proven output-neutral
      -- over the population (see header) -- do not remove it to "simplify".
      AND s.price_usd > 0 AND s.edition_id IS NOT NULL
    GROUP BY s.edition_id, s.collection_id
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS v_n = ROW_COUNT;

    v_scanned := v_scanned + 1;
    v_total   := v_total + v_n;
    IF v_n > 0 THEN
      v_filled := v_filled + 1;
      IF v_bucket = ANY (v_missing) THEN v_repaired := v_repaired + 1; END IF;
    END IF;
    IF v_bucket = v_prior_bucket THEN v_prior_n := v_n; END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'status',               'ok',
    'bucket',               v_prior_bucket,
    'editions_snapshotted', v_total,
    'prior_bucket_rows',    v_prior_n,
    'window_hours',         c_window_hours,
    'buckets_scanned',      v_scanned,
    'buckets_filled',       v_filled,
    'missing_before',       COALESCE(array_length(v_missing, 1), 0),
    'missing_after',        COALESCE(array_length(v_missing, 1), 0) - v_repaired,
    'computed_at',          now()
  );
END;
$function$;

