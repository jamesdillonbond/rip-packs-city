-- audit_20261221_tc_report_one_pass_plans_hash_joins
-- anon-exec: get_wallet_tc_report — pre-existing hardened ACL (service_role only, 20260731213000); CREATE OR REPLACE preserves it; body change only.
-- anon-exec: get_wallet_squeeze_exposure — pre-existing hardened ACL (service_role only); CREATE OR REPLACE preserves it; body change only.
-- anon-exec: _ts_squeeze_ctes_sql — revoked from PUBLIC, anon, authenticated in 20261221180240; CREATE OR REPLACE preserves it.
SET LOCAL lock_timeout = '5s';
--
-- WHY (2026-12-21 ~10:05–10:11 AM PT, Claude Code cloud): 20261221180240 (one pass over the wallet) took
-- 0x548315dd4b74e218's report from 88,642 to only 64,409 buffers warm, and made get_wallet_squeeze_exposure
-- WORSE (27,060 → 50,106). Two planner estimates, read from EXPLAIN of the EXECUTE'd statement:
--   1. the shared fragment filtered the materialized `agg` CTE on collection_id. A CTE has no statistics, so
--      the planner estimated 59 rows for 3,820 and nested-looped editions + badge_editions per key.
--   2. the joins used `a.collection_id`, a CTE column, so even with a good row estimate the planner could not
--      build a hash over the Top Shot editions; on 0xbd94cade097e50ac (8,417 keys) it probed editions 8,417
--      times: 33,668 buffers, against 6,205 for the hash.
-- WHAT: `agg` is Top Shot ONLY in both callers (a stated contract on the fragment; it carried only Top Shot
--   rows in the squeeze function already). The fragment drops its filter and names the Top Shot id as a
--   constant in both joins. tc-report's rollup reads Top Shot from `agg` and every OTHER collection from its
--   own (wallet_address, collection_id) index range, so no row is read twice.
-- MEASURED in a rolled-back transaction before this file (warm buffers, old = the body live before 20261221180240):
--   0x548315dd4b74e218 report 88,642 → 52,638 with fix 1 alone; squeeze 27,060 → 27,907 with fix 1 alone;
--   0xbd94cade097e50ac squeeze-shaped join 51,763 → 24,245 with fix 2. Output compared equal (computed_at
--   removed) to the live function on 0x548315dd4b74e218, 0xbd94cade097e50ac and an empty wallet.
-- Not this function's: about 40 % of the remaining wmc scan is heap fetches (wallet_moments_cache is 67.7 %
--   all-visible under ~260M lifetime updates). Cold, those reads ran 2.4–2.8 ms each in today's IO spells.
--
-- VERIFY / FALSIFIER: as in 20261221180240 (pg_stat_statements buffers/call; Vercel tc-report timeouts).
-- REVERT: re-apply 20261221180240's three bodies (or, to the state before today, its REVERT line).

CREATE OR REPLACE FUNCTION public._ts_squeeze_ctes_sql()
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
SELECT $frag$
  -- ⚠ CONTRACT: the caller's `agg` holds ONE wallet's TOP SHOT rows only. Do not filter `agg` here: a filter
  -- on a materialized CTE has no statistics, so the planner guesses 0.5 % of its rows (59 for a 3,820-key
  -- wallet) and nested-loops editions + badge_editions per key (26.7k buffers where a hash join costs ~8k).
  -- The joins name the Top Shot id as a CONSTANT for the same reason: joined on `a.collection_id` (a CTE column)
  -- the planner cannot use the Top Shot editions index for a hash build, and probed per key (33.7k buffers on
  -- a 8,417-key wallet against 6.2k for the hash).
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
     AND e.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
    LEFT JOIN badge_editions be
      ON be.external_id = a.edition_key
     AND be.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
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
  -- ── Sections 1, 3, 4 and the squeeze: ONE pass over the wallet's Top Shot cache rows ─────────────────────────
  -- 2026-12-21: each section used to re-read the wallet (rollup, WNBA, top sets and the nested
  -- get_wallet_squeeze_exposure call: four index scans, ~100k buffers for a 30k-moment wallet). `agg` reads
  -- the Top Shot rows once, grouped per edition key; `ts_joined` (from the shared squeeze fragment) joins
  -- editions + badge_editions once per key, and the squeeze, WNBA and top-sets sections aggregate from it.
  EXECUTE
    'WITH agg AS MATERIALIZED (
       SELECT w.collection_id, w.edition_key,
              COUNT(*) AS held,
              SUM(COALESCE(w.fmv_usd, 0)) AS fmv_total,
              COUNT(*) FILTER (WHERE w.fmv_usd IS NOT NULL) AS fmv_covered
       FROM wallet_moments_cache w
       WHERE w.wallet_address = $1
         AND w.collection_id = ''95f28a17-224a-4025-96ad-adf8a4c63bfd''
       GROUP BY w.collection_id, w.edition_key
     ),'
    || public._ts_squeeze_ctes_sql()
    || $q$,
     -- Section 1: per-collection rollup. Top Shot from `agg`; every other collection by its own index range
     -- (wallet_address, collection_id), so the Top Shot rows are not read twice.
     rollup_src AS (
       SELECT a.collection_id,
              SUM(a.held) AS moments,
              COUNT(DISTINCT a.edition_key) AS editions,
              SUM(a.fmv_total) AS fmv_total
       FROM agg a
       GROUP BY a.collection_id
       UNION ALL
       SELECT w.collection_id,
              COUNT(*),
              COUNT(DISTINCT w.edition_key),
              SUM(COALESCE(w.fmv_usd, 0))
       FROM wallet_moments_cache w
       WHERE w.wallet_address = $1
         AND w.collection_id IN (SELECT c2.id FROM collections c2 WHERE c2.id <> '95f28a17-224a-4025-96ad-adf8a4c63bfd')
       GROUP BY w.collection_id
     ),
     rollup AS (
       SELECT c.slug,
              SUM(r.moments) AS moments,
              SUM(r.editions) AS editions,
              ROUND(SUM(r.fmv_total)::numeric, 2) AS approx_fmv_usd
       FROM rollup_src r
       JOIN collections c ON c.id = r.collection_id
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
