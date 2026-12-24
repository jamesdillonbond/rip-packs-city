-- audit_20261223_seven_more_functions_read_the_parent_table_not_the_2026_partition
--
-- WHY: `fmv_snapshots` is partitioned by year. From 2027-01-01 00:00 UTC (Thu Dec 31,
-- 4:00 PM PT) new snapshots land in `fmv_snapshots_2027`. Seven more functions named the
-- 2026 partition in their code and would have gone quiet with nothing failing (the first
-- four were moved by 20261224035138 earlier the same evening):
--
--   holdings_summary                 the per-wallet total behind seeded-wallet stats, the
--                                    weekly digest and the share card: every held edition
--                                    priced from its LAST 2026 snapshot, for good.
--   analytics_fmv_pipeline_health    admin FMV health: "0 editions" 48 hours into the year.
--   analytics_fmv_tier_pulse         the FMV Health card: empty a day into the year.
--   analytics_fmv_top_movers         movers board: empty a day in (and with no prior price
--                                    for any window that reaches back across New Year).
--   analytics_sets_detail / _directory / _series_overview
--                                    set pages in Analytics: every set unpriced a day in.
--
-- WHAT: each read names the parent `fmv_snapshots`. The six analytics functions already
-- carry a rolling time bound (24 or 48 hours, or the movers window), so the planner
-- removes the other years' partitions when the query starts.
-- holdings_summary's per-edition lookup had NO time bound, on purpose (an edition is
-- priced from its latest snapshot however old). It keeps that meaning and gains two
-- bounds that change no row: `computed_at >= '2026-01-01'` (the partition before that
-- date holds 0 rows; the literal is a floor on the data, not a year the code must be
-- edited for) and `computed_at <= now()` (0 future-dated rows). They let the planner
-- skip the partitions that cannot hold a row instead of probing each per held edition.
--
-- PROVEN on production before the apply:
--   · The 24-hour latest-per-edition read the six analytics functions share (8:25 PM PT):
--     named partition 22,801 buffers, parent 22,801 buffers, the same rows (31,024 and,
--     a minute later, 31,023). The plan shows "Subplans Removed: 1"; the 2027 partition
--     stays in the plan (the bound has no upper end) and costs 0 buffers while empty.
--   · The movers' prior-price window (7 to 8 days back), both forms in one statement:
--     29,762 editions each; "Subplans Removed: 2" on the parent.
--   · holdings_summary's per-edition lookup on a 5,974-moment wallet (8:05 PM PT): old
--     form 23,896 buffers, new form 23,897; 5,974 editions priced both ways, 0 differing.
--     fmv_snapshots_2025 holds 0 rows; fmv_snapshots_2026 holds 0 future-dated rows.
--   AFTER the apply each function was called once: tier pulse 39 rows over 18,516
--   editions, series overview 28 rows, set directory 50, movers 10, FMV pipeline health an
--   object; holdings_summary on a seeded wallet of several thousand moments returned a
--   total within 0.6 % of that wallet's stored figure in 2.1 s (63,137 buffers).
--
-- HOW IT WAS APPLIED: as an asserted in-place edit of each live function, the same way
-- as 20261224035138: the migration refused unless the live body's md5 was the one this
-- file was written against, swapped only the fragments that differ, and refused again
-- unless the result's md5 was the body below. Volatility, SECURITY DEFINER, settings,
-- owner and grants were compared before and after and must be unchanged. Rehearsed on a
-- local Postgres first: two planted one-character mistakes were each refused with all
-- seven functions unchanged. The statement that ran is stored under this migration's
-- name in supabase_migrations.schema_migrations (md5 of the stored statement
-- d16d6e4ef38f2c5a45ee8d27178c4a24, applied 2026-12-23 8:31 PM PT); it holds each replaced fragment
-- verbatim. The seven statements below are what the functions are now (md5 of each body,
-- as stored in pg_proc.prosrc, read back after the apply):
--
--   holdings_summary(p_wallet)                     c220c6e6362508e69d511a5fa12bf0ff  (was 8ff8831385be34ceadb1ae0e2010ca1d)
--   analytics_fmv_pipeline_health()                bf881bc9a75f37a4f6831c02dc2ad7fb  (was 238df298c522e022c1dee12538caaff6)
--   analytics_fmv_tier_pulse(p_collections)        6bbb46e6604af4703fdf76a243592782  (was 114e5d2a7de1150bb03a635538e61641)
--   analytics_fmv_top_movers(5 args)               07991e618201388f90c5d6e0f3ff951d  (was 3566c4be889ade9755a5c4c8f1ca48bf)
--   analytics_sets_detail(p_set_id)                f6f3440846916b1f7953693ecddb8c9c  (was 442287051fdd255aabf7e37129b72baa)
--   analytics_sets_directory(4 args)               914102a796c026bfdaa25fc90b0cefc5  (was 1d8b17726dae67d68fcec379a5c2706d)
--   analytics_sets_series_overview(p_collections)  7f04db95ebdd2532e4b37b3029f8affd  (was 108c40394e9ca875803bd05b26b0f051)
--
-- anon-exec: unchanged (holdings_summary) - CREATE OR REPLACE of an existing function; ACL preserved, verified anon=false, authenticated=false.
-- anon-exec: unchanged (analytics_fmv_pipeline_health) - CREATE OR REPLACE of an existing function; ACL preserved, verified anon=false, authenticated=false.
-- anon-exec: unchanged (analytics_fmv_tier_pulse) - CREATE OR REPLACE of an existing function; ACL preserved, verified anon=false, authenticated=false.
-- anon-exec: unchanged (analytics_fmv_top_movers) - CREATE OR REPLACE of an existing function; ACL preserved, verified anon=false, authenticated=false.
-- anon-exec: unchanged (analytics_sets_detail) - CREATE OR REPLACE of an existing function; ACL preserved, verified anon=false, authenticated=false.
-- anon-exec: unchanged (analytics_sets_directory) - CREATE OR REPLACE of an existing function; ACL preserved, verified anon=false, authenticated=false.
-- anon-exec: unchanged (analytics_sets_series_overview) - CREATE OR REPLACE of an existing function; ACL preserved, verified anon=false, authenticated=false.
--
-- Pinned: supabase/tests/holdings_summary.sql (section 7: an edition whose only snapshot
-- sits in the earlier partition is still priced) and
-- supabase/tests/analytics_fmv_tier_pulse.sql (claim 5: a snapshot inside the 24 hours in
-- the earlier partition counts). Guard for new migrations:
-- __tests__/migration-function-bodies-name-no-year-partition.test.ts.
--
-- REVERT: in each function put `fmv_snapshots_2026` back where the 2026-12-23 comment
-- sits and remove that comment (and holdings_summary's two computed_at bounds). The
-- exact prior text of every fragment is in the stored statement named above; for the
-- three functions with an earlier migration file the whole prior body is in:
--   holdings_summary                 20260806000200_audit_20260806_snapshot_holdings_summary_market_closed.sql
--   analytics_fmv_tier_pulse         20261020150000_audit_20261020_snapshot_panini_spliced_platform_stats_and_fmv_tier_pulse.sql
--   analytics_sets_series_overview   20261215174304_audit_20261215_analytics_sets_series_null_series_join.sql
-- (and re-point the two pin registrations at those files).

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
  resolved AS (
    SELECT
      c.slug,
      c.id AS collection_id,
      c.market_closed_at,
      COALESCE(e.tier::text, wmc.tier) AS resolved_tier,
      CASE
        -- June 6 (Wave 2): Pinnacle reads wmc.fmv_usd -- the per-render FMV
        -- denormalized hourly from pinnacle_catalog (Wave 1a).
        WHEN c.slug = 'disney_pinnacle' THEN wmc.fmv_usd
        ELSE uf.fmv_usd
      END AS resolved_fmv_usd,
      wmc.edition_key
    FROM wallet_moments_cache wmc
    JOIN collections c ON c.id = wmc.collection_id
    LEFT JOIN editions e ON e.external_id = wmc.edition_key
      AND e.collection_id = wmc.collection_id
      AND c.slug != 'disney_pinnacle'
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
      WHERE fs.edition_id = e.id
        AND fs.fmv_usd IS NOT NULL
        AND fs.computed_at >= '2026-01-01 00:00:00+00'::timestamptz
        AND fs.computed_at <= now()
      ORDER BY fs.computed_at DESC
      LIMIT 1
    ) uf ON true
    WHERE wmc.wallet_address = v_wallet
  ),
  per_coll_basics AS (
    SELECT
      slug,
      collection_id,
      MIN(market_closed_at) AS market_closed_at,
      COUNT(*) AS moment_count,
      COUNT(*) FILTER (WHERE edition_key IS NOT NULL) AS with_edition_key,
      COUNT(*) FILTER (WHERE resolved_fmv_usd IS NOT NULL) AS with_fmv,
      COUNT(*) FILTER (WHERE resolved_tier IS NOT NULL) AS with_tier,
      COALESCE(SUM(resolved_fmv_usd), 0) AS sum_fmv_usd
    FROM resolved GROUP BY slug, collection_id
  ),
  per_coll_tiers AS (
    SELECT
      slug,
      collection_id,
      jsonb_object_agg(resolved_tier, cnt) AS tier_breakdown
    FROM (
      SELECT slug, collection_id, resolved_tier, COUNT(*) AS cnt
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
    ) ORDER BY moment_count DESC),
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
      ORDER BY moment_count DESC LIMIT 1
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

