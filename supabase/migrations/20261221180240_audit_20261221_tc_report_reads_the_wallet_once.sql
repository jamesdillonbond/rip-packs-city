-- audit_20261221_tc_report_reads_the_wallet_once
-- anon-exec: get_wallet_tc_report — pre-existing hardened ACL (service_role only, 20260731213000); CREATE OR REPLACE preserves it; body change only.
-- anon-exec: get_wallet_squeeze_exposure — pre-existing hardened ACL (service_role only); CREATE OR REPLACE preserves it; body change only.
SET LOCAL lock_timeout = '5s';
--
-- WHY (measured 2026-12-21 ~9:55–10:02 AM PT, Claude Code cloud): /api/public/insights/tc-report logged
-- "[public/insights/tc-report] code=timeout … get_wallet_tc_report read exceeded 8000ms" for 19 visitors in 48 h
-- (5 → 7 → 19 across the 12-20 / 12-21 filings; inbox 2026-12-21T0735Z item 2). pg_stat_statements: 549 PostgREST
-- calls, mean 1,190 ms, max 25,318 ms, 35,290 buffers/call. On 0x548315dd4b74e218 (30,642 Top Shot moments) the
-- report touched 88,642 buffers warm (490 ms), and the nested squeeze call alone took 25.6 s COLD during the
-- 10 AM PT IO spell (9,068 reads at ~2.8 ms each). Cold reads are what cross the 8 s bound, so the lever is
-- BLOCKS TOUCHED, not the bound.
-- Cause: every section re-read the same wallet. Rollup (16.8k buffers), WNBA, top sets (27.7k) and the nested
-- get_wallet_squeeze_exposure (25k) each ran their own scan of wallet_moments_cache plus a hash of every Top
-- Shot edition; the rookie section ran its join twice.
--
-- WHAT:
--   1. `_ts_squeeze_ctes_sql()` returns the squeeze query's CTE tail (ts_joined → holdings → buckets → squeeze)
--      as TEXT, over a relation `agg` (collection_id, edition_key, held, fmv_total, fmv_covered). It is the ONE
--      copy of the squeeze logic: both functions below splice it in, so tc-report's squeeze section and
--      /insights/squeeze-check cannot drift apart.
--   2. get_wallet_squeeze_exposure: `agg` = the wallet's Top Shot rows grouped per edition key (one index-only
--      scan), then the fragment. editions / badge_editions are joined once per KEY instead of once per moment.
--   3. get_wallet_tc_report: ONE statement builds `agg` over all collections and derives the rollup, squeeze,
--      WNBA and top-sets sections from it. Run through EXECUTE … USING, so each call is planned with the real
--      wallet (the 12-09 squeeze fix, 20261209192019, for the same generic-plan reason). The rookie section is
--      driven from the cohort's editions (it needs serials) and now runs once; acquisitions is unchanged.
--   Output is identical: old vs new jsonb compared equal (computed_at removed) on 0x548315dd4b74e218 (30,642 TS
--   moments), 0x8bc1c0249e2ebb3e (28,506; 1 WNBA set), 0xbd94cade097e50ac (16,257; 2 WNBA sets) and an empty
--   wallet (0x0000000000000001; squeeze total_moments NULL, which the routes read as "not indexed"), in a
--   rolled-back transaction before this file was applied.
--
-- VERIFY: pg_stat_statements buffers/call for the PostgREST get_wallet_tc_report call (35,290 before) and
--   get_wallet_squeeze_exposure (77,018 before); Vercel "[public/insights/tc-report] code=timeout" count over
--   the next 48 h (19 in the 48 h before). Falsifier: buffers/call not lower → revert.
--
-- REVERT: re-apply the bodies of get_wallet_tc_report from 20261018190205 and get_wallet_squeeze_exposure from
--   20261209192151 (both unchanged since), then DROP FUNCTION public._ts_squeeze_ctes_sql();

