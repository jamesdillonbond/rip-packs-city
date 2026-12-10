-- 2026-12-10 (Cowork cloud, ~3:45 PM PT; Trevor on the UFC "Hype" question: "Do what you think is best").
--
-- /ufc-strike/analytics "Volume by series" drew an "Unknown" bar. It is UFC Strike's "Hype" catchphrase line:
-- 14 editions whose Aptos token trait Series is the word "Hype", not a number. editions.series is an integer, so
-- 7 of them carry NULL (the "Unknown" bar) and 7 Flow-era ones carry 1 (counted inside Series 1).
--
-- Decision: one "Hype" bar for all 14, read from the trait at query time. No edition row is rewritten: the Flow-era
-- series = 1 is the Flow contract's own value and stays, and no invented series number enters the integer column.
-- Both analytics RPCs return a new series_name for a row whose trait is a non-numeric name; such a row's `series`
-- is NULL in get_series_analytics and -1 in get_daily_series_volume (its existing "no number" value). The reader
-- (lib/series-label.ts analyticsSeriesRowLabel) prefers series_name.
--
-- Measured before apply (YTD, UFC): Series 2 1,977 sales, Series 1 1,531, Hype 107 ($2,084.62), Series 3 41,
-- Series 0 673; no NULL group remains. Top Shot 7 d: the traits branch is a One-Time Filter false, 0 buffers.
--
-- Both functions are SECURITY INVOKER with anon/authenticated EXECUTE, so those roles need SELECT on the traits
-- table for the statement to plan. RLS stays ON with no anon policy: anon reads zero trait rows and so sees the
-- old grouping; the site's only caller (app/api/market-analytics, service role) sees the names.
-- Bases: live md5(prosrc) get_series_analytics 3af5dd5bdfe1f269e31f8e0f1ce573c7, get_daily_series_volume
-- a25ba71883b17428cafbf4408fb692ba (read 3:40 PM PT).
-- anon-exec: unchanged (get_series_analytics) — CREATE OR REPLACE of an existing fn; ACL preserved, verified has_function_privilege anon=true (public analytics read, as before).
-- anon-exec: unchanged (get_daily_series_volume) — CREATE OR REPLACE of an existing fn; ACL preserved, verified has_function_privilege anon=true (public analytics read, as before).
--
-- Read back after apply (20261210234339, 3:43 PM PT): md5(prosrc) get_series_analytics
-- 3d49072756f79e79ce9910d88267a09f, get_daily_series_volume 269ef2f6012559a4d32a5c06d5ba590c; anon EXECUTE true on
-- both (unchanged). UFC YTD through the function: the five rows above, "Hype" 107 sales, no NULL group. All Day
-- 7 d: 0 named rows.
--
-- Revert: re-create both functions from 20260427030000_harden_search_path_analytics_rpcs.sql (md5s above), then
-- REVOKE SELECT ON public.ufc_aptos_edition_traits FROM anon, authenticated.

GRANT SELECT ON public.ufc_aptos_edition_traits TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_series_analytics(p_collection_id uuid DEFAULT '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid, p_since timestamp with time zone DEFAULT (now() - '30 days'::interval))
 RETURNS json
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT json_agg(row_to_json(t)) FROM (
    SELECT
      g.series,
      g.series_name,
      count(*)::int as sale_count,
      round(sum(g.price_usd)::numeric, 2) as volume,
      round(avg(g.price_usd)::numeric, 2) as avg_price,
      round(max(g.price_usd)::numeric, 2) as max_sale
    FROM (
      SELECT CASE WHEN n.series_name IS NULL THEN e.series END AS series, n.series_name, s.price_usd
      FROM sales s JOIN editions e ON e.id = s.edition_id
      -- UFC Strike only: a trait Series that is a NAME ("Hype"), never a number. Any other collection
      -- never touches the traits table (the comparison is a one-time false filter).
      LEFT JOIN LATERAL (
        SELECT btrim(tr.traits->>'Series') AS series_name
          FROM public.ufc_aptos_edition_traits tr
         WHERE p_collection_id = '9b4824a8-736d-4a96-b450-8dcc0c46b023'::uuid
           AND tr.edition_id = e.id
           AND btrim(tr.traits->>'Series') !~ '^[0-9]+$'
           AND btrim(tr.traits->>'Series') <> ''
      ) n ON true
      WHERE s.collection_id = p_collection_id AND s.sold_at >= p_since AND s.price_usd > 0
    ) g
    GROUP BY g.series, g.series_name
    ORDER BY volume DESC
  ) t;
$function$;

CREATE OR REPLACE FUNCTION public.get_daily_series_volume(p_collection_id uuid DEFAULT '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid, p_since timestamp with time zone DEFAULT (now() - '30 days'::interval))
 RETURNS json
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT json_agg(row_to_json(t)) FROM (
    SELECT
      g.date,
      g.series,
      g.series_name,
      count(*)::int as sale_count,
      round(sum(g.price_usd)::numeric, 2) as volume
    FROM (
      SELECT (s.sold_at::date)::text AS date,
             COALESCE(CASE WHEN n.series_name IS NULL THEN e.series END, -1) AS series,
             n.series_name, s.price_usd
      FROM sales s JOIN editions e ON e.id = s.edition_id
      LEFT JOIN LATERAL (
        SELECT btrim(tr.traits->>'Series') AS series_name
          FROM public.ufc_aptos_edition_traits tr
         WHERE p_collection_id = '9b4824a8-736d-4a96-b450-8dcc0c46b023'::uuid
           AND tr.edition_id = e.id
           AND btrim(tr.traits->>'Series') !~ '^[0-9]+$'
           AND btrim(tr.traits->>'Series') <> ''
      ) n ON true
      WHERE s.collection_id = p_collection_id AND s.sold_at >= p_since AND s.price_usd > 0
    ) g
    GROUP BY g.date, g.series, g.series_name
    ORDER BY g.date, g.series
  ) t;
$function$;
