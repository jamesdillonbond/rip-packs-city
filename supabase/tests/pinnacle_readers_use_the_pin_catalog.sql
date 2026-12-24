-- DB invariant: the eight Pinnacle readers moved to the pin catalog on
-- 2026-09-26 (known-issues #150 residue): pinnacle_top_editions, _top_sales,
-- _tier_analytics, _daily_tier_volume, get_pinnacle_franchise_breakdown,
-- get_edition_detail (Pinnacle branch), get_platform_stats (Pinnacle figures)
-- and analytics_sets_summary (Pinnacle object). Claims:
--
--   1. Market analytics name the PIN a sale is of (render_id), never the
--      set-level key's one character; a sale with no render_id is not counted.
--   2. The wallet franchise breakdown files each held pin under its own first
--      franchise (™ stripped), not its key's.
--   3. get_edition_detail answers a render_id from the catalog; a legacy key
--      spanning more than one character names the SET and lists the characters;
--      a single-character key is unchanged; an unknown slug is NULL.
--   4. Platform stats and the sets summary count PINS, coverage by the catalog's
--      own confidence, FMV age by the catalog's own computed_at.
--
--   5. (2026-10-12, review item E4) get_edition_detail carries the edition's
--      prose: the editions arm returns 'description' = editions.description
--      (NULL when the column is NULL — never a stand-in string); both Pinnacle
--      arms return the key as NULL so every arm has the same shape.
--
--   6. (2026-10-20, #64) get_platform_stats leaves an active Panini out of
--      per_collection (its sales/listings are not in sales/cached_listings, so
--      every figure would read 0), while collection_count still counts it.
--
--   8. (2026-12-23) get_platform_stats' 24-hour volume and sales count read the
--      `sales` PARENT: a sale on either side of a partition boundary inside the
--      24 hours is counted, one older than 24 hours is not, and the per-collection
--      figures agree with the platform total.
--
-- The function DDL below is VERBATIM from the committed migrations
-- (supabase/migrations/20260926215225_audit_20260926_pinnacle_remaining_readers_use_the_pin_catalog.sql
-- for six of the eight; get_platform_stats from
-- supabase/migrations/20261020150000_audit_20261020_snapshot_panini_spliced_platform_stats_and_fmv_tier_pulse.sql,
-- the snapshot of the 2026-10-19 Panini splice; get_edition_detail from
-- supabase/migrations/20261019145210_audit_20261019_pinnacle_legacy_key_live_ask_reads_the_render_floor.sql;
-- re-pinned 2026-10-19 from 20261012232629 when the legacy-key live_ask moved to the render floor).
-- Re-pinned 2026-12-23: get_platform_stats from
-- supabase/migrations/20261224035138_audit_20261223_four_functions_read_the_parent_table_not_the_2026_partition.sql
-- (it reads the `sales` parent, not one year's partition).
-- __tests__/db-invariants-drift-guard.test.ts fails CI on drift.
--
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE TABLE public.collections (id uuid PRIMARY KEY, slug text, name text, is_active boolean);
CREATE TABLE public.sets (id uuid PRIMARY KEY, collection_id uuid);
CREATE TABLE public.editions (id uuid PRIMARY KEY, collection_id uuid, set_id uuid, tier text,
  external_id text, name text, player_name text, set_name text, series int, edition_kind text,
  circulation_count int, thumbnail_url text, video_url text, team_name text, first_minted_at timestamptz,
  description text, player_id uuid,
  play_category text, play_type text, game_date date, subedition_name text);
-- 2026-10-21 (20261021142334): the editions arm carries play_category/play_type/game_date/subedition_name.
-- 2026-10-20 (20261021040431): the editions arm names the LINKED player row.
CREATE TABLE public.players (id uuid PRIMARY KEY, name text);
CREATE TABLE public.fmv_snapshots (edition_id uuid, collection_id uuid, confidence text, computed_at timestamptz,
  fmv_usd numeric, floor_price_usd numeric, asp_usd numeric, sales_count_30d int, days_since_sale int, cross_market_ask numeric,
  algo_version text);
-- 2026-10-29 (#215): the editions arm says whether an ask-only price was capped at the edition's sales.
-- 2026-12-23: `sales` is the partitioned PARENT, as in production, split 12 hours before the current hour so
-- get_platform_stats' 24-hour window straddles a partition boundary on every run (claim 8). The function used
-- to name the 2026 and 2025 partitions and would have read 0 from the first day of 2027.
CREATE TABLE public.sales (id bigserial, collection_id uuid, price_usd numeric, sold_at timestamptz NOT NULL) PARTITION BY RANGE (sold_at);
DO $fixture$
DECLARE v_split timestamptz := date_trunc('hour', now()) - interval '12 hours';
BEGIN
  EXECUTE format('CREATE TABLE public.sales_older PARTITION OF public.sales FOR VALUES FROM (MINVALUE) TO (%L)', v_split);
  EXECUTE format('CREATE TABLE public.sales_newer PARTITION OF public.sales FOR VALUES FROM (%L) TO (MAXVALUE)', v_split);
END
$fixture$;
CREATE TABLE public.badge_editions (collection_id uuid, low_ask numeric);
CREATE TABLE public.cached_listings (collection_id uuid);
CREATE TABLE public.cached_listings_v2 (collection_id uuid, edition_id uuid, completed_at timestamptz, price_usd numeric, expiry_at timestamptz);
CREATE TABLE public.pinnacle_catalog (
  render_id text PRIMARY KEY, legacy_edition_key text, characters text[], character_name text,
  franchises text[], set_name text, variant text, series_name text, edition_type text,
  total_minted int, limited_edition boolean, is_chaser boolean, thumbnail_url text,
  fmv_usd numeric, fmv_wap_usd numeric, fmv_confidence text, fmv_computed_at timestamptz,
  fmv_sales_count_30d int, fmv_sales_count_7d int, fmv_days_since_sale int,
  floor_ask numeric, floor_ask_updated_at timestamptz);
CREATE TABLE public.pinnacle_sales (id bigserial, render_id text, edition_id text, serial_number int,
  sale_price_usd numeric, source text, sold_at timestamptz);
CREATE TABLE public.pinnacle_editions (
  id text PRIMARY KEY, edition_key text, external_id text, character_name text, set_name text, variant_type text,
  series_year int, edition_type text, mint_count int, is_serialized boolean, is_chaser boolean,
  thumbnail_url text, franchise text, minting_date timestamptz,
  ask_price numeric, ask_source text, ask_updated_at timestamptz);
CREATE TABLE public.wallet_moments_cache (wallet_address text, collection_id uuid, edition_key text,
  render_id text, fmv_usd numeric);
CREATE FUNCTION public.get_pinnacle_edition_fmv_collapsed(p_id text)
 RETURNS TABLE(fmv_usd numeric, wap_usd numeric, floor_usd numeric, confidence text, computed_at timestamptz,
               sales_count_30d int, sales_count_7d int, days_since_sale int, fmv_min numeric, fmv_max numeric, render_count int)
 LANGUAGE sql STABLE AS $$ SELECT 3::numeric, 3::numeric, 2::numeric, 'LOW', now(), 1, 1, 1, 3::numeric, 3::numeric, 2 WHERE p_id IS NOT NULL $$;
CREATE FUNCTION public.series_display_label(p_collection_id uuid, p_series int) RETURNS text
 LANGUAGE sql AS $$ SELECT p_series::text $$;
CREATE FUNCTION public.get_edition_badges_unified(p_edition_id uuid) RETURNS jsonb
 LANGUAGE sql STABLE AS $$ SELECT '[]'::jsonb $$;

CREATE OR REPLACE FUNCTION public.pinnacle_top_editions(p_since timestamp with time zone DEFAULT (now() - '30 days'::interval), p_limit integer DEFAULT 10)
 RETURNS json
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT json_agg(row_to_json(t)) FROM (
    SELECT
      btrim(c.character_name) AS player_name,
      btrim(c.set_name) AS set_name,
      COALESCE(c.variant, 'STANDARD') AS tier,
      c.total_minted AS circulation_count,
      c.render_id,
      count(*)::int AS sale_count,
      round(sum(s.sale_price_usd)::numeric, 2) AS volume,
      round(avg(s.sale_price_usd)::numeric, 2) AS avg_price
    FROM pinnacle_sales s
    -- 2026-09-26: the PIN each sale is of (render_id), not the set-level key's
    -- one character — which mislabelled 3,711 of 4,928 30-day sales.
    JOIN pinnacle_catalog c ON c.render_id = s.render_id
    WHERE s.sold_at >= p_since
      AND s.sale_price_usd > 0
      AND c.character_name IS NOT NULL
    GROUP BY c.render_id, c.character_name, c.set_name, c.variant, c.total_minted
    ORDER BY volume DESC, c.render_id
    LIMIT p_limit
  ) t;
$function$;
CREATE OR REPLACE FUNCTION public.pinnacle_top_sales(p_since timestamp with time zone DEFAULT (now() - '30 days'::interval), p_limit integer DEFAULT 10)
 RETURNS json
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT json_agg(row_to_json(t)) FROM (
    SELECT
      s.sale_price_usd AS price_usd,
      s.sold_at,
      s.serial_number,
      COALESCE(s.source, 'pinnacle') AS marketplace,
      btrim(c.character_name) AS player_name,
      btrim(c.set_name) AS set_name,
      COALESCE(c.variant, 'STANDARD') AS tier,
      c.total_minted AS circulation_count,
      c.render_id
    FROM pinnacle_sales s
    -- 2026-09-26: the PIN each sale is of (render_id), not the set-level key's
    -- one character — which mislabelled 3,711 of 4,928 30-day sales.
    JOIN pinnacle_catalog c ON c.render_id = s.render_id
    WHERE s.sold_at >= p_since
      AND s.sale_price_usd > 0
    ORDER BY s.sale_price_usd DESC
    LIMIT p_limit
  ) t;
$function$;
CREATE OR REPLACE FUNCTION public.pinnacle_tier_analytics(p_since timestamp with time zone DEFAULT (now() - '30 days'::interval))
 RETURNS json
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT json_agg(row_to_json(t)) FROM (
    SELECT
      COALESCE(c.variant, 'STANDARD') AS tier,
      count(*)::int AS sale_count,
      round(sum(s.sale_price_usd)::numeric, 2) AS volume,
      round(avg(s.sale_price_usd)::numeric, 2) AS avg_price,
      round(min(s.sale_price_usd)::numeric, 2) AS min_price,
      round(max(s.sale_price_usd)::numeric, 2) AS max_price
    FROM pinnacle_sales s
    -- 2026-09-26: the PIN each sale is of (render_id), not the set-level key's
    -- one character — which mislabelled 3,711 of 4,928 30-day sales.
    JOIN pinnacle_catalog c ON c.render_id = s.render_id
    WHERE s.sold_at >= p_since
      AND s.sale_price_usd > 0
    GROUP BY c.variant
    ORDER BY volume DESC
  ) t;
$function$;
CREATE OR REPLACE FUNCTION public.pinnacle_daily_tier_volume(p_since timestamp with time zone DEFAULT (now() - '30 days'::interval))
 RETURNS json
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT json_agg(row_to_json(t)) FROM (
    SELECT
      (s.sold_at::date)::text AS date,
      COALESCE(c.variant, 'STANDARD') AS tier,
      count(*)::int AS sale_count,
      round(sum(s.sale_price_usd)::numeric, 2) AS volume,
      round(avg(s.sale_price_usd)::numeric, 2) AS avg_price
    FROM pinnacle_sales s
    -- 2026-09-26: the PIN each sale is of (render_id), not the set-level key's
    -- one character — which mislabelled 3,711 of 4,928 30-day sales.
    JOIN pinnacle_catalog c ON c.render_id = s.render_id
    WHERE s.sold_at >= p_since
      AND s.sale_price_usd > 0
    GROUP BY s.sold_at::date, c.variant
    ORDER BY date, tier
  ) t;
$function$;
CREATE OR REPLACE FUNCTION public.get_pinnacle_franchise_breakdown(p_wallet text)
 RETURNS json
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  result json;
BEGIN
  SELECT COALESCE(json_agg(json_build_object(
    'franchise', franchise,
    'pin_count', cnt,
    'total_fmv', total_fmv
  ) ORDER BY total_fmv DESC NULLS LAST), '[]'::json)
  INTO result
  FROM (
    SELECT
      COALESCE(NULLIF(btrim(regexp_replace(pc.franchises[1], '[™®©]', '', 'g')), ''), 'Unknown') as franchise,
      COUNT(*)::int as cnt,
      ROUND(COALESCE(SUM(wmc.fmv_usd), 0), 2) as total_fmv
    FROM wallet_moments_cache wmc
    -- 2026-09-26: the franchise of the PIN held (wmc.render_id, set on every
    -- Pinnacle row), not the set-level key's one franchise — which filed 3,423
    -- of 41,264 held pins under the wrong franchise. ™/®/© stripped, so the name
    -- equals the franchise page's.
    LEFT JOIN pinnacle_catalog pc ON pc.render_id = wmc.render_id
    WHERE wmc.wallet_address = p_wallet
      AND wmc.collection_id = '7dd9dd11-e8b6-45c4-ac99-71331f959714'
    GROUP BY 1
  ) sub;

  RETURN result;
END;
$function$;
CREATE OR REPLACE FUNCTION public.get_edition_detail(p_collection_id uuid, p_route_slug text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '8s'
AS $function$
DECLARE
  v_pinnacle_uuid CONSTANT uuid := '7dd9dd11-e8b6-45c4-ac99-71331f959714';
  result jsonb;
BEGIN
  IF p_collection_id = v_pinnacle_uuid THEN
    -- 2026-09-26: a render_id is a PIN — answer from the render catalog.
    SELECT jsonb_build_object(
      'id',                pc.render_id,
      'source',            'pinnacle_catalog',
      'collection_id',     v_pinnacle_uuid,
      'collection_slug',   'disney_pinnacle',
      'route_slug',        pc.render_id,
      'external_id',       NULL::text,
      'legacy_edition_key', pc.legacy_edition_key,
      'name',              btrim(pc.character_name) || ' - ' || btrim(pc.set_name) || ' (' || pc.variant || ')',
      'description',       NULL::text,
      'player_name',       btrim(pc.characters[1]),
      'characters',        to_jsonb(pc.characters),
      'set_name',          btrim(pc.set_name),
      'set_slug',          regexp_replace(lower(btrim(pc.set_name)), '[^a-z0-9]+', '-', 'g'),
      'tier',              pc.variant,
      'series_label',      CASE WHEN pc.series_name ~ '^[0-9]{4}$'
                                THEN public.series_display_label(p_collection_id, pc.series_name::int)
                                ELSE pc.series_name END,
      'edition_kind',      pc.edition_type,
      'circulation_count', pc.total_minted,
      'is_serialized',     pc.limited_edition,
      'is_chaser',         pc.is_chaser,
      'thumbnail_url',     pc.thumbnail_url,
      'video_url',         NULL::text,
      'team_name',         NULLIF(btrim(regexp_replace(pc.franchises[1], '[™®©]', '', 'g')), ''),
      'first_minted_at',   NULL::timestamptz,
      'fmv',               CASE
        WHEN pc.fmv_usd IS NULL THEN NULL
        ELSE jsonb_build_object(
          'fmv_usd',         pc.fmv_usd,
          'wap_usd',         pc.fmv_wap_usd,
          'floor_usd',       pc.floor_ask,
          'confidence',      pc.fmv_confidence,
          'computed_at',     pc.fmv_computed_at,
          'sales_count_30d', pc.fmv_sales_count_30d,
          'sales_count_7d',  pc.fmv_sales_count_7d,
          'days_since_sale', pc.fmv_days_since_sale,
          'pinnacle_ask',    pc.floor_ask,
          'flowty_ask',      NULL::numeric,
          'cross_market_ask',NULL::numeric,
          'listing_count',   NULL::int,
          'offer_count',     NULL::int,
          'fmv_min',         pc.fmv_usd,
          'fmv_max',         pc.fmv_usd,
          'render_count',    1
        )
      END,
      'live_ask', CASE
        WHEN pc.floor_ask IS NULL THEN NULL
        ELSE jsonb_build_object(
          'price',          pc.floor_ask,
          'source',         'pinnacle_catalog',
          'updated_at',     pc.floor_ask_updated_at
        )
      END
    ) INTO result
    FROM pinnacle_catalog pc
    WHERE pc.render_id = p_route_slug;

    IF result IS NOT NULL THEN RETURN result; END IF;

    -- A legacy set-level key (read below, unchanged).
    SELECT jsonb_build_object(
      'id',                pe.id,
      'source',            'pinnacle_editions',
      'collection_id',     v_pinnacle_uuid,
      'collection_slug',   'disney_pinnacle',
      'route_slug',        pe.id,
      'external_id',       pe.external_id,
      'name',              pe.character_name || ' - ' || pe.set_name || ' (' || pe.variant_type || ')',
      'description',       NULL::text,
      'player_name',       pe.character_name,
      'set_name',          pe.set_name,
      'set_slug',          regexp_replace(lower(pe.set_name), '[^a-z0-9]+', '-', 'g'),
      'tier',              pe.variant_type,
      'series_label',      public.series_display_label(p_collection_id, pe.series_year::int),
      'edition_kind',      pe.edition_type,
      'circulation_count', pe.mint_count,
      'is_serialized',     pe.is_serialized,
      'is_chaser',         pe.is_chaser,
      'thumbnail_url',     pe.thumbnail_url,
      'video_url',         NULL::text,
      'team_name',         pe.franchise,
      'first_minted_at',   pe.minting_date,
      'fmv',               CASE
        WHEN fmv.fmv_usd IS NULL THEN NULL
        ELSE jsonb_build_object(
          'fmv_usd',         fmv.fmv_usd,
          'wap_usd',         fmv.wap_usd,
          'floor_usd',       fmv.floor_usd,
          'confidence',      fmv.confidence,
          'computed_at',     fmv.computed_at,
          'sales_count_30d', fmv.sales_count_30d,
          'sales_count_7d',  fmv.sales_count_7d,
          'days_since_sale', fmv.days_since_sale,
          'pinnacle_ask',    fmv.floor_usd,
          'flowty_ask',      NULL::numeric,
          'cross_market_ask',NULL::numeric,
          'listing_count',   NULL::int,
          'offer_count',     NULL::int,
          'fmv_min',         fmv.fmv_min,
          'fmv_max',         fmv.fmv_max,
          'render_count',    fmv.render_count
        )
      END,
      'live_ask', CASE
        WHEN cf.floor_ask IS NULL THEN NULL
        ELSE jsonb_build_object(
          'price',          cf.floor_ask,
          'source',         'pinnacle_catalog',
          'updated_at',     cf.floor_ask_updated_at
        )
      END
    ) INTO result
    FROM pinnacle_editions pe
    LEFT JOIN LATERAL public.get_pinnacle_edition_fmv_collapsed(pe.id) fmv ON true
    -- 2026-10-19 ASK-unify: the lowest live render floor under this set-level
    -- key, never the legacy pe.ask_price (frozen since 2026-07-17, no writer).
    LEFT JOIN LATERAL (
      SELECT min(pc.floor_ask) AS floor_ask, max(pc.floor_ask_updated_at) AS floor_ask_updated_at
      FROM pinnacle_catalog pc
      WHERE pc.legacy_edition_key = pe.edition_key
        AND pc.floor_ask IS NOT NULL
    ) cf ON true
    WHERE pe.id = p_route_slug;

    -- 2026-09-26: a legacy key names ONE character for a key that can span
    -- several pins and characters (every Cats & Dogs Vol.1 pin read "Lady").
    -- When the catalog puts more than one character under this key, the row
    -- names the SET, not a character, and lists who is in it.
    IF result IS NOT NULL THEN
      DECLARE
        v_chars text[];
      BEGIN
        SELECT array_agg(DISTINCT btrim(u.ch) ORDER BY btrim(u.ch)) INTO v_chars
        FROM pinnacle_catalog pc
        CROSS JOIN LATERAL unnest(pc.characters) AS u(ch)
        WHERE pc.legacy_edition_key = p_route_slug
          AND btrim(u.ch) NOT IN ('', 'Unknown');
        IF cardinality(v_chars) > 1 THEN
          result := result || jsonb_build_object(
            'name',        (result->>'set_name') || ' (' || (result->>'tier') || ')',
            'player_name', NULL::text,
            'characters',  to_jsonb(v_chars));
        END IF;
      END;
    END IF;

  ELSE
    SELECT jsonb_build_object(
      'id',                e.id::text,
      'source',            'editions',
      'collection_id',     e.collection_id,
      'collection_slug',   c.slug,
      'route_slug',        COALESCE(e.external_id, e.id::text),
      'external_id',       e.external_id,
      'name',              e.name,
      'description',       e.description,
      'player_name',       e.player_name,
      'player_page_name',  (SELECT p.name FROM players p WHERE p.id = e.player_id),
      'set_name',          e.set_name,
      'set_slug',          CASE
        WHEN e.set_name IS NULL THEN NULL
        ELSE regexp_replace(lower(e.set_name), '[^a-z0-9]+', '-', 'g')
      END,
      'tier',              e.tier::text,
      'series_label',      public.series_display_label(p_collection_id, e.series::int),
      'series_num',        e.series,
      'edition_kind',      e.edition_kind::text,
      'circulation_count', e.circulation_count,
      'badges',            (
        SELECT coalesce(jsonb_agg(b->>'title'), '[]'::jsonb)
        FROM jsonb_array_elements(public.get_edition_badges_unified(e.id)) AS b
      ),
      'thumbnail_url',     e.thumbnail_url,
      'video_url',         e.video_url,
      'play_category',     e.play_category,
      'play_type',         e.play_type,
      'game_date',         e.game_date,
      'subedition_name',   e.subedition_name,
      'team_name',         e.team_name,
      'first_minted_at',   e.first_minted_at,
      'fmv', CASE
        WHEN fmv.fmv_usd IS NULL THEN NULL
        ELSE jsonb_build_object(
          'fmv_usd',         fmv.fmv_usd,
          'floor_price_usd', fmv.floor_price_usd,
          'wap_usd',         fmv.wap_usd,
          'confidence',      fmv.confidence::text,
          'computed_at',     fmv.computed_at,
          'sales_count_30d', fmv.sales_count_30d,
          'days_since_sale', fmv.days_since_sale,
          'cross_market_ask',fmv.cross_market_ask,
          'basis_capped',    COALESCE(fmv.algo_version ~ '_(salescap|histcap)(_bidfloor)?$', false),
          'basis_comparables', COALESCE(fmv.algo_version ~ '_(compcap|tiercap)(_bidfloor)?$', false),
          'basis_offer',     COALESCE(fmv.algo_version ~ '_bidpull$', false)
        )
      END
    ) INTO result
    FROM editions e
    JOIN collections c ON c.id = e.collection_id
    LEFT JOIN LATERAL (
      SELECT fmv_usd, floor_price_usd, asp_usd AS wap_usd, confidence, computed_at,
             sales_count_30d, days_since_sale, cross_market_ask, algo_version
      FROM fmv_snapshots
      WHERE edition_id = e.id
      ORDER BY computed_at DESC
      LIMIT 1
    ) fmv ON true
    WHERE e.collection_id = p_collection_id
      AND (e.external_id = p_route_slug OR e.id::text = p_route_slug);
  END IF;

  RETURN result;
END;
$function$;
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
CREATE OR REPLACE FUNCTION public.analytics_sets_summary(p_collections text[] DEFAULT NULL::text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  result jsonb;
  base_obj jsonb;
  pinnacle_obj jsonb;
  include_pinnacle boolean := (p_collections IS NULL OR 'pinnacle' = ANY(p_collections));
BEGIN
  WITH normalized AS (
    SELECT
      (CASE c.slug
        WHEN 'nba_top_shot'   THEN 'topshot'
        WHEN 'nfl_all_day'    THEN 'allday'
        WHEN 'laliga_golazos' THEN 'golazos'
        WHEN 'ufc_strike'     THEN 'ufc'
        ELSE c.slug
      END)::text                          AS coll,
      s.id                                AS set_id,
      e.id                                AS edition_id,
      e.tier::text                        AS tier
    FROM sets s
    JOIN collections c ON c.id = s.collection_id
    LEFT JOIN editions e ON e.set_id = s.id
  ),
  -- Build a per-collection per-tier count, then aggregate into a jsonb object
  -- whose keys are the lowercased tier names actually present in the data.
  per_tier AS (
    SELECT
      n.coll,
      lower(COALESCE(n.tier, 'unknown')) AS tier_key,
      COUNT(DISTINCT n.edition_id) FILTER (WHERE n.edition_id IS NOT NULL) AS c
    FROM normalized n
    WHERE (p_collections IS NULL OR n.coll = ANY(p_collections))
    GROUP BY n.coll, lower(COALESCE(n.tier, 'unknown'))
  ),
  tier_obj AS (
    SELECT
      coll,
      jsonb_object_agg(tier_key, c) FILTER (WHERE c > 0) AS tier_breakdown
    FROM per_tier
    GROUP BY coll
  ),
  per_collection AS (
    SELECT
      n.coll,
      jsonb_build_object(
        'set_count',      COUNT(DISTINCT n.set_id),
        'edition_count',  COUNT(DISTINCT n.edition_id),
        'tier_breakdown', COALESCE(t.tier_breakdown, '{}'::jsonb)
      ) AS stats
    FROM normalized n
    LEFT JOIN tier_obj t ON t.coll = n.coll
    WHERE (p_collections IS NULL OR n.coll = ANY(p_collections))
    GROUP BY n.coll, t.tier_breakdown
  )
  SELECT COALESCE(jsonb_object_agg(coll, stats), '{}'::jsonb)
  INTO base_obj
  FROM per_collection;

  IF include_pinnacle THEN
    -- 2026-09-26: counted from the render catalog (one row per PIN). The old
    -- read counted set-level legacy keys and so reported 594 "editions" for
    -- 2,732 pins.
    WITH pinnacle_stats AS (
      SELECT
        COUNT(DISTINCT NULLIF(btrim(set_name), '')) AS set_count,
        COUNT(*) AS edition_count
      FROM pinnacle_catalog
    ),
    pinnacle_breakdown AS (
      SELECT jsonb_object_agg(COALESCE(edition_type, 'unknown'), c) AS tier_breakdown
      FROM (
        SELECT edition_type, COUNT(*) AS c
        FROM pinnacle_catalog
        GROUP BY edition_type
      ) t
    )
    SELECT jsonb_build_object(
      'set_count',     ps.set_count,
      'edition_count', ps.edition_count,
      'tier_breakdown', COALESCE(pb.tier_breakdown, '{}'::jsonb)
    )
    INTO pinnacle_obj
    FROM pinnacle_stats ps, pinnacle_breakdown pb;

    IF pinnacle_obj IS NOT NULL AND (pinnacle_obj->>'edition_count')::int > 0 THEN
      base_obj := base_obj || jsonb_build_object('pinnacle', pinnacle_obj);
    END IF;
  END IF;

  result := jsonb_build_object(
    'collections', base_obj,
    'as_of', now(),
    'note', 'Set-level metrics cover Top Shot, All Day, Golazos, UFC Strike, Disney Pinnacle and Candy MLB. tier_breakdown keys reflect the actual rarity scheme of each collection (Top Shot/All Day/Golazos use common/rare/legendary/ultimate, UFC uses challenger/contender/fandom, Pinnacle uses edition_type variants, Candy MLB uses common/legendary).'
  );

  RETURN result;
END;
$function$;

\set pin '''7dd9dd11-e8b6-45c4-ac99-71331f959714'''
\set w '''0xabc'''

INSERT INTO public.collections (id, slug, name, is_active) VALUES (:pin::uuid, 'disney_pinnacle', 'Disney Pinnacle', true);
-- Key K spans two characters (r1 Pongo, r2 Lady); its legacy row names only Lady.
-- Key M is one character (r3 Moana). r4 has no legacy key.
INSERT INTO public.pinnacle_catalog (render_id, legacy_edition_key, characters, character_name, franchises, set_name, variant, series_name, edition_type, total_minted, thumbnail_url, fmv_usd, fmv_confidence, fmv_computed_at, floor_ask) VALUES
  ('r1', 'K', ARRAY['Pongo'], 'Pongo', ARRAY['Star Wars™'], ' Cats & Dogs ', 'Golden',   '2026', 'Open Edition',    70, '/img/r1', 10, 'HIGH',    now() - interval '10 minutes', 9),
  ('r2', 'K', ARRAY['Lady'],  'Lady',  ARRAY['Disney'],     'Cats & Dogs',   'Golden',   '2026', 'Open Edition',    80, '/img/r2', 5,  'NO_DATA', now() - interval '20 minutes', NULL),
  ('r3', 'M', ARRAY['Moana'], 'Moana', ARRAY['Moana'],      'Moana Set',     'Standard', '2025', 'Limited Edition', 25, '/img/r3', 7,  'MEDIUM',  now() - interval '30 minutes', 6),
  ('r4', NULL, ARRAY['Stitch'], 'Stitch', ARRAY['Stitch'],  'Moana Set',     'Standard', '2025', 'Limited Edition', 5,  '/img/r4', NULL, NULL,   NULL, NULL);
INSERT INTO public.pinnacle_editions (id, edition_key, character_name, set_name, variant_type, series_year, franchise, mint_count, ask_price, ask_updated_at) VALUES
  ('K', 'K', 'Lady',  'Cats & Dogs', 'Golden',   2026, 'Disney', 150, 4, now() - interval '70 days'),
  ('M', 'M', 'Moana', 'Moana Set',   'Standard', 2025, 'Disney', 25,  NULL, NULL);
INSERT INTO public.pinnacle_sales (render_id, edition_id, sale_price_usd, sold_at) VALUES
  ('r1', 'K', 10, now() - interval '1 day'),
  ('r1', 'K', 12, now() - interval '1 day'),
  ('r1', 'K', 11, now() - interval '2 days'),
  ('r2', 'K', 5,  now() - interval '1 day'),
  ('r3', 'M', 20, now() - interval '1 day'),
  (NULL, 'K', 999, now() - interval '1 day');
INSERT INTO public.wallet_moments_cache (wallet_address, collection_id, edition_key, render_id, fmv_usd) VALUES
  (:w, :pin::uuid, 'K', 'r1', 10), (:w, :pin::uuid, 'K', 'r1', 10), (:w, :pin::uuid, 'M', 'r3', 7);

-- ── 1. market analytics name the PIN ─────────────────────────────────────────
SELECT _assert_eq((public.pinnacle_top_editions() -> 0 ->> 'player_name'), 'Pongo', 'top edition = Pongo''s pin (33 over 3 sales), not the key''s "Lady"');
SELECT _assert_eq((public.pinnacle_top_editions() -> 0 ->> 'render_id'), 'r1', 'top edition carries its pin');
SELECT _assert_eq((public.pinnacle_top_editions() -> 0 ->> 'set_name'), 'Cats & Dogs', 'set name trimmed');
SELECT _assert_eq(json_array_length(public.pinnacle_top_editions())::text, '3', 'one row per pin that sold');
SELECT _assert_eq((public.pinnacle_top_sales() -> 0 ->> 'price_usd'), '20', 'a sale with no render_id (999) is not counted');
SELECT _assert_eq((public.pinnacle_top_sales() -> 1 ->> 'player_name'), 'Pongo', 'the 12 sale is Pongo''s');
SELECT _assert_eq((SELECT string_agg((x->>'tier') || ':' || (x->>'sale_count'), ',') FROM json_array_elements(public.pinnacle_tier_analytics()) x),
  'Golden:4,Standard:1', 'tiers from the pin''s own variant');
SELECT _assert_eq((SELECT sum((x->>'sale_count')::int)::text FROM json_array_elements(public.pinnacle_daily_tier_volume()) x), '5', 'daily volume counts the 5 pinned sales');

-- ── 2. wallet franchise breakdown by the pin held ─────────────────────────────
SELECT _assert_eq((SELECT string_agg((x->>'franchise') || ':' || (x->>'pin_count'), ',' ORDER BY x->>'franchise') FROM json_array_elements(public.get_pinnacle_franchise_breakdown(:w)) x),
  'Moana:1,Star Wars:2', 'each held pin under its own franchise (™ stripped), not its key''s "Disney"');

-- ── 3. edition detail ─────────────────────────────────────────────────────────
SELECT _assert_eq((public.get_edition_detail(:pin::uuid, 'r1') ->> 'source'), 'pinnacle_catalog', 'a render_id answers from the catalog');
SELECT _assert_eq((public.get_edition_detail(:pin::uuid, 'r1') ->> 'player_name'), 'Pongo', 'render: the pin''s character');
SELECT _assert_eq((public.get_edition_detail(:pin::uuid, 'r1') ->> 'team_name'), 'Star Wars', 'render: franchise with ™ stripped');
SELECT _assert_eq((public.get_edition_detail(:pin::uuid, 'r1') ->> 'legacy_edition_key'), 'K', 'render: carries its legacy key');
SELECT _assert(public.get_edition_detail(:pin::uuid, 'K') ->> 'player_name' IS NULL, 'multi-character key: names no single character');
SELECT _assert_eq((public.get_edition_detail(:pin::uuid, 'K') ->> 'name'), 'Cats & Dogs (Golden)', 'multi-character key: names the set');
SELECT _assert_eq((public.get_edition_detail(:pin::uuid, 'K') -> 'characters')::text, '["Lady", "Pongo"]', 'multi-character key: lists its characters');
SELECT _assert_eq((public.get_edition_detail(:pin::uuid, 'M') ->> 'player_name'), 'Moana', 'single-character key: unchanged');
SELECT _assert_eq((public.get_edition_detail(:pin::uuid, 'M') ->> 'source'), 'pinnacle_editions', 'single-character key: still the legacy row');
SELECT _assert(public.get_edition_detail(:pin::uuid, 'nope') IS NULL, 'unknown slug -> NULL');
-- 6. (2026-10-19, ASK-unify) a legacy key's live_ask is the lowest live render floor
--    under it, never the frozen pinnacle_editions.ask_price (K's 4, stamped 70 days ago).
SELECT _assert_eq((public.get_edition_detail(:pin::uuid, 'K') -> 'live_ask' ->> 'price'), '9', 'legacy key: live_ask = lowest render floor under the key (r1 9; r2 has none), not the frozen 4');
SELECT _assert_eq((public.get_edition_detail(:pin::uuid, 'K') -> 'live_ask' ->> 'source'), 'pinnacle_catalog', 'legacy key: live_ask names the catalog, never pinnacle_direct');
SELECT _assert_eq((public.get_edition_detail(:pin::uuid, 'M') -> 'live_ask' ->> 'price'), '6', 'single-character key: its one render floor');

-- ── 4. platform stats + sets summary count pins ───────────────────────────────
SELECT _assert_eq((SELECT x->>'edition_count' FROM jsonb_array_elements(public.get_platform_stats()->'per_collection') x WHERE x->>'slug' = 'disney_pinnacle'), '4', 'platform: 4 pins, not 2 keys');
SELECT _assert_eq((SELECT x->>'fmv_covered' FROM jsonb_array_elements(public.get_platform_stats()->'per_collection') x WHERE x->>'slug' = 'disney_pinnacle'), '2', 'platform: priced = FMV and not NO_DATA (r1, r3)');
SELECT _assert_eq((SELECT x->>'fmv_pct' FROM jsonb_array_elements(public.get_platform_stats()->'per_collection') x WHERE x->>'slug' = 'disney_pinnacle'), '50.0', 'platform: 2 of 4');
SELECT _assert_eq((SELECT x->>'listing_count' FROM jsonb_array_elements(public.get_platform_stats()->'per_collection') x WHERE x->>'slug' = 'disney_pinnacle'), '2', 'platform: pins with a floor ask');
SELECT _assert(((SELECT x->>'fmv_age_minutes' FROM jsonb_array_elements(public.get_platform_stats()->'per_collection') x WHERE x->>'slug' = 'disney_pinnacle'))::numeric < 11, 'platform: FMV age from the catalog (10 min), not the 70-day legacy ask');
SELECT _assert_eq((public.get_platform_stats() ->> 'total_editions'), '4', 'platform total counts pins');
SELECT _assert_eq((public.analytics_sets_summary(ARRAY['pinnacle']) -> 'collections' -> 'pinnacle' ->> 'edition_count'), '4', 'sets summary: 4 pins');
SELECT _assert_eq((public.analytics_sets_summary(ARRAY['pinnacle']) -> 'collections' -> 'pinnacle' ->> 'set_count'), '2', 'sets summary: 2 sets by trimmed name');

-- ── 5. edition detail carries the edition's prose (2026-10-12, E4) ───────────
-- Fixtures land here, AFTER section 4, so the platform totals above still count
-- exactly the 4 pins and 0 editions they assert.
\set ts '''95f28a17-224a-4025-96ad-adf8a4c63bfd'''
INSERT INTO public.collections (id, slug, name, is_active) VALUES (:ts::uuid, 'nba_top_shot', 'NBA Top Shot', true);
-- e1 carries upstream prose; e2 has none (NULL) — the two states the page must tell apart.
INSERT INTO public.editions (id, collection_id, external_id, name, player_name, set_name, tier, series, circulation_count, description) VALUES
  ('11111111-1111-1111-1111-111111111111', :ts::uuid, '5:145', 'Damian Lillard — Base Set', 'Damian Lillard', 'Base Set', 'COMMON', 7, 15000, 'Lillard pulls up from the logo. The shot drops at the buzzer.'),
  ('22222222-2222-2222-2222-222222222222', :ts::uuid, '5:146', 'CJ McCollum — Base Set',    'CJ McCollum',    'Base Set', 'COMMON', 7, 15000, NULL);
SELECT _assert_eq((public.get_edition_detail(:ts::uuid, '5:145') ->> 'description'), 'Lillard pulls up from the logo. The shot drops at the buzzer.', 'editions arm: description = editions.description');
SELECT _assert(public.get_edition_detail(:ts::uuid, '5:145') ? 'description', 'editions arm: the key is present');
SELECT _assert(public.get_edition_detail(:ts::uuid, '5:146') ? 'description', 'editions arm: the key is present when the column is NULL');
SELECT _assert((public.get_edition_detail(:ts::uuid, '5:146') ->> 'description') IS NULL, 'editions arm: a NULL column is a NULL key, never a stand-in string');
SELECT _assert_eq((public.get_edition_detail(:ts::uuid, '5:145') ->> 'source'), 'editions', 'editions arm: still the editions row');
-- 2026-10-20: player_page_name = the linked players row (Marvin Harrison Jr.'s editions are
-- labelled "Marvin Harrison"); NULL when the edition is unlinked, and player_name is untouched.
INSERT INTO public.players (id, name) VALUES ('d0000000-0000-4000-8000-0000000000aa', 'Damian Lillard Jr.');
UPDATE public.editions SET player_id = 'd0000000-0000-4000-8000-0000000000aa' WHERE external_id = '5:145';
SELECT _assert_eq((public.get_edition_detail(:ts::uuid, '5:145') ->> 'player_page_name'), 'Damian Lillard Jr.', 'editions arm: player_page_name is the linked row''s name');
SELECT _assert((public.get_edition_detail(:ts::uuid, '5:146') ->> 'player_page_name') IS NULL, 'editions arm: an unlinked edition has no player_page_name');
SELECT _assert((public.get_edition_detail(:ts::uuid, '5:145') ->> 'player_name') IS DISTINCT FROM 'Damian Lillard Jr.', 'editions arm: player_name stays the label, not the linked name');
SELECT _assert(public.get_edition_detail(:pin::uuid, 'r1') ? 'description', 'pinnacle catalog arm: same key set');
SELECT _assert((public.get_edition_detail(:pin::uuid, 'r1') ->> 'description') IS NULL, 'pinnacle catalog arm: description is NULL');
SELECT _assert(public.get_edition_detail(:pin::uuid, 'M') ? 'description', 'pinnacle legacy arm: same key set');
SELECT _assert((public.get_edition_detail(:pin::uuid, 'M') ->> 'description') IS NULL, 'pinnacle legacy arm: description is NULL');

-- ── 6. platform stats keep an active Panini out of per_collection (#64) ──────
-- Positive control first: before Panini exists, both per_collection rows are there,
-- so the exclusion below cannot pass by per_collection simply being empty.
SELECT _assert_eq(jsonb_array_length(public.get_platform_stats()->'per_collection')::text, '2', 'platform: pinnacle + top shot before Panini');
INSERT INTO public.collections (id, slug, name, is_active) VALUES ('c0ffee00-0000-0000-0000-000000000064', 'panini_blockchain', 'Panini Blockchain', true);
SELECT _assert_eq((SELECT count(*)::text FROM jsonb_array_elements(public.get_platform_stats()->'per_collection') x WHERE x->>'slug' = 'panini_blockchain'), '0', 'platform: an active Panini has no per_collection row');
SELECT _assert_eq(jsonb_array_length(public.get_platform_stats()->'per_collection')::text, '2', 'platform: the other two rows are unchanged');
SELECT _assert_eq((public.get_platform_stats() ->> 'collection_count'), '3', 'platform: collection_count still counts Panini');

-- ── 7. the editions arm says when an ask-only price was capped at sales (#215, 2026-10-29) ──
-- A `_salescap` / `_histcap` row is still labelled ASK_ONLY, but its price is the edition's sales,
-- not the ask; the page reads `basis_capped` to stop calling it "from asks".
INSERT INTO public.fmv_snapshots (edition_id, collection_id, confidence, computed_at, fmv_usd, floor_price_usd, algo_version) VALUES
  ('11111111-1111-1111-1111-111111111111', :ts::uuid, 'ASK_ONLY', now(), 3.00, 9.00, '1.8.3_salescap'),
  ('22222222-2222-2222-2222-222222222222', :ts::uuid, 'ASK_ONLY', now(), 8.10, 9.00, 'cold-tail-1.0');
SELECT _assert_eq((public.get_edition_detail(:ts::uuid, '5:145') -> 'fmv' ->> 'basis_capped'), 'true', 'editions arm: a _salescap row is basis_capped');
SELECT _assert_eq((public.get_edition_detail(:ts::uuid, '5:146') -> 'fmv' ->> 'basis_capped'), 'false', 'editions arm: an uncapped ask-only row is not');
UPDATE public.fmv_snapshots SET algo_version = 'cold-tail-1.0_histcap' WHERE edition_id = '22222222-2222-2222-2222-222222222222';
SELECT _assert_eq((public.get_edition_detail(:ts::uuid, '5:146') -> 'fmv' ->> 'basis_capped'), 'true', 'editions arm: a _histcap row is basis_capped');
UPDATE public.fmv_snapshots SET algo_version = NULL WHERE edition_id = '22222222-2222-2222-2222-222222222222';
SELECT _assert_eq((public.get_edition_detail(:ts::uuid, '5:146') -> 'fmv' ->> 'basis_capped'), 'false', 'editions arm: a NULL algo_version is not capped (never NULL)');
-- 2026-11-04: the Top Shot offer floor appends _bidfloor; a capped price a live bid then lifted is still capped,
-- an uncapped ask the bid lifted is not.
UPDATE public.fmv_snapshots SET algo_version = '1.8.3_histcap_salescap_bidfloor' WHERE edition_id = '22222222-2222-2222-2222-222222222222';
SELECT _assert_eq((public.get_edition_detail(:ts::uuid, '5:146') -> 'fmv' ->> 'basis_capped'), 'true', 'editions arm: _salescap_bidfloor is still basis_capped');
UPDATE public.fmv_snapshots SET algo_version = 'cold-tail-1.0_bidfloor' WHERE edition_id = '22222222-2222-2222-2222-222222222222';
SELECT _assert_eq((public.get_edition_detail(:ts::uuid, '5:146') -> 'fmv' ->> 'basis_capped'), 'false', 'editions arm: a bid-floored UNCAPPED ask is not capped');

-- 2026-11-12: the All Day comp cap stamps _compcap. A row whose LAST cap was the comparable estimate is
-- basis_comparables (and NOT basis_capped — it is not the edition's sales); a row the sales cap then tightened
-- ends _salescap and reads as sales; an uncapped row is neither. Never NULL.
UPDATE public.fmv_snapshots SET algo_version = 'allday-listing-ask-v1_compcap' WHERE edition_id = '22222222-2222-2222-2222-222222222222';
SELECT _assert_eq((public.get_edition_detail(:ts::uuid, '5:146') -> 'fmv' ->> 'basis_comparables'), 'true', 'editions arm: a _compcap row is basis_comparables');
SELECT _assert_eq((public.get_edition_detail(:ts::uuid, '5:146') -> 'fmv' ->> 'basis_capped'), 'false', 'editions arm: a _compcap row is not capped at sales');
UPDATE public.fmv_snapshots SET algo_version = 'allday-listing-ask-v1_compcap_bidfloor' WHERE edition_id = '22222222-2222-2222-2222-222222222222';
SELECT _assert_eq((public.get_edition_detail(:ts::uuid, '5:146') -> 'fmv' ->> 'basis_comparables'), 'true', 'editions arm: _compcap_bidfloor is still basis_comparables');
UPDATE public.fmv_snapshots SET algo_version = 'allday-listing-ask-v1_compcap_salescap' WHERE edition_id = '22222222-2222-2222-2222-222222222222';
SELECT _assert_eq((public.get_edition_detail(:ts::uuid, '5:146') -> 'fmv' ->> 'basis_comparables'), 'false', 'editions arm: a sales cap after the comp cap reads as sales');
SELECT _assert_eq((public.get_edition_detail(:ts::uuid, '5:146') -> 'fmv' ->> 'basis_capped'), 'true', 'editions arm: _compcap_salescap is basis_capped');
UPDATE public.fmv_snapshots SET algo_version = NULL WHERE edition_id = '22222222-2222-2222-2222-222222222222';
SELECT _assert_eq((public.get_edition_detail(:ts::uuid, '5:146') -> 'fmv' ->> 'basis_comparables'), 'false', 'editions arm: a NULL algo_version is not held to comparables (never NULL)');

-- 2026-11-12 (evening): the Top Shot offer pull stamps _bidpull, always LAST. Such a row is basis_offer and
-- nothing else — including when a sales-history cap ran first.
UPDATE public.fmv_snapshots SET algo_version = '1.8.3_bidpull' WHERE edition_id = '22222222-2222-2222-2222-222222222222';
SELECT _assert_eq((public.get_edition_detail(:ts::uuid, '5:146') -> 'fmv' ->> 'basis_offer'), 'true', 'editions arm: a _bidpull row is basis_offer');
SELECT _assert_eq((public.get_edition_detail(:ts::uuid, '5:146') -> 'fmv' ->> 'basis_capped'), 'false', 'editions arm: a _bidpull row is not capped at sales');
UPDATE public.fmv_snapshots SET algo_version = '1.8.3_histcap_bidpull' WHERE edition_id = '22222222-2222-2222-2222-222222222222';
SELECT _assert_eq((public.get_edition_detail(:ts::uuid, '5:146') -> 'fmv' ->> 'basis_offer'), 'true', 'editions arm: _histcap_bidpull is basis_offer (the last thing that set the number)');
SELECT _assert_eq((public.get_edition_detail(:ts::uuid, '5:146') -> 'fmv' ->> 'basis_capped'), 'false', 'editions arm: _histcap_bidpull is not basis_capped');
UPDATE public.fmv_snapshots SET algo_version = '1.8.3_histcap_bidfloor' WHERE edition_id = '22222222-2222-2222-2222-222222222222';
SELECT _assert_eq((public.get_edition_detail(:ts::uuid, '5:146') -> 'fmv' ->> 'basis_offer'), 'false', 'editions arm: the offer FLOOR is not the offer pull');
UPDATE public.fmv_snapshots SET algo_version = 'topshot-gql-v1_bidpull_compcap' WHERE edition_id = '22222222-2222-2222-2222-222222222222';
SELECT _assert_eq((public.get_edition_detail(:ts::uuid, '5:146') -> 'fmv' ->> 'basis_comparables'), 'true', 'editions arm: _bidpull_compcap is held to comparables');
SELECT _assert_eq((public.get_edition_detail(:ts::uuid, '5:146') -> 'fmv' ->> 'basis_offer'), 'false', 'editions arm: _bidpull_compcap is not basis_offer (the estimate set the number)');
-- 2026-11-27: the Top Shot never-sold Legendary / Ultimate tier cap is a comparables hold too.
UPDATE public.fmv_snapshots SET algo_version = 'topshot-gql-v1_tiercap' WHERE edition_id = '22222222-2222-2222-2222-222222222222';
SELECT _assert_eq((public.get_edition_detail(:ts::uuid, '5:146') -> 'fmv' ->> 'basis_comparables'), 'true', 'editions arm: a _tiercap row is held to comparables');
SELECT _assert_eq((public.get_edition_detail(:ts::uuid, '5:146') -> 'fmv' ->> 'basis_capped'), 'false', 'editions arm: a _tiercap row is not capped at its own sales');
UPDATE public.fmv_snapshots SET algo_version = 'topshot-gql-v1_tiercap_bidfloor' WHERE edition_id = '22222222-2222-2222-2222-222222222222';
SELECT _assert_eq((public.get_edition_detail(:ts::uuid, '5:146') -> 'fmv' ->> 'basis_comparables'), 'true', 'editions arm: _tiercap_bidfloor is still held to comparables');
UPDATE public.fmv_snapshots SET algo_version = NULL WHERE edition_id = '22222222-2222-2222-2222-222222222222';
SELECT _assert_eq((public.get_edition_detail(:ts::uuid, '5:146') -> 'fmv' ->> 'basis_offer'), 'false', 'editions arm: a NULL algo_version is not basis_offer (never NULL)');

-- ── 8. platform 24-hour figures read the `sales` parent across a partition boundary (2026-12-23) ──
-- Top Shot sales: 3 hours ago (newer partition), 20 hours ago (older partition), 30 hours ago (outside 24 h).
INSERT INTO public.sales (collection_id, price_usd, sold_at) VALUES
  (:ts::uuid, 11, now() - interval '3 hours'),
  (:ts::uuid, 22, now() - interval '20 hours'),
  (:ts::uuid, 44, now() - interval '30 hours');
SELECT _assert_eq((SELECT count(*)::text FROM public.sales_newer), '1', 'fixture: one sale in the newer partition');
SELECT _assert_eq((SELECT count(*)::text FROM public.sales_older), '2', 'fixture: two sales in the older partition');
SELECT _assert_eq((SELECT x->>'sales_24h' FROM jsonb_array_elements(public.get_platform_stats()->'per_collection') x WHERE x->>'slug' = 'nba_top_shot'), '2', 'platform: Top Shot 24 h sales count both sides of the partition boundary, not the 30-hour-old sale');
SELECT _assert_eq(((SELECT x->>'volume_24h' FROM jsonb_array_elements(public.get_platform_stats()->'per_collection') x WHERE x->>'slug' = 'nba_top_shot'))::numeric::text, '33', 'platform: Top Shot 24 h volume = 11 + 22');
SELECT _assert_eq((public.get_platform_stats() ->> 'sales_24h'),
  (2 + (SELECT count(*) FROM public.pinnacle_sales WHERE sold_at > now() - interval '24h'))::text,
  'platform total 24 h sales = the two Top Shot sales + Pinnacle''s');
SELECT _assert(
  (SELECT regexp_replace(prosrc, '--[^\n]*', '', 'g') !~ '_20[0-9][0-9]' FROM pg_proc
    WHERE proname = 'get_platform_stats' AND pronamespace = 'public'::regnamespace),
  'get_platform_stats names no year partition');

SELECT '✓ pinnacle readers on the pin catalog: all assertions passed' AS result;

ROLLBACK;