CREATE OR REPLACE FUNCTION public.analytics_fmv_pipeline_health()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  result jsonb;
BEGIN
  WITH fmv_recent AS (
    SELECT
      CASE collection
        WHEN 'nba_top_shot' THEN 'topshot'
        WHEN 'nfl_all_day'  THEN 'allday'
        ELSE collection
      END AS coll,
      confidence::text AS confidence,
      fmv_usd,
      computed_at
    -- 2026-12-23: the parent table, not one year's partition by name. The time bound below
    -- removes every partition outside it when the query starts, so the cost is the same.
    FROM fmv_snapshots
    WHERE computed_at >= now() - interval '48 hours'
  ),
  per_collection AS (
    SELECT
      coll,
      jsonb_build_object(
        'editions_total',          COUNT(*),
        'high_confidence',         COUNT(*) FILTER (WHERE confidence = 'HIGH'),
        'medium_confidence',       COUNT(*) FILTER (WHERE confidence = 'MEDIUM'),
        'low_confidence',          COUNT(*) FILTER (WHERE confidence = 'LOW'),
        'ask_only',                COUNT(*) FILTER (WHERE confidence = 'ASK_ONLY'),
        -- Trustworthy total: exclude ASK_ONLY since those are polluted by farming asks
        'reliable_total_fmv_usd',  COALESCE(ROUND(SUM(fmv_usd) FILTER (WHERE confidence != 'ASK_ONLY')::numeric, 0), 0),
        'reliable_avg_fmv_usd',    COALESCE(ROUND(AVG(fmv_usd) FILTER (WHERE confidence != 'ASK_ONLY')::numeric, 2), 0),
        'last_refresh',            MAX(computed_at),
        'minutes_since_refresh',   EXTRACT(EPOCH FROM (now() - MAX(computed_at)))::int / 60
      ) AS stats
    FROM fmv_recent
    GROUP BY coll
  )
  SELECT jsonb_build_object(
    'collections', COALESCE(jsonb_object_agg(coll, stats), '{}'::jsonb),
    'as_of', now(),
    'note', 'ASK_ONLY confidence FMVs excluded from totals — they are polluted by listing-reward farming asks ($100K+ asks against editions with no sales data).'
  )
  INTO result
  FROM per_collection;

  RETURN result;
