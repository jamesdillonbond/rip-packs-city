-- audit_20261206_pinnacle_price_drops_read_the_median_of_recent_sales
--
-- Cowork cloud, written and applied 2026-12-06 11:54 AM PT. Corrects 20261206195252, applied 11:52 AM PT.
--
-- WHY. 20261206195252 compared a pin's ask with pinnacle_catalog.fmv_wap_usd, the engine's weighted
-- AVERAGE of in-window sales. Read back on production straight after the apply, the Overview's first
-- row was Nala (Standard) at a $1 ask, "76% under" a $4.20 average: its 30-day sales are $1, $1, $1,
-- $1, $1 and one $40. An average moved by one outlier is not what the pin sells for. The MEDIAN of
-- those sales is $1, and the row is not a price drop. Of the five rows that read listed, two were
-- outlier artefacts (Nala; Eric & Max: sales $18, $9, $6, $6, $50, ask $12) and three hold at the
-- median (asks 17% to 24% under).
-- The Sniper page was not affected: its code still ignored the extra rows (the new reader ships with
-- this migration's code commit).
--
-- WHAT.
--   1. get_pinnacle_recent_sales_medians(): one row per pin with 3+ sales in 30 days and a sale in the
--      last 14: the median sale price, the count, the newest sale. 32 ms / 4.1k buffers (4,899 sales).
--   2. get_pinnacle_live_listings_for_sniper(integer): returns recent_sales_median_usd in place of
--      fmv_wap_usd, and a listing 10%+ under that median on a HIGH / MEDIUM pin. DROP + CREATE.
--   3. get_collection_stats(text): the Pinnacle deals arm reads the same median at 15%+.
--
-- anon-exec: revoked (get_pinnacle_recent_sales_medians) — new function, service_role only.
-- anon-exec: revoked (get_pinnacle_live_listings_for_sniper) — recreated by DROP + CREATE, so the ACL is re-stated: service_role only.
-- anon-exec: unchanged (get_collection_stats) — CREATE OR REPLACE of an existing fn; ACL preserved, verified has_function_privilege anon=false, authenticated=false (read 12-06 11:53 AM PT).
--
-- REVERT: re-apply 20261206195252 (which restores the average), then
--   DROP FUNCTION public.get_pinnacle_recent_sales_medians();

SET LOCAL lock_timeout = '3s';

DO $guard$
DECLARE v_md5 text;
BEGIN
  SELECT md5(trim(regexp_replace(prosrc, '\s+', ' ', 'g'))) INTO v_md5
    FROM pg_proc WHERE oid = 'public.get_collection_stats(text)'::regprocedure;
  IF v_md5 IS DISTINCT FROM '07b3b793317d99ee9d203a53ab6ee1c1' AND v_md5 IS DISTINCT FROM '93d95f7ef769d55fec9bf98960ad2a63' THEN
    RAISE EXCEPTION 'get_collection_stats is not the body this was written against (md5 %); re-read it before replacing', v_md5;
  END IF;
END $guard$;

CREATE OR REPLACE FUNCTION public.get_pinnacle_recent_sales_medians()
RETURNS TABLE (render_id text, median_usd numeric, sales_30d integer, last_sold_at timestamptz)
LANGUAGE sql
STABLE
SET search_path = public
AS $fn$
  SELECT s.render_id,
         (percentile_cont(0.5) WITHIN GROUP (ORDER BY s.sale_price_usd))::numeric AS median_usd,
         count(*)::integer AS sales_30d,
         max(s.sold_at) AS last_sold_at
  FROM public.pinnacle_sales s
  WHERE s.sold_at > now() - interval '30 days'
    AND s.render_id IS NOT NULL
    AND s.sale_price_usd > 0
  GROUP BY s.render_id
  HAVING count(*) >= 3 AND max(s.sold_at) > now() - interval '14 days';
$fn$;

REVOKE EXECUTE ON FUNCTION public.get_pinnacle_recent_sales_medians() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_pinnacle_recent_sales_medians() TO service_role;

DROP FUNCTION IF EXISTS public.get_pinnacle_live_listings_for_sniper(integer);

CREATE FUNCTION public.get_pinnacle_live_listings_for_sniper(p_limit integer DEFAULT 2000)
RETURNS TABLE (
  nft_id text,
  render_id text,
  serial_number integer,
  price_usd numeric,
  seen_at timestamptz,
  character_name text,
  set_name text,
  series_name text,
  variant text,
  total_minted integer,
  edition_type text,
  is_chaser boolean,
  legacy_edition_key text,
  franchises text[],
  fmv_usd numeric,
  fmv_confidence text,
  fmv_days_since_sale integer,
  fmv_sales_count_30d integer,
  recent_sales_median_usd numeric
)
LANGUAGE sql
STABLE
SET search_path = public
AS $fn$
  SELECT x.nft_id, x.render_id, x.serial_number, x.price_usd, x.seen_at,
         x.character_name, x.set_name, x.series_name, x.variant, x.total_minted,
         x.edition_type, x.is_chaser, x.legacy_edition_key, x.franchises,
         x.fmv_usd, x.fmv_confidence, x.fmv_days_since_sale, x.fmv_sales_count_30d, x.median_usd
  FROM (
    SELECT l.nft_id, l.render_id, l.serial_number, l.price_usd, l.seen_at,
           c.character_name, btrim(c.set_name) AS set_name, c.series_name, c.variant, c.total_minted,
           c.edition_type, c.is_chaser, c.legacy_edition_key, c.franchises,
           c.fmv_usd, c.fmv_confidence::text AS fmv_confidence, c.fmv_days_since_sale,
           c.fmv_sales_count_30d,
           CASE WHEN c.fmv_confidence IN ('HIGH','MEDIUM') THEN m.median_usd END AS median_usd,
           (c.fmv_usd - l.price_usd) / c.fmv_usd AS gap_price,
           CASE WHEN c.fmv_confidence IN ('HIGH','MEDIUM') AND m.median_usd > 0
                THEN (m.median_usd - l.price_usd) / m.median_usd END AS gap_sales
    FROM public.pinnacle_live_listings l
    JOIN public.pinnacle_catalog c ON c.render_id = l.render_id
    LEFT JOIN public.get_pinnacle_recent_sales_medians() m ON m.render_id = l.render_id
    WHERE c.fmv_usd > 0
  ) x
  WHERE x.price_usd < x.fmv_usd * 1.03 OR x.gap_sales >= 0.10
  ORDER BY greatest(x.gap_price, coalesce(x.gap_sales, x.gap_price)) DESC, x.nft_id
  LIMIT greatest(1, least(coalesce(p_limit, 2000), 5000));
$fn$;

REVOKE EXECUTE ON FUNCTION public.get_pinnacle_live_listings_for_sniper(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_pinnacle_live_listings_for_sniper(integer) TO service_role;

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
      -- 2026-10-04: bounded like the 2025 arm. Only the last 7 days reach any output,
      -- and unbounded this read every 2026 sale (237 k buffers for Top Shot).
      SELECT price_usd, sold_at FROM sales_2026 WHERE collection_id = v_collection_id
        AND sold_at > NOW() - INTERVAL '7 days'
      UNION ALL
      SELECT price_usd, sold_at FROM sales_2025 WHERE collection_id = v_collection_id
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
      FROM sales_2026 s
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
