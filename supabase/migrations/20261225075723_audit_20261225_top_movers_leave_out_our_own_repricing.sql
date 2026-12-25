-- Top movers: a price RPC corrected by rule is not a market move (follow-up to the UFC re-price of 2026-12-24).
--
-- A re-price migration records its rows in fmv_restatements. Market cap (#233), the weekly email and the edition page's
-- 24h Change read that table; the two "top movers" functions did not, so a correction could be shown as the week's
-- biggest gain. Measured before this change: no UFC row on the board and no member exposed, so nothing false was shown.
-- get_fmv_movers is left as it is: it runs for signed-out visitors, who cannot read fmv_restatements, and it only lists
-- Top Shot editions.
--
-- anon-exec: unchanged (analytics_fmv_top_movers) — CREATE OR REPLACE of an existing fn; ACL preserved, verified anon=false.
-- anon-exec: unchanged (get_top_movers) — CREATE OR REPLACE of an existing fn; ACL preserved; its only caller is the service-role route.
-- REVERT: the bodies in 20261224043143 (analytics_fmv_top_movers) and 20261120161120 (get_top_movers).
SET LOCAL lock_timeout = '3s';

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
    -- 2026-12-25: a price RPC corrected by rule inside the window is not a market move.
    AND NOT EXISTS (
      SELECT 1 FROM fmv_restatements r JOIN collections rc ON rc.slug = r.collection_slug
       WHERE r.restated_at >= now() - ((p_window_days + 1) || ' days')::interval
         AND rc.id = e.collection_id AND r.ext_id = e.external_id)
  ORDER BY rank
  LIMIT p_limit;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_top_movers(p_wallet text, p_days integer DEFAULT 7, p_collection_id uuid DEFAULT NULL::uuid)
 RETURNS json
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_threshold timestamptz := now() - (p_days || ' days')::interval;
  v_result json;
BEGIN
  WITH owned AS MATERIALIZED (
    SELECT DISTINCT e.id AS edition_id, e.player_name, e.set_name
    FROM wallet_moments_cache wmc
    JOIN editions e
      ON e.external_id = wmc.edition_key
     AND e.collection_id = wmc.collection_id   -- external_id is only unique PER COLLECTION
     AND (p_collection_id IS NULL OR e.collection_id = p_collection_id)
    WHERE wmc.wallet_address = p_wallet
      AND (p_collection_id IS NULL OR wmc.collection_id = p_collection_id)
      -- 2026-12-25: a price RPC corrected by rule inside the window is not a market move.
      AND NOT EXISTS (
        SELECT 1 FROM fmv_restatements r JOIN collections rc ON rc.slug = r.collection_slug
         WHERE r.restated_at > v_threshold
           AND rc.id = e.collection_id AND r.ext_id = e.external_id)
  ),
  -- Every owned edition whose price is sales-backed now and was DIFFERENT p_days ago.
  -- 2026-09-04: the current price must be sales-backed (not STALE / NO_DATA / ASK_ONLY).
  cand AS MATERIALIZED (
    SELECT
      o.edition_id, o.player_name, o.set_name,
      l.fmv_usd AS current_fmv, p.fmv_usd AS past_fmv,
      (l.fmv_usd - p.fmv_usd) AS delta,
      CASE WHEN p.fmv_usd > 0 THEN ((l.fmv_usd - p.fmv_usd) / p.fmv_usd) * 100 ELSE NULL END AS pct_change
    FROM owned o
    JOIN edition_fmv_current l ON l.edition_id = o.edition_id
    JOIN LATERAL (
      SELECT fs.fmv_usd
      FROM fmv_snapshots fs
      WHERE fs.edition_id = o.edition_id
        AND fs.computed_at <= v_threshold
      ORDER BY fs.computed_at DESC
      LIMIT 1
    ) p ON true
    WHERE l.fmv_usd IS NOT NULL AND p.fmv_usd IS NOT NULL
      AND l.confidence IN ('HIGH','MEDIUM','LOW','SALES_ONLY')
      AND l.fmv_usd <> p.fmv_usd
  ),
  -- 2026-09-04: a mover is an edition whose MARKET moved, so it must have traded inside the
  -- window. 2026-11-20: that test runs down the SORTED list and stops at five (OFFSET 0 keeps
  -- the sorted subquery from being flattened), instead of once per owned edition.
  gainers AS (
    SELECT c.* FROM (SELECT * FROM cand WHERE delta > 0 ORDER BY delta DESC, edition_id OFFSET 0) c
    WHERE EXISTS (SELECT 1 FROM sales s WHERE s.edition_id = c.edition_id AND s.sold_at > v_threshold)
    ORDER BY c.delta DESC, c.edition_id LIMIT 5
  ),
  losers AS (
    SELECT c.* FROM (SELECT * FROM cand WHERE delta < 0 ORDER BY delta ASC, edition_id OFFSET 0) c
    WHERE EXISTS (SELECT 1 FROM sales s WHERE s.edition_id = c.edition_id AND s.sold_at > v_threshold)
    ORDER BY c.delta ASC, c.edition_id LIMIT 5
  )
  SELECT json_build_object(
    'gainers', COALESCE((SELECT json_agg(row_to_json(g)) FROM gainers g), '[]'::json),
    'losers',  COALESCE((SELECT json_agg(row_to_json(l)) FROM losers l), '[]'::json)
  ) INTO v_result;
  RETURN v_result;
END;
$function$;
