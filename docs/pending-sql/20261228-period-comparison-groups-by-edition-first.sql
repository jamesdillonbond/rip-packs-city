-- PENDING, NOT APPLIED (prepared 2026-12-28 PT). A change to one database function; it waits for Trevor's yes.
-- When applied: move this file to supabase/migrations/ under the version production records.
--
-- get_period_comparison (the "vs the previous period" numbers on the Analytics tab) groups by edition first.
--
-- WHY: `count(DISTINCT edition_id)` makes the planner read each year in edition order. For Top Shot's 2025 that is an
-- index walk with about 2 million scattered table reads: killed at 120 s and again at 300 s on 12-28, so the stored
-- answer for Top Shot's "This year" and "All" views has never been written. Grouped first, the same previous period
-- is one straight read of the year: 7.2 s, 86k buffers, 63k of them from disk (production, 12-28 10:15 PM PT).
--
-- SAME ANSWERS: old and new compared as text on production, 8 collections over 1, 7, 30 and 90 days (Top Shot and All
-- Day to 30): 30 of 30 identical, 16 of them with sales, 165,016 current-period sales in all.
--
-- AFTER APPLYING: the two Top Shot keys are parked in analytics_answer_store until 01-11 so the job does not retry
-- the read that cannot finish. Un-park them, then check that both have a computed_at within 30 minutes:
--   UPDATE public.analytics_answer_store SET last_error = NULL
--    WHERE kind = 'period_comparison' AND key IN ('topshot|all', 'topshot|ytd') AND payload IS NULL;
--
-- anon-exec: unchanged (get_period_comparison) — CREATE OR REPLACE of an existing fn; ACL preserved, anon may execute it today.
--
-- Revert: CREATE OR REPLACE with the body that was live before (md5 of prosrc 7e4c4c252a0ed3a1f7b957783278b4d7): the
--   same statement, with each period reading `sales` directly and count(*), sum(price_usd), avg(price_usd) and
--   count(DISTINCT edition_id) in place of the grouped sub-select.

CREATE OR REPLACE FUNCTION public.get_period_comparison(
  p_collection_id uuid DEFAULT '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid,
  p_days integer DEFAULT 7)
RETURNS json
LANGUAGE sql
STABLE
SET search_path TO 'public', 'pg_temp'
AS $function$
  -- 2026-12-28: grouped by edition first. count(DISTINCT edition_id) made the planner walk each year in edition
  -- order, about 2 million scattered heap reads for a year of Top Shot (killed at 300 s); this is one straight read.
  WITH current_period AS (
    SELECT
      COALESCE(sum(g.n), 0)::int as sales,
      COALESCE(round(sum(g.v)::numeric, 2), 0) as volume,
      COALESCE(round((sum(g.v) / NULLIF(sum(g.n), 0))::numeric, 2), 0) as avg_price,
      count(g.edition_id)::int as unique_editions
    FROM (SELECT edition_id, count(*) AS n, sum(price_usd) AS v
            FROM sales
           WHERE collection_id = p_collection_id
             AND sold_at >= now() - (p_days || ' days')::interval
             AND price_usd > 0
           GROUP BY edition_id) g
  ),
  previous_period AS (
    SELECT
      COALESCE(sum(g.n), 0)::int as sales,
      COALESCE(round(sum(g.v)::numeric, 2), 0) as volume,
      COALESCE(round((sum(g.v) / NULLIF(sum(g.n), 0))::numeric, 2), 0) as avg_price,
      count(g.edition_id)::int as unique_editions
    FROM (SELECT edition_id, count(*) AS n, sum(price_usd) AS v
            FROM sales
           WHERE collection_id = p_collection_id
             AND sold_at >= now() - (p_days * 2 || ' days')::interval
             AND sold_at < now() - (p_days || ' days')::interval
             AND price_usd > 0
           GROUP BY edition_id) g
  )
  SELECT json_build_object(
    'current', json_build_object(
      'sales', c.sales, 'volume', c.volume,
      'avgPrice', c.avg_price, 'uniqueEditions', c.unique_editions
    ),
    'previous', json_build_object(
      'sales', p.sales, 'volume', p.volume,
      'avgPrice', p.avg_price, 'uniqueEditions', p.unique_editions
    ),
    'changes', json_build_object(
      'salesPct', CASE WHEN p.sales > 0 THEN round(((c.sales - p.sales)::numeric / p.sales) * 100, 1) ELSE null END,
      'volumePct', CASE WHEN p.volume > 0 THEN round(((c.volume - p.volume) / p.volume) * 100, 1) ELSE null END,
      'avgPricePct', CASE WHEN p.avg_price > 0 THEN round(((c.avg_price - p.avg_price) / p.avg_price) * 100, 1) ELSE null END,
      'uniqueEditionsPct', CASE WHEN p.unique_editions > 0 THEN round(((c.unique_editions - p.unique_editions)::numeric / p.unique_editions) * 100, 1) ELSE null END
    )
  )
  FROM current_period c, previous_period p;
$function$;
