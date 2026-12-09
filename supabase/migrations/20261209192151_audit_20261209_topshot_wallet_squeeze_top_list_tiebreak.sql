-- audit_20261209_topshot_wallet_squeeze_top_list_tiebreak
-- anon-exec: get_wallet_squeeze_exposure — pre-existing hardened ACL (service_role only); CREATE OR REPLACE preserves it; body change only.
SET LOCAL lock_timeout = '5s';
--
-- WHY (2026-12-09 ~11:21 AM PT, Claude Code cloud): applying 20261209192019 (per-wallet plans) changed the output
-- hash of ONE of six sampled wallets, 0xbd94cade097e50ac. Its bucket totals are aggregates and cannot depend on the
-- plan; its top_squeezed list starts with a four-way tie (squeeze 100.0 %, held 1: 176:7003, 260:8825, 260:8827,
-- 230:7975), and `ORDER BY squeeze_pct DESC, held DESC` leaves tie order — and which tied editions make LIMIT 10 —
-- to the plan. That was already true before (hash vs nested loop just surfaced it). The other five wallets hashed
-- identically before and after.
--
-- WHAT: edition_key as the final sort key in both the LIMIT 10 pick and the jsonb_agg, so the list is the same on
-- every call. Nothing else changes.
--
-- REVERT: re-apply 20261209192019's function (identical but for the two `, edition_key` sort keys).

CREATE OR REPLACE FUNCTION public.get_wallet_squeeze_exposure(p_wallet text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_out jsonb;
BEGIN
  EXECUTE $q$
  WITH holdings AS (
    SELECT
      w.edition_key,
      COUNT(*) AS held,
      SUM(COALESCE(w.fmv_usd, 0)) AS fmv_total,
      COUNT(*) FILTER (WHERE w.fmv_usd IS NOT NULL) AS fmv_covered,
      MAX(e.player_name)  AS player_name,
      MAX(e.set_name)     AS set_name,
      MAX(e.tier::text)   AS tier,
      MAX(e.circulation_count) AS circulation,
      MAX(be.locked)      AS locked,
      MAX(be.burned)      AS burned,
      MAX(
        CASE WHEN COALESCE(e.circulation_count, be.circulation_count, 0) > 0
          THEN ROUND(
            100.0 * (COALESCE(be.locked, 0) + COALESCE(be.burned, 0))
            / COALESCE(e.circulation_count, be.circulation_count)::numeric, 1
          )
        END
      ) AS squeeze_pct
    FROM wallet_moments_cache w
    LEFT JOIN editions e
      ON e.external_id::text = w.edition_key
     AND e.collection_id = w.collection_id
    LEFT JOIN badge_editions be
      ON be.external_id = w.edition_key
     AND be.collection_id = w.collection_id
    WHERE w.wallet_address = LOWER($1)
      AND w.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
    GROUP BY w.edition_key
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
  )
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
  )
  FROM bucket_summary bs CROSS JOIN top_squeezed ts
  $q$ INTO v_out USING p_wallet;
  RETURN v_out;
END;
$function$;
