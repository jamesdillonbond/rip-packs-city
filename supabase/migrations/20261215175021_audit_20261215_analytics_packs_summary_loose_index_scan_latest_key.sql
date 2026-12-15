-- 2026-12-15 (PT): analytics_packs_summary finds each pack's newest snapshot by a loose index scan.
-- Deep-audit D-1 (docs/handoff-2026-12-15-deep-audit.md): /api/analytics/packs/summary hit the
-- statement timeout on ~45% of calls. pgss for the PostgREST call: 13,393 calls, mean 3,882 ms,
-- max 29,992 ms, 54,798 blocks/call. pack_ev_history has grown to 1,226,598 rows over 5,611 packs
-- (3x since the 2026-09-29 rewrite), and the key pass DISTINCT ON read the whole
-- idx_pack_ev_history_listing_time index every call: 43,467 buffers, 21,267 of them cold disk reads,
-- 11.5 s cold / 299 ms warm. Now: a recursive loose index scan yields the 5,611 keys (one descent
-- each) and a per-key LIMIT 1 on the same index gives the newest timestamp: 127 ms with 243 cold
-- reads in the same window. Buffer HITS are similar (~50k, the upper index levels re-read per key);
-- the gain is distinct pages touched, i.e. disk reads under cache pressure.
-- Equivalence, measured on prod before apply: key set DISTINCT ON vs loose scan, EXCEPT both ways,
-- 5,611 = 5,611, 0 / 0 (pack_listing_id and snapshotted_at are both NOT NULL). Whole function, live
-- vs a pg_temp copy of this body, `- 'as_of'`, IS DISTINCT FROM over NULL / {allday} /
-- {topshot,allday,golazos,pinnacle}: 0 diffs; positive control (the per-key LIMIT 1 ordered ASC): 3.
-- Only the latest_key CTE changed (plus the ids CTE ahead of it); base prosrc md5
-- eabf0f688018a9840e414440ab6efaff = the 20260930003500 body, re-read right before.
-- Pinned: supabase/tests/pinnacle_pack_drop_ev.sql (test 6, newest snapshot, still exercises it).
--
-- anon-exec: unchanged (analytics_packs_summary) — CREATE OR REPLACE of an existing fn; ACL preserved.
--
-- Revert: re-apply the function from 20260930003500_audit_20260929_analytics_packs_summary_reads_latest_snapshot_index_only.sql
CREATE OR REPLACE FUNCTION public.analytics_packs_summary(p_collections text[] DEFAULT NULL::text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  result jsonb;
BEGIN
  WITH RECURSIVE ids AS (
    -- 2026-12-15: the distinct pack keys by a loose index scan (one descent per pack)
    -- instead of a DISTINCT ON over every history row. At 1.23M rows / 5,611 packs the
    -- full pass read the whole (pack_listing_id, snapshotted_at DESC) index each call
    -- (43k buffers, ~21k of them cold disk reads, 11.5 s cold) and ~45% of
    -- /api/analytics/packs/summary calls hit the statement timeout. Both columns are
    -- NOT NULL, so no NULL key or timestamp is skipped.
    (SELECT h.pack_listing_id FROM pack_ev_history h ORDER BY h.pack_listing_id LIMIT 1)
    UNION ALL
    SELECT (SELECT h.pack_listing_id FROM pack_ev_history h
            WHERE h.pack_listing_id > ids.pack_listing_id
            ORDER BY h.pack_listing_id LIMIT 1)
    FROM ids
    WHERE ids.pack_listing_id IS NOT NULL
  ),
  latest_key AS MATERIALIZED (
    -- Each pack's newest snapshot, found on the (pack_listing_id, snapshotted_at DESC)
    -- index alone (2026-09-29: only the winners are fetched below).
    SELECT i.pack_listing_id,
           (SELECT h.snapshotted_at FROM pack_ev_history h
            WHERE h.pack_listing_id = i.pack_listing_id
            ORDER BY h.snapshotted_at DESC LIMIT 1) AS snapshotted_at
    FROM ids i
    WHERE i.pack_listing_id IS NOT NULL
  ),
  latest AS (
    -- (pack_listing_id, snapshotted_at) is unique today (407,735 rows / keys) but no
    -- constraint says so; the DISTINCT ON keeps one row per pack if that ever changes.
    SELECT DISTINCT ON (pe.pack_listing_id)
      pe.collection_id,
      pe.pack_listing_id,
      pe.pack_price,
      pe.pack_ev,
      pe.value_ratio,
      pe.is_positive_ev,
      pe.fmv_coverage_pct,
      pe.total_unopened,
      pe.depletion_pct,
      pe.snapshotted_at
    FROM latest_key k
    JOIN pack_ev_history pe
      ON pe.pack_listing_id = k.pack_listing_id AND pe.snapshotted_at = k.snapshotted_at
    ORDER BY pe.pack_listing_id
  ),
  named AS (
    SELECT
      CASE c.slug
        WHEN 'nba_top_shot'   THEN 'topshot'
        WHEN 'nfl_all_day'    THEN 'allday'
        WHEN 'laliga_golazos' THEN 'golazos'
        ELSE c.slug
      END AS coll,
      l.*
    FROM latest l
    JOIN collections c ON c.id = l.collection_id
    -- 2026-09-28: Pinnacle's pack_ev_history rows are per SUB-DISTRIBUTION of
    -- a drop (a $4.99 Standard pack draws from up to six pools), so they are
    -- not a buyer's EV. Pinnacle is answered by the drop-grain arm below.
    WHERE c.slug <> 'disney_pinnacle'
  ),
  per_collection AS (
    SELECT
      coll,
      jsonb_build_object(
        'packs_tracked',      COUNT(*),
        'sellable_packs',     COUNT(*) FILTER (WHERE pack_price BETWEEN 1 AND 5000),
        'positive_ev_packs',  COUNT(*) FILTER (WHERE pack_price BETWEEN 1 AND 5000 AND is_positive_ev),
        'avg_value_ratio',    COALESCE(ROUND(AVG(value_ratio)
                                FILTER (WHERE pack_price BETWEEN 1 AND 5000 AND value_ratio IS NOT NULL)::numeric, 2), 0),
        'median_pack_price',  COALESCE(ROUND(PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY pack_price)
                                FILTER (WHERE pack_price BETWEEN 1 AND 5000)::numeric, 2), 0),
        'total_unopened',     COALESCE(SUM(total_unopened) FILTER (WHERE pack_price BETWEEN 1 AND 5000), 0),
        'last_refresh',       MAX(snapshotted_at),
        'minutes_since_refresh', EXTRACT(EPOCH FROM (now() - MAX(snapshotted_at)))::int / 60
      ) AS stats
    FROM named
    WHERE (p_collections IS NULL OR coll = ANY(p_collections))
    GROUP BY coll
  ),
  -- 2026-09-28: Disney Pinnacle at DROP grain (v_pinnacle_pack_drop_ev): one
  -- row per purchasable pack. "+EV" = the SALES-BACKED part of the EV beats
  -- the price (value resting on asking prices is excluded); the average ratio
  -- is over packs whose EV is not mostly asks, so an ask-priced chase pool
  -- cannot set it. `low_confidence_packs` counts the rest.
  pinnacle_drops AS (
    SELECT DISTINCT ON (v.drop_key)
      v.drop_key, v.pack_price, v.value_ratio, v.is_positive_ev, v.low_confidence_ev,
      v.drop_available, v.drop_updated_at
    FROM v_pinnacle_pack_drop_ev v
    ORDER BY v.drop_key
  ),
  pinnacle AS (
    SELECT
      'pinnacle'::text AS coll,
      jsonb_build_object(
        'packs_tracked',      COUNT(*),
        'sellable_packs',     COUNT(*) FILTER (WHERE pack_price BETWEEN 1 AND 5000),
        'positive_ev_packs',  COUNT(*) FILTER (WHERE pack_price BETWEEN 1 AND 5000 AND is_positive_ev),
        'low_confidence_packs', COUNT(*) FILTER (WHERE pack_price BETWEEN 1 AND 5000 AND low_confidence_ev),
        'avg_value_ratio',    ROUND(AVG(value_ratio)
                                FILTER (WHERE pack_price BETWEEN 1 AND 5000 AND value_ratio IS NOT NULL AND NOT low_confidence_ev)::numeric, 2),
        'median_pack_price',  ROUND(PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY pack_price)
                                FILTER (WHERE pack_price BETWEEN 1 AND 5000)::numeric, 2),
        'total_unopened',     SUM(drop_available) FILTER (WHERE pack_price BETWEEN 1 AND 5000),
        'last_refresh',       MAX(drop_updated_at),
        'minutes_since_refresh', EXTRACT(EPOCH FROM (now() - MAX(drop_updated_at)))::int / 60,
        'ev_grain',           'drop'
      ) AS stats
    FROM pinnacle_drops
    WHERE (p_collections IS NULL OR 'pinnacle' = ANY(p_collections))
    HAVING COUNT(*) > 0
  )
  SELECT jsonb_build_object(
    'collections', COALESCE(jsonb_object_agg(coll, stats), '{}'::jsonb),
    'as_of', now(),
    'note', 'Sellable packs are those priced between $1 and $5,000. Reward/airdrop packs ($0) and holder/locked packs ($99,999) are excluded from the headline metrics.'
  )
  INTO result
  FROM (SELECT coll, stats FROM per_collection UNION ALL SELECT coll, stats FROM pinnacle) m;

  RETURN result;
END;
$function$;