CREATE OR REPLACE FUNCTION public._ts_squeeze_ctes_sql()
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
SELECT $frag$
  ts_joined AS MATERIALIZED (
    SELECT
      a.edition_key, a.held, a.fmv_total, a.fmv_covered,
      e.id AS edition_id, e.set_id,
      e.player_name, e.set_name, e.tier::text AS tier,
      e.circulation_count AS e_circulation,
      be.locked, be.burned, be.circulation_count AS be_circulation
    FROM agg a
    LEFT JOIN editions e
      ON e.external_id::text = a.edition_key
     AND e.collection_id = a.collection_id
    LEFT JOIN badge_editions be
      ON be.external_id = a.edition_key
     AND be.collection_id = a.collection_id
    WHERE a.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
  ),
  holdings AS (
    SELECT
      edition_key,
      SUM(held)        AS held,
      SUM(fmv_total)   AS fmv_total,
      SUM(fmv_covered) AS fmv_covered,
      MAX(player_name) AS player_name,
      MAX(set_name)    AS set_name,
      MAX(tier)        AS tier,
      MAX(e_circulation) AS circulation,
      MAX(locked)      AS locked,
      MAX(burned)      AS burned,
      MAX(
        CASE WHEN COALESCE(e_circulation, be_circulation, 0) > 0
          THEN ROUND(
            100.0 * (COALESCE(locked, 0) + COALESCE(burned, 0))
            / COALESCE(e_circulation, be_circulation)::numeric, 1
          )
        END
      ) AS squeeze_pct
    FROM ts_joined
    GROUP BY edition_key
  ),
  bucket_summary AS (
    SELECT
      jsonb_build_object(
        'liquid', jsonb_build_object(
          'editions', COUNT(*) FILTER (WHERE squeeze_pct IS NULL OR squeeze_pct < 25),
          'moments',  COALESCE(SUM(held) FILTER (WHERE squeeze_pct IS NULL OR squeeze_pct < 25), 0),
          'fmv_usd',  ROUND(COALESCE(SUM(fmv_total) FILTER (WHERE squeeze_pct IS NULL OR squeeze_pct < 25), 0), 2)
        ),
        'moderate', jsonb_build_object(
          'editions', COUNT(*) FILTER (WHERE squeeze_pct >= 25 AND squeeze_pct < 50),
          'moments',  COALESCE(SUM(held) FILTER (WHERE squeeze_pct >= 25 AND squeeze_pct < 50), 0),
          'fmv_usd',  ROUND(COALESCE(SUM(fmv_total) FILTER (WHERE squeeze_pct >= 25 AND squeeze_pct < 50), 0), 2)
        ),
        'squeezed', jsonb_build_object(
          'editions', COUNT(*) FILTER (WHERE squeeze_pct >= 50 AND squeeze_pct < 75),
          'moments',  COALESCE(SUM(held) FILTER (WHERE squeeze_pct >= 50 AND squeeze_pct < 75), 0),
          'fmv_usd',  ROUND(COALESCE(SUM(fmv_total) FILTER (WHERE squeeze_pct >= 50 AND squeeze_pct < 75), 0), 2)
        ),
        'extreme', jsonb_build_object(
          'editions', COUNT(*) FILTER (WHERE squeeze_pct >= 75),
          'moments',  COALESCE(SUM(held) FILTER (WHERE squeeze_pct >= 75), 0),
          'fmv_usd',  ROUND(COALESCE(SUM(fmv_total) FILTER (WHERE squeeze_pct >= 75), 0), 2)
        )
      ) AS buckets,
      SUM(held) AS total_moments,
      COUNT(*) AS total_editions,
      ROUND(COALESCE(SUM(fmv_total), 0), 2) AS total_fmv_usd,
      SUM(fmv_covered) AS moments_with_fmv,
      COUNT(*) FILTER (WHERE squeeze_pct IS NOT NULL) AS editions_with_badge_coverage
    FROM holdings
  ),
  top_squeezed AS (
    SELECT COALESCE(jsonb_agg(row ORDER BY squeeze_pct DESC, held DESC, edition_key), '[]'::jsonb) AS rows
    FROM (
      SELECT
        squeeze_pct,
        held,
        edition_key,
        jsonb_build_object(
          'player_name', player_name,
          'set_name',    set_name,
          'tier',        tier,
          'edition_key', edition_key,
          'circulation', circulation,
          'locked',      locked,
          'burned',      burned,
          'squeeze_pct', squeeze_pct,
          'held',        held,
          'fmv_usd',     ROUND(fmv_total, 2)
        ) AS row
      FROM holdings
      WHERE squeeze_pct IS NOT NULL
      ORDER BY squeeze_pct DESC, held DESC, edition_key
      LIMIT 10
    ) sub
  ),
  squeeze AS (
    SELECT jsonb_build_object(
      'wallet',                       LOWER($1),
      'collection',                   'nba_top_shot',
      'total_moments',                bs.total_moments,
      'total_editions',               bs.total_editions,
      'total_fmv_usd',                bs.total_fmv_usd,
      'moments_with_fmv',             bs.moments_with_fmv,
      'editions_with_badge_coverage', bs.editions_with_badge_coverage,
      'buckets',                      bs.buckets,
      'top_squeezed',                 ts.rows,
      'computed_at',                  NOW()
    ) AS j
    FROM bucket_summary bs CROSS JOIN top_squeezed ts
  )
$frag$
$function$;

