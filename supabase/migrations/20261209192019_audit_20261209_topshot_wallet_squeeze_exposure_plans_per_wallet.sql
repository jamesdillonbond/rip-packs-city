-- audit_20261209_topshot_wallet_squeeze_exposure_plans_per_wallet
-- anon-exec: get_wallet_squeeze_exposure — pre-existing hardened ACL (service_role only; anon/authenticated revoked in 20260731213000); CREATE OR REPLACE preserves it, this migration changes only the language and body wrapper.
SET LOCAL lock_timeout = '5s';
--
-- WHY (measured 2026-12-09 ~11:16 AM PT, Claude Code cloud): /api/public/insights/squeeze-check (and the concierge
-- check_wallet_squeeze tool) logged "[public/insights/squeeze-check] code=timeout … get_wallet_squeeze_exposure read
-- exceeded 8000ms" 13 times for 13 users 11-30 → 12-07. pg_stat_statements: 195 PostgREST calls, mean 2,978 ms,
-- max 25,489 ms, 81,792 shared blocks per call — about 7 % of calls failed. The All Day twin (94 calls, 4,137
-- blocks/call) is fine.
-- Cause: a LANGUAGE sql function that is not inlined plans its body with p_wallet as an unknown parameter (a generic
-- plan). The planner then estimates 913 rows for any wallet and nested-loops one editions probe and one
-- badge_editions probe per held moment. Measured on 0xbd94cade097e50ac (16,059 Top Shot moments):
--   generic plan (PREPARE + plan_cache_mode=force_generic_plan): Nested Loop ×2, 123,388 buffers (64k editions,
--     48k badge_editions); the function itself: 125,987 buffers, 341 ms warm
--   same query with the wallet known: Hash Left Join ×2, 18,559 buffers, 147 ms
-- Warm it is fast; cold, at today's 1.5–6 ms per read, 120k+ buffers is what crosses the route's 8 s bound.
--
-- WHAT: the identical query text, run through plpgsql EXECUTE … USING, so each call is planned with the actual
-- wallet (small wallets keep their nested loops; big wallets get hash joins). Only `LOWER(p_wallet)` → `LOWER($1)`
-- changes in the query; output is the same jsonb (an unindexed wallet still returns total_moments NULL, which the
-- route reads as "not indexed yet").
--
-- VERIFY: pg_stat_statements blocks/call for the PostgREST get_wallet_squeeze_exposure call over the next calls
-- (81,792 before); Vercel "[public/insights/squeeze-check] code=timeout" stops recurring. Falsifier: blocks/call
-- for big wallets unchanged → revert.
--
-- REVERT: CREATE OR REPLACE the LANGUAGE sql body: this file's query with `$1` back to `p_wallet` and the plpgsql
--         wrapper removed (the live body before this migration was never committed; it is reproduced verbatim in the
--         EXECUTE string below).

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
    SELECT COALESCE(jsonb_agg(row ORDER BY squeeze_pct DESC, held DESC), '[]'::jsonb) AS rows
    FROM (
      SELECT
        squeeze_pct,
        held,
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
      ORDER BY squeeze_pct DESC, held DESC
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
