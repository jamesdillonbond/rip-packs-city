-- Trade-in reports: a wallet's ten newest buys no longer walk every sale of the window (2026-12-31).
--
-- get_wallet_tc_report took 15 to 26 s on 3 of the day's 6 calls. `ORDER BY sold_at DESC LIMIT 10` over `sales` with a
-- buyer filter: no index has buyer and date, so the planner walks the collection newest first and stops at the tenth
-- match. A heavy buyer who has stopped has none: 281,747 Top Shot sales opened, over 50 s. _wallet_recent_buys looks at
-- the newest two weeks from an index that carries buyer and price, then at that buyer's own purchases. Same rows
-- (24 buyers compared on production, both collections); rows sharing a time now come in edition, serial order.
-- get_wallet_allday_tc_sections had the same read and uses the same helper.
--
-- Applied as a catalog splice of the two callers (md5 guarded both ways); this file holds the literal result.
-- anon-exec: unchanged (get_wallet_tc_report) — CREATE OR REPLACE of an existing fn; ACL is postgres + service_role.
-- anon-exec: unchanged (get_wallet_allday_tc_sections) — CREATE OR REPLACE of an existing fn; ACL is postgres + service_role.
-- Revert: re-apply get_wallet_tc_report from 20261221181540 and get_wallet_allday_tc_sections from 20270101060407,
-- then DROP FUNCTION public._wallet_recent_buys(text, uuid);
CREATE OR REPLACE FUNCTION public._wallet_recent_buys(p_wallet text, p_collection_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_temp'
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
DECLARE
  v_times timestamptz[];
  v jsonb;
BEGIN
  -- A wallet's ten newest paid buys in 90 days. ORDER BY sold_at LIMIT 10 over `sales` makes the planner walk the
  -- collection's sales newest first and stop at the tenth match; a buyer who has STOPPED buying has no tenth match,
  -- so it opened every sale of the window (281,747 Top Shot rows, over 50 s). No index has buyer and date together.
  -- Step 1: the newest two weeks, from an index that carries the buyer and the price. Ten there are the ten newest.
  v_times := ARRAY(
    SELECT s.sold_at
    FROM sales s
    WHERE s.collection_id = p_collection_id
      AND s.buyer_address = p_wallet
      AND s.sold_at >= NOW() - INTERVAL '14 days'
      AND s.price_usd > 0
    ORDER BY s.sold_at DESC
    LIMIT 10
  );
  IF cardinality(v_times) = 10 THEN
    SELECT jsonb_agg(to_jsonb(r) ORDER BY r.sold_at DESC, r.external_id, r.serial) INTO v
    FROM (
      SELECT s.sold_at, ROUND(s.price_usd, 2) AS price_usd, e.player_name, e.set_name, e.tier::text AS tier,
             s.serial_number AS serial, e.external_id
      FROM sales s
      JOIN editions e ON e.id = s.edition_id
      WHERE s.collection_id = p_collection_id
        AND s.sold_at = ANY (v_times)
        AND s.buyer_address = p_wallet
        AND s.price_usd > 0
      ORDER BY s.sold_at DESC, e.external_id, s.serial_number
      LIMIT 10
    ) r;
    -- fewer than ten: one of them has no edition, so an older buy belongs on the list
    IF jsonb_array_length(v) = 10 THEN
      RETURN v;
    END IF;
  END IF;

  -- Step 2: this buyer's own purchases. MATERIALIZED, so the LIMIT cannot turn it back into the walk above.
  WITH mine AS MATERIALIZED (
    SELECT s.sold_at, s.price_usd, s.serial_number, s.edition_id
    FROM sales s
    WHERE s.collection_id = p_collection_id
      AND s.buyer_address = p_wallet
      AND s.sold_at >= NOW() - INTERVAL '90 days'
      AND s.price_usd > 0
  )
  SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.sold_at DESC, r.external_id, r.serial), '[]'::jsonb) INTO v
  FROM (
    SELECT m.sold_at, ROUND(m.price_usd, 2) AS price_usd, e.player_name, e.set_name, e.tier::text AS tier,
           m.serial_number AS serial, e.external_id
    FROM mine m
    JOIN editions e ON e.id = m.edition_id
    ORDER BY m.sold_at DESC, e.external_id, m.serial_number
    LIMIT 10
  ) r;
  RETURN v;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public._wallet_recent_buys(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._wallet_recent_buys(text, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.get_wallet_tc_report(p_wallet text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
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
  -- 2026-12-31: see _wallet_recent_buys. The ORDER BY + LIMIT here opened every sale of the window for a buyer who had stopped.
  SELECT COALESCE(jsonb_agg(b.x - 'external_id' ORDER BY b.o), '[]'::jsonb) INTO v_acquisitions
  FROM jsonb_array_elements(public._wallet_recent_buys(v_wallet, '95f28a17-224a-4025-96ad-adf8a4c63bfd')) WITH ORDINALITY b(x, o);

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

CREATE OR REPLACE FUNCTION public.get_wallet_allday_tc_sections(p_wallet text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 -- solana-lower: flow-only (every NFL All Day holder is a Flow address; lower() unchanged from 20261029030831)
 SET search_path TO 'public', 'pg_temp'
 SET statement_timeout TO '8s'
AS $function$
DECLARE
  v_wallet text := LOWER(p_wallet);
  v_top_sets jsonb;
  v_acquisitions jsonb;
BEGIN
  -- COUNT PER EDITION, THEN LOOK UP (2026-12-31). The edition and its set were looked up once per Moment held:
  -- 17,842 Moments, 132,621 blocks. A wallet holds a few thousand editions at most, so the Moments are counted
  -- by edition key from an index first. (external_id, collection_id) is unique, so one key is one edition.
  WITH held AS MATERIALIZED (
    SELECT w.edition_key, COUNT(*) AS n
    FROM wallet_moments_cache w
    WHERE w.wallet_address = v_wallet
      AND w.collection_id = 'dee28451-5d62-409e-a1ad-a83f763ac070'
      AND w.edition_key IS NOT NULL
    GROUP BY w.edition_key
  ),
  per_set AS MATERIALIZED (
    SELECT e.set_id, COUNT(*) AS owned_eds, SUM(h.n)::bigint AS total_moments
    FROM held h
    JOIN editions e ON e.external_id::text = h.edition_key
                   AND e.collection_id = 'dee28451-5d62-409e-a1ad-a83f763ac070'
    GROUP BY e.set_id
  ),
  wallet_set_holdings AS (
    SELECT s.id AS set_id, s.name AS set_name, s.series AS series,
      p.owned_eds, p.total_moments
    FROM per_set p
    JOIN sets s ON s.id = p.set_id
    ORDER BY p.total_moments DESC, s.name, s.series, s.id
    LIMIT 5
  ),
  set_totals AS (
    SELECT e.set_id, COUNT(DISTINCT e.id) AS set_total
    FROM editions e
    WHERE e.collection_id = 'dee28451-5d62-409e-a1ad-a83f763ac070'
      AND e.set_id IN (SELECT set_id FROM wallet_set_holdings)
    GROUP BY e.set_id
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'set_name', wsh.set_name,
    'series', wsh.series,
    'series_label', public.series_display_label('dee28451-5d62-409e-a1ad-a83f763ac070'::uuid, wsh.series::int),
    'owned_eds', wsh.owned_eds,
    'set_total_eds', st.set_total,
    'completion_pct', ROUND(100.0 * wsh.owned_eds / NULLIF(st.set_total, 0), 1),
    'total_moments_held', wsh.total_moments
  ) ORDER BY wsh.total_moments DESC, wsh.set_name, wsh.series, wsh.set_id), '[]'::jsonb)
  INTO v_top_sets
  FROM wallet_set_holdings wsh
  LEFT JOIN set_totals st ON st.set_id = wsh.set_id;

  v_acquisitions := public._wallet_recent_buys(v_wallet, 'dee28451-5d62-409e-a1ad-a83f763ac070');

  RETURN jsonb_build_object(
    'wallet',              v_wallet,
    'collection',          'nfl_all_day',
    'top_sets',            v_top_sets,
    'recent_acquisitions', v_acquisitions
  );
END;
$function$;