REVOKE EXECUTE ON FUNCTION public._ts_squeeze_ctes_sql() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_wallet_squeeze_exposure(p_wallet text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_out jsonb;
BEGIN
  -- One index-only pass over the wallet's Top Shot rows, grouped per edition key; the shared fragment
  -- (_ts_squeeze_ctes_sql, also read by get_wallet_tc_report) joins editions + badge_editions once per KEY
  -- and builds the buckets. Planned per call (EXECUTE … USING) so the wallet's real size picks the joins.
  EXECUTE
    'WITH agg AS MATERIALIZED (
       SELECT w.collection_id, w.edition_key,
              COUNT(*) AS held,
              SUM(COALESCE(w.fmv_usd, 0)) AS fmv_total,
              COUNT(*) FILTER (WHERE w.fmv_usd IS NOT NULL) AS fmv_covered
       FROM wallet_moments_cache w
       WHERE w.wallet_address = LOWER($1)
         AND w.collection_id = ''95f28a17-224a-4025-96ad-adf8a4c63bfd''
       GROUP BY w.collection_id, w.edition_key
     ),'
    || public._ts_squeeze_ctes_sql()
    || ' SELECT j FROM squeeze'
  INTO v_out USING p_wallet;
  RETURN v_out;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_wallet_tc_report(p_wallet text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  -- As APPLIED this line read LOWER(p_wallet) (live ~10 min); corrected to the hex idiom by 20261221181540.
  v_wallet text := CASE WHEN p_wallet ~* '^0x' THEN lower(p_wallet) ELSE p_wallet END;
  v_main jsonb;
  v_rookie jsonb;
  v_acquisitions jsonb;
BEGIN
  -- ── Sections 1, 3, 4 and the squeeze: ONE pass over the wallet's cache rows ─────────────────────────
  -- 2026-12-21: each section used to re-read the wallet (rollup, WNBA, top sets and the nested
  -- get_wallet_squeeze_exposure call: four index scans, ~100k buffers for a 30k-moment wallet). `agg` reads
  -- it once, grouped per (collection, edition key); `ts_joined` (from the shared squeeze fragment) joins
  -- editions + badge_editions once per Top Shot key, and every section aggregates from those two.
  EXECUTE
    'WITH agg AS MATERIALIZED (
       SELECT w.collection_id, w.edition_key,
              COUNT(*) AS held,
              SUM(COALESCE(w.fmv_usd, 0)) AS fmv_total,
              COUNT(*) FILTER (WHERE w.fmv_usd IS NOT NULL) AS fmv_covered
       FROM wallet_moments_cache w
       WHERE w.wallet_address = $1
       GROUP BY w.collection_id, w.edition_key
     ),'
    || public._ts_squeeze_ctes_sql()
    || $q$,
     rollup AS (
       SELECT c.slug,
              SUM(a.held) AS moments,
              COUNT(DISTINCT a.edition_key) AS editions,
              ROUND(SUM(a.fmv_total)::numeric, 2) AS approx_fmv_usd
       FROM agg a
       JOIN collections c ON c.id = a.collection_id
       GROUP BY c.slug
     ),
     by_set AS (
       SELECT set_id, COUNT(DISTINCT edition_id) AS owned_eds, SUM(held) AS total_moments
       FROM ts_joined
       WHERE edition_id IS NOT NULL AND set_id IS NOT NULL
       GROUP BY set_id
     ),
     -- Section 3: WNBA coverage (the LATEST Top Shot series with WNBA sets; derived, so it advances by itself)
     wnba_series AS (
       SELECT max(s.series) AS n
       FROM sets s
       WHERE s.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
         AND s.name ILIKE '%wnba%'
     ),
     wnba_sets AS (
       SELECT s.id, s.name AS set_name, COUNT(DISTINCT e.id) AS set_total_eds
       FROM sets s
       JOIN editions e ON e.set_id = s.id
       WHERE s.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
         AND s.series = (SELECT n FROM wnba_series)
         AND s.name ILIKE '%wnba%'
       GROUP BY s.id, s.name
     ),
     wallet_wnba AS (
       SELECT b.set_id, b.owned_eds
       FROM by_set b
       JOIN sets s ON s.id = b.set_id
       WHERE s.series = (SELECT n FROM wnba_series)
         AND s.name ILIKE '%wnba%'
     ),
     -- Section 4: top 5 most-held Top Shot sets with completion (carries the series: "Base Set" ×4)
     wallet_set_holdings AS (
       SELECT s.id AS set_id, s.name AS set_name, s.series AS series, b.owned_eds, b.total_moments
       FROM by_set b
       JOIN sets s ON s.id = b.set_id
       ORDER BY b.total_moments DESC
       LIMIT 5
     ),
     set_totals AS (
       SELECT e.set_id AS id, COUNT(DISTINCT e.id) AS set_total
       FROM editions e
       WHERE e.set_id IN (SELECT set_id FROM wallet_set_holdings)
       GROUP BY e.set_id
     )
     SELECT jsonb_build_object(
       'cross_collection', (
         SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'slug', slug,
           'moments', moments,
           'editions', editions,
           'approx_fmv_usd', approx_fmv_usd
         ) ORDER BY moments DESC), '[]'::jsonb)
         FROM rollup
       ),
       'squeeze', (SELECT j FROM squeeze),
       'wnba_coverage', jsonb_build_object(
         'series',      (SELECT n FROM wnba_series),
         'series_label', public.series_display_label('95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid, (SELECT n FROM wnba_series)::int),
         'sets_total',  (SELECT COUNT(*) FROM wnba_sets),
         'sets_touched', (SELECT COUNT(*) FROM wallet_wnba),
         'editions_in_cohort_total', (SELECT SUM(set_total_eds) FROM wnba_sets),
         'editions_owned',           (SELECT COALESCE(SUM(owned_eds), 0) FROM wallet_wnba),
         'per_set', (
           SELECT COALESCE(jsonb_agg(jsonb_build_object(
             'set_name', ws.set_name,
             'set_total_eds', ws.set_total_eds,
             'owned_eds', COALESCE(ww.owned_eds, 0),
             'completion_pct', ROUND(100.0 * COALESCE(ww.owned_eds, 0) / NULLIF(ws.set_total_eds, 0), 1)
           ) ORDER BY COALESCE(ww.owned_eds, 0) DESC, ws.set_total_eds DESC), '[]'::jsonb)
           FROM wnba_sets ws
           LEFT JOIN wallet_wnba ww ON ww.set_id = ws.id
         )
       ),
       'top_sets', (
         SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'set_name', wsh.set_name,
           'series', wsh.series,
           'series_label', public.series_display_label('95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid, wsh.series::int),
           'owned_eds', wsh.owned_eds,
           'set_total_eds', st.set_total,
           'completion_pct', ROUND(100.0 * wsh.owned_eds / NULLIF(st.set_total, 0), 1),
           'total_moments_held', wsh.total_moments
         ) ORDER BY wsh.total_moments DESC), '[]'::jsonb)
         FROM wallet_set_holdings wsh
         LEFT JOIN set_totals st ON st.id = wsh.set_id
       )
     )
    $q$
  INTO v_main USING v_wallet;

  -- ── Section 2: 2025 rookie coverage (driven from the cohort's editions; needs serials) ──────────────
  WITH best AS (
    SELECT e.player_name, e.set_name, e.tier::text AS tier, w.serial_number,
      ROW_NUMBER() OVER (
        ORDER BY (w.serial_number = 1) DESC, e.tier DESC, w.serial_number ASC
      ) AS rk
    FROM wallet_moments_cache w
    JOIN editions e ON e.external_id::text = w.edition_key AND e.collection_id = w.collection_id
    WHERE w.wallet_address = v_wallet
      AND w.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
      AND e.player_name IN (SELECT player_name FROM topshot_2025_rookie_players)
  )
  SELECT jsonb_build_object(
    'cohort_size',  (SELECT COUNT(*) FROM topshot_2025_rookie_players),
    'owned_count',  (SELECT COUNT(DISTINCT player_name) FROM best),
    'best_holding', (SELECT jsonb_build_object(
                      'player_name', player_name,
                      'set_name',    set_name,
                      'tier',        tier,
                      'serial',      serial_number
                    ) FROM best WHERE rk = 1)
  ) INTO v_rookie;

  -- ── Section 5: recent 90d acquisitions (TS sales TO this wallet) ─────────────────────────────────────
  WITH recent AS (
    SELECT s.sold_at, s.price_usd, s.serial_number, e.player_name, e.set_name, e.tier::text AS tier
    FROM sales s
    JOIN editions e ON e.id = s.edition_id
    WHERE s.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
      AND s.buyer_address = v_wallet
      AND s.sold_at >= NOW() - INTERVAL '90 days'
      AND s.price_usd > 0
    ORDER BY s.sold_at DESC
    LIMIT 10
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'sold_at',     sold_at,
    'price_usd',   ROUND(price_usd, 2),
    'player_name', player_name,
    'set_name',    set_name,
    'tier',        tier,
    'serial',      serial_number
  ) ORDER BY sold_at DESC), '[]'::jsonb)
  INTO v_acquisitions FROM recent;

  RETURN jsonb_build_object(
    'wallet',              v_wallet,
    'computed_at',         NOW(),
    'cross_collection',    v_main->'cross_collection',
    'squeeze',             v_main->'squeeze',
    'rookie_coverage',     v_rookie,
    'wnba_coverage',       v_main->'wnba_coverage',
    'top_sets',            v_main->'top_sets',
    'recent_acquisitions', v_acquisitions
  );
END;
$function$;