END;
$function$;

CREATE OR REPLACE FUNCTION public.analytics_fmv_tier_pulse(p_collections text[] DEFAULT NULL::text[])
 RETURNS TABLE(collection text, tier text, edition_count bigint, total_fmv_usd numeric, avg_fmv_usd numeric, median_fmv_usd numeric, high_conf_count bigint, low_conf_count bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  RETURN QUERY
  WITH latest_fmv AS (
    SELECT DISTINCT ON (s.edition_id)
      s.edition_id,
      s.fmv_usd,
      s.confidence::text AS confidence,
      (CASE c.slug
        WHEN 'nba_top_shot'    THEN 'topshot'
        WHEN 'nfl_all_day'     THEN 'allday'
        WHEN 'laliga_golazos'  THEN 'golazos'
        WHEN 'ufc_strike'      THEN 'ufc'
        ELSE c.slug::text
      END)::text AS coll
    -- 2026-12-23: the parent table, not one year's partition by name. The time bound below
    -- removes every partition outside it when the query starts, so the cost is the same.
    FROM fmv_snapshots s
    JOIN collections c ON c.id = s.collection_id
    WHERE s.computed_at >= now() - interval '24 hours'
      AND s.confidence != 'ASK_ONLY'
      AND c.is_active = true
      AND c.slug <> 'disney_pinnacle'
      AND c.slug <> 'panini_blockchain'  -- #64: the /analytics/fmv board has no Panini key
    ORDER BY s.edition_id, s.computed_at DESC
  ),
  -- 2026-09-28: Pinnacle's FMV lives on pinnacle_catalog (one row per pin) and
  -- is never written to fmv_snapshots (measured: 0 rows), so the FMV Health
  -- card read "No FMV coverage yet." for a collection with 1,580 priced pins.
  -- Same filters as the arm above: computed in the last 24 h, not ASK_ONLY, has
  -- a price. Pinnacle has no rarity tier; the pin's variant stands in for it.
  pinnacle_fmv AS (
    SELECT
      pc.fmv_usd,
      pc.fmv_confidence::text AS confidence,
      'pinnacle'::text AS coll,
      pc.variant AS pin_tier
    FROM pinnacle_catalog pc
    WHERE pc.fmv_computed_at >= now() - interval '24 hours'
      AND pc.fmv_usd IS NOT NULL
      AND pc.fmv_confidence::text <> 'ASK_ONLY'
  ),
  unioned AS (
    SELECT f.coll, COALESCE(e.tier::text, 'UNKNOWN') AS t, f.fmv_usd, f.confidence
    FROM latest_fmv f
    LEFT JOIN editions e ON e.id = f.edition_id
    UNION ALL
    SELECT p.coll, COALESCE(p.pin_tier, 'UNKNOWN') AS t, p.fmv_usd, p.confidence
    FROM pinnacle_fmv p
  )
  SELECT
    u.coll AS collection,
    u.t AS tier,
    COUNT(*)::bigint                                                                AS edition_count,
    COALESCE(ROUND(SUM(u.fmv_usd)::numeric, 0), 0)                                  AS total_fmv_usd,
    COALESCE(ROUND(AVG(u.fmv_usd)::numeric, 2), 0)                                  AS avg_fmv_usd,
    COALESCE(ROUND(PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY u.fmv_usd)::numeric, 2), 0) AS median_fmv_usd,
    COUNT(*) FILTER (WHERE u.confidence = 'HIGH')::bigint                           AS high_conf_count,
    COUNT(*) FILTER (WHERE u.confidence = 'LOW')::bigint                            AS low_conf_count
  FROM unioned u
  WHERE (p_collections IS NULL OR u.coll = ANY(p_collections))
  GROUP BY u.coll, u.t
  ORDER BY total_fmv_usd DESC;
END;
$function$;

CREATE OR REPLACE FUNCTION public.analytics_fmv_top_movers(p_collections text[] DEFAULT NULL::text[], p_window_days integer DEFAULT 7, p_direction text DEFAULT 'gainers'::text, p_min_fmv numeric DEFAULT 5, p_limit integer DEFAULT 25)
 RETURNS TABLE(rank integer, collection text, edition_id text, player_name text, set_name text, current_fmv_usd numeric, prior_fmv_usd numeric, change_usd numeric, change_pct numeric, current_confidence text, prior_confidence text, sales_count_7d integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  RETURN QUERY
  WITH current_fmv AS (
    -- Latest non-ASK_ONLY FMV per edition
    SELECT DISTINCT ON (s.edition_id)
      s.edition_id,
      s.fmv_usd,
      s.confidence::text AS confidence,
      s.sales_count_7d,
      s.computed_at,
      CASE s.collection
        WHEN 'nba_top_shot' THEN 'topshot'
        WHEN 'nfl_all_day'  THEN 'allday'
        ELSE s.collection
      END AS coll
    -- 2026-12-23: the parent table, not one year's partition by name. The time bound below
    -- removes every partition outside it when the query starts, so the cost is the same.
    FROM fmv_snapshots s
    WHERE s.computed_at >= now() - interval '24 hours'
      AND s.confidence != 'ASK_ONLY'
      AND s.fmv_usd >= p_min_fmv
    ORDER BY s.edition_id, s.computed_at DESC
  ),
  prior_fmv AS (
    -- FMV from approx N days ago, same constraints
    SELECT DISTINCT ON (s.edition_id)
      s.edition_id,
      s.fmv_usd                AS prior_fmv,
      s.confidence::text       AS prior_confidence
    -- 2026-12-23: the parent here too. Named by year, a window that reaches back across
    -- New Year found no prior price and the board came back empty for its first days.
    FROM fmv_snapshots s
    WHERE s.computed_at >= now() - ((p_window_days + 1) || ' days')::interval
      AND s.computed_at <  now() - ((p_window_days)     || ' days')::interval
      AND s.confidence != 'ASK_ONLY'
    ORDER BY s.edition_id, s.computed_at DESC
  )
  SELECT
    ROW_NUMBER() OVER (
      ORDER BY
        CASE WHEN p_direction = 'gainers'
             THEN ((c.fmv_usd - p.prior_fmv) / NULLIF(p.prior_fmv, 0))
             ELSE -((c.fmv_usd - p.prior_fmv) / NULLIF(p.prior_fmv, 0))
        END DESC
    )::int AS rank,
    c.coll                                                              AS collection,
    c.edition_id::text                                                  AS edition_id,
    pl.name::text                                                       AS player_name,
    st.name::text                                                       AS set_name,
    ROUND(c.fmv_usd::numeric, 2)                                        AS current_fmv_usd,
    ROUND(p.prior_fmv::numeric, 2)                                      AS prior_fmv_usd,
    ROUND((c.fmv_usd - p.prior_fmv)::numeric, 2)                        AS change_usd,
    ROUND(((c.fmv_usd - p.prior_fmv) / NULLIF(p.prior_fmv, 0) * 100)::numeric, 1) AS change_pct,
    c.confidence                                                        AS current_confidence,
    p.prior_confidence,
    c.sales_count_7d
  FROM current_fmv c
  JOIN prior_fmv   p  ON p.edition_id = c.edition_id
  LEFT JOIN editions e ON e.id = c.edition_id
  LEFT JOIN players  pl ON pl.id = e.player_id
  LEFT JOIN sets     st ON st.id = e.set_id
  WHERE (p_collections IS NULL OR c.coll = ANY(p_collections))
    AND p.prior_fmv > 0
    AND ABS((c.fmv_usd - p.prior_fmv) / NULLIF(p.prior_fmv, 0)) >= 0.05  -- minimum 5% change
  ORDER BY rank
  LIMIT p_limit;
END;
$function$;

CREATE OR REPLACE FUNCTION public.analytics_sets_detail(p_set_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  result    jsonb;
  set_meta  jsonb;
  edition_rows jsonb;
BEGIN
  -- Set metadata
  SELECT jsonb_build_object(
    'set_id',          s.id,
    'set_external_id', s.external_id::text,
    'set_name',        s.name::text,
    'series',          s.series,
    'tier',            s.tier::text,
    'collection',      (CASE c.slug
                         WHEN 'nba_top_shot'   THEN 'topshot'
                         WHEN 'nfl_all_day'    THEN 'allday'
                         WHEN 'laliga_golazos' THEN 'golazos'
                         WHEN 'ufc_strike'     THEN 'ufc'
                         ELSE c.slug
                       END)
  )
  INTO set_meta
  FROM sets s
  JOIN collections c ON c.id = s.collection_id
  WHERE s.id = p_set_id;

  IF set_meta IS NULL THEN
    RAISE EXCEPTION 'Set % not found', p_set_id;
  END IF;

  -- Edition list for the set
  SELECT jsonb_agg(jsonb_build_object(
    'edition_id',         e.id::text,
    'edition_external_id', e.external_id::text,
    'name',               e.name::text,
    'tier',               e.tier::text,
    'circulation_count',  e.circulation_count,
    'series',             e.series,
    'play_type',          e.play_type::text,
    'thumbnail_url',      e.thumbnail_url,
    'first_minted_at',    e.first_minted_at,
    'fmv_usd',            f.fmv_usd,
    'fmv_confidence',     f.confidence
  ) ORDER BY f.fmv_usd DESC NULLS LAST, e.name)
  INTO edition_rows
  FROM editions e
  LEFT JOIN (
    SELECT DISTINCT ON (s.edition_id)
      s.edition_id, s.fmv_usd, s.confidence::text AS confidence
    -- 2026-12-23: the parent table, not one year's partition by name. The time bound below
    -- removes every partition outside it when the query starts, so the cost is the same.
    FROM fmv_snapshots s
    WHERE s.computed_at >= now() - interval '24 hours'
      AND s.confidence != 'ASK_ONLY'
    ORDER BY s.edition_id, s.computed_at DESC
  ) f ON f.edition_id = e.id
  WHERE e.set_id = p_set_id;

  result := set_meta || jsonb_build_object(
    'editions', COALESCE(edition_rows, '[]'::jsonb),
    'as_of',    now()
  );

  RETURN result;
END;
$function$;

CREATE OR REPLACE FUNCTION public.analytics_sets_directory(p_collections text[] DEFAULT NULL::text[], p_sort text DEFAULT 'value_desc'::text, p_min_coverage integer DEFAULT 0, p_limit integer DEFAULT 50)
 RETURNS TABLE(collection text, set_id uuid, set_external_id text, set_name text, series smallint, edition_count bigint, edition_count_with_fmv bigint, coverage_pct numeric, median_fmv_usd numeric, total_fmv_usd numeric, total_fmv_robust_usd numeric, avg_fmv_usd numeric, max_edition_fmv_usd numeric, outlier_flag boolean, earliest_minted_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  RETURN QUERY
  WITH latest_fmv AS (
    SELECT DISTINCT ON (s.edition_id)
      s.edition_id, s.fmv_usd, s.confidence::text AS confidence
    -- 2026-12-23: the parent table, not one year's partition by name. The time bound below
    -- removes every partition outside it when the query starts, so the cost is the same.
    FROM fmv_snapshots s
    WHERE s.computed_at >= now() - interval '24 hours'
      AND s.confidence != 'ASK_ONLY'
    ORDER BY s.edition_id, s.computed_at DESC
  ),
  normalized AS (
    SELECT
      (CASE c.slug
        WHEN 'nba_top_shot'   THEN 'topshot'
        WHEN 'nfl_all_day'    THEN 'allday'
        WHEN 'laliga_golazos' THEN 'golazos'
        WHEN 'ufc_strike'     THEN 'ufc'
        ELSE c.slug
      END)::text                          AS x_coll,
      s.id                                AS x_sid,
      s.external_id::text                 AS x_eid,
      s.name::text                        AS x_name,
      s.series                            AS x_series,
      e.id                                AS x_edition_id,
      f.fmv_usd                           AS x_fmv,
      e.first_minted_at                   AS x_minted
    FROM sets s
    JOIN collections c ON c.id = s.collection_id
    LEFT JOIN editions e ON e.set_id = s.id
    LEFT JOIN latest_fmv f ON f.edition_id = e.id
    WHERE (p_collections IS NULL OR
           (CASE c.slug
             WHEN 'nba_top_shot'   THEN 'topshot'
             WHEN 'nfl_all_day'    THEN 'allday'
             WHEN 'laliga_golazos' THEN 'golazos'
             WHEN 'ufc_strike'     THEN 'ufc'
             ELSE c.slug
           END)::text = ANY(p_collections))
  ),
  -- Pre-round the median to match the original's rounding behavior in LEAST() comparisons
  set_medians AS (
    SELECT 
      x_sid, 
      ROUND(PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY x_fmv)::numeric, 2) AS median
    FROM normalized 
    WHERE x_fmv IS NOT NULL
    GROUP BY x_sid
  ),
  set_aggs AS (
    SELECT
      n.x_coll,
      n.x_sid,
      n.x_eid,
      n.x_name,
      n.x_series,
      COUNT(DISTINCT n.x_edition_id)::bigint                                                       AS x_edition_count,
      COUNT(DISTINCT n.x_edition_id) FILTER (WHERE n.x_fmv IS NOT NULL)::bigint                    AS x_with_fmv,
      MAX(sm.median)                                                                               AS x_median,
      ROUND(SUM(n.x_fmv)::numeric, 2)                                                              AS x_total,
      ROUND(
        SUM(
          CASE 
            WHEN n.x_fmv IS NULL THEN 0
            WHEN sm.median IS NULL OR sm.median = 0 THEN n.x_fmv
            ELSE LEAST(n.x_fmv, sm.median * 20)
          END
        )::numeric, 2
      )                                                                                            AS x_total_robust,
      ROUND(AVG(n.x_fmv)::numeric, 2)                                                              AS x_avg,
      ROUND(MAX(n.x_fmv)::numeric, 2)                                                              AS x_max,
      MIN(n.x_minted)                                                                              AS x_earliest_minted
    FROM normalized n
    LEFT JOIN set_medians sm ON sm.x_sid = n.x_sid
    GROUP BY n.x_coll, n.x_sid, n.x_eid, n.x_name, n.x_series
  )
  SELECT
    sa.x_coll                AS collection,
    sa.x_sid                 AS set_id,
    sa.x_eid                 AS set_external_id,
    sa.x_name                AS set_name,
    sa.x_series              AS series,
    sa.x_edition_count       AS edition_count,
    sa.x_with_fmv            AS edition_count_with_fmv,
    ROUND(100.0 * sa.x_with_fmv / NULLIF(sa.x_edition_count, 0), 1) AS coverage_pct,
    sa.x_median              AS median_fmv_usd,
    sa.x_total               AS total_fmv_usd,
    sa.x_total_robust        AS total_fmv_robust_usd,
    sa.x_avg                 AS avg_fmv_usd,
    sa.x_max                 AS max_edition_fmv_usd,
    (sa.x_median IS NOT NULL AND sa.x_median > 0 AND sa.x_max > sa.x_median * 20) AS outlier_flag,
    sa.x_earliest_minted     AS earliest_minted_at
  FROM set_aggs sa
  WHERE (p_min_coverage = 0 OR
         (100.0 * sa.x_with_fmv / NULLIF(sa.x_edition_count, 0)) >= p_min_coverage)
  ORDER BY
    CASE WHEN p_sort = 'value_desc'      THEN sa.x_total_robust END DESC NULLS LAST,
    CASE WHEN p_sort = 'value_asc'       THEN sa.x_total_robust END ASC  NULLS LAST,
    CASE WHEN p_sort = 'name_asc'        THEN sa.x_name END               ASC,
    CASE WHEN p_sort = 'newest'          THEN sa.x_earliest_minted END    DESC NULLS LAST,
    CASE WHEN p_sort = 'completion_desc' THEN
      (100.0 * sa.x_with_fmv / NULLIF(sa.x_edition_count, 0))
    END DESC NULLS LAST
  LIMIT p_limit;
END;
$function$;

CREATE OR REPLACE FUNCTION public.analytics_sets_series_overview(p_collections text[] DEFAULT NULL::text[])
 RETURNS TABLE(collection text, series smallint, series_label text, set_count bigint, edition_count bigint, edition_count_with_fmv bigint, median_edition_fmv numeric, total_series_fmv_robust numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  RETURN QUERY
  WITH latest_fmv AS (
    SELECT DISTINCT ON (s.edition_id)
      s.edition_id, s.fmv_usd
    -- 2026-12-23: the parent table, not one year's partition by name. The time bound below
    -- removes every partition outside it when the query starts, so the cost is the same.
    FROM fmv_snapshots s
    WHERE s.computed_at >= now() - interval '24 hours'
      AND s.confidence != 'ASK_ONLY'
    ORDER BY s.edition_id, s.computed_at DESC
  ),
  normalized AS (
    SELECT
      (CASE c.slug
        WHEN 'nba_top_shot'   THEN 'topshot'
        WHEN 'nfl_all_day'    THEN 'allday'
        WHEN 'laliga_golazos' THEN 'golazos'
        WHEN 'ufc_strike'     THEN 'ufc'
        ELSE c.slug
      END)::text                          AS x_coll,
      e.series                            AS x_series,
      s.id                                AS x_sid,
      e.id                                AS x_eid,
      f.fmv_usd                           AS x_fmv
    FROM sets s
    JOIN collections c ON c.id = s.collection_id
    JOIN editions e ON e.set_id = s.id
    LEFT JOIN latest_fmv f ON f.edition_id = e.id
    WHERE (p_collections IS NULL OR
           (CASE c.slug
             WHEN 'nba_top_shot'   THEN 'topshot'
             WHEN 'nfl_all_day'    THEN 'allday'
             WHEN 'laliga_golazos' THEN 'golazos'
             WHEN 'ufc_strike'     THEN 'ufc'
             ELSE c.slug
           END)::text = ANY(p_collections))
  ),
  per_series_median AS (
    SELECT
      x_coll, x_series,
      ROUND(PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY x_fmv)::numeric, 2) AS median_fmv
    FROM normalized
    GROUP BY x_coll, x_series
  )
  SELECT
    n.x_coll                              AS collection,
    n.x_series                            AS series,
    -- Canonical Top Shot series labels for the on-chain UInt32 values.
    -- series=1 is anomalous (likely UUID-edition ingestion artifacts) and labeled to reflect that.
    CASE
      WHEN n.x_coll = 'topshot' THEN
        CASE n.x_series
          WHEN 0 THEN 'Series 1'
          WHEN 1 THEN 'Misc / Unmapped'
          WHEN 2 THEN 'Series 2'
          WHEN 3 THEN 'Summer 2021'
          WHEN 4 THEN 'Series 3'
          WHEN 5 THEN 'Series 4'
          WHEN 6 THEN 'Series 2023-24'
          WHEN 7 THEN 'Series 2024-25'
          WHEN 8 THEN 'Series 2025-26'
          WHEN 9 THEN 'Series 2026-27'
          ELSE 'Series ' || n.x_series::text
        END
      -- NFL All Day (2026-11-24): the contract's own series names (AllDay.getSeriesData),
      -- mirrored by series_display_label() and ALLDAY_SERIES_DISPLAY in lib/series-label.ts.
      WHEN n.x_coll = 'allday' THEN
        CASE n.x_series
          WHEN 1 THEN 'Series 1'
          WHEN 2 THEN 'Historical'
          WHEN 3 THEN 'Series 2'
          WHEN 4 THEN 'Historical 2'
          WHEN 5 THEN '2023 Season'
          WHEN 6 THEN 'Historical (2024 Release)'
          WHEN 7 THEN '2024 Season'
          WHEN 8 THEN 'Historical (2025 Release)'
          WHEN 9 THEN '2025 Season'
          WHEN 10 THEN 'Historical (2026 Release)'
          ELSE 'Series ' || COALESCE(n.x_series::text, '?')
        END
      ELSE 'Series ' || COALESCE(n.x_series::text, '?')
    END                                   AS series_label,
    COUNT(DISTINCT n.x_sid)::bigint       AS set_count,
    COUNT(DISTINCT n.x_eid)::bigint       AS edition_count,
    COUNT(DISTINCT n.x_eid) FILTER (WHERE n.x_fmv IS NOT NULL)::bigint AS edition_count_with_fmv,
    psm.median_fmv                        AS median_edition_fmv,
    ROUND(SUM(CASE WHEN n.x_fmv IS NOT NULL THEN LEAST(n.x_fmv, psm.median_fmv * 20) END)::numeric, 2)
                                          AS total_series_fmv_robust
  FROM normalized n
  LEFT JOIN per_series_median psm
         ON psm.x_coll = n.x_coll AND psm.x_series IS NOT DISTINCT FROM n.x_series
  GROUP BY n.x_coll, n.x_series, psm.median_fmv
  ORDER BY n.x_coll, n.x_series;
END;
$function$;
