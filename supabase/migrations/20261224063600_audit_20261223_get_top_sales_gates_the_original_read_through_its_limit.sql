-- 2026-12-23 ~10:37 PM PT (Claude Code cloud, evening full-audit pass).
-- get_top_sales: the original read is switched off through its LIMIT, not through a WHERE.
-- Follows 20261224063045 (10:30 PM PT the same evening), which this file re-states and corrects.
--
-- anon-exec: unchanged (get_top_sales) — CREATE OR REPLACE of an existing function, same signature; ACL preserved, read with has_function_privilege before the apply: anon=true, authenticated=true, service_role=true (a SECURITY INVOKER read; the caller's own table rights and RLS apply, as before).
--
-- WHY
--   20261224063045 put the original read behind `WHERE NOT (the first pass filled the list)`. The
--   answers were right, and a busy collection got much cheaper (three calls: 105,179 pages, 4,794 from
--   disk, 7.8 s -> 8,406, 0 from disk, 42 ms). But a constant filter above the join changed that read's
--   plan whenever it DID run: it hashed every edition instead of looking up the ten it keeps. LaLiga,
--   30 days, limit 10: 119 pages before the change, 10,266 after (all from memory, 115 ms against
--   35 ms). Measured at 10:32 PM, two minutes after the apply; live for about seven minutes.
--
-- WHAT
--   The WHERE gate is gone. The original read's LIMIT is 0 when the first pass filled the list and
--   p_limit otherwise. A Limit of 0 returns before asking its input for a row, so the read is never
--   started, and its plan is the original's again.
--
-- CHECKED
--   As a query at 10:33 PM PT: LaLiga, 30 days: 907 pages (788 for the first pass, 119 for the original
--   read, nested loop restored). Top Shot, 30 days: 820 pages, the original read "never executed".
--   Against the pre-10:30 body, both as temporary functions on production, every row of `collections`,
--   1, 7 and 30 days, limits 5, 10, 25 and 50: 108 calls, 98 byte-identical; the other 10 (all Top Shot)
--   have the same price sequence and the same rows above the lowest price shown.
--   The 90-day comparison was attempted and the ORIGINAL read timed out at 58 s; the 90-day evidence
--   is from the first version (18 calls at 10:10 PM), whose first pass is the one kept here.
--
-- REVERT
--   To the 10:30 PM body: re-apply the function block from
--   supabase/migrations/20261224063045_audit_20261223_get_top_sales_asks_the_100_dollar_index_first.sql.
--   To the original body: that file's REVERT section holds it.

CREATE OR REPLACE FUNCTION public.get_top_sales(p_collection_id uuid DEFAULT '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid, p_since timestamp with time zone DEFAULT (now() - '30 days'::interval), p_limit integer DEFAULT 10)
 RETURNS json
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  -- 2026-12-23: the Analytics tab's "top sales" sorted every sale in the period to keep the dearest
  -- few (Top Shot, 30 days: 116,503 rows fetched from the table, 75,003 pages, to return 10).
  -- `hi` asks the small partial indexes first (idx_sales_YYYY_top_sales_board: sales of $100 and
  -- up with an edition, by sold_at). EXACT, never approximate: if the period holds at least p_limit
  -- such sales in this collection, the dearest p_limit of them ARE the dearest p_limit of all, since
  -- every sale left out is under $100. With fewer, `hi` proves nothing and the original read runs,
  -- unchanged. Rows that tie on price are unordered here, as they were before.
  -- The original read is switched off THROUGH ITS LIMIT (0 when `hi` filled the list), never
  -- through a WHERE: a constant filter above its join made the planner hash every edition
  -- (10,266 pages for LaLiga, 30 days, against 119) for the first fifteen minutes this was live.
  -- A Limit of 0 returns before it asks its input for a row, so that read is never started.
  WITH hi AS MATERIALIZED (
    SELECT
      s.price_usd,
      s.sold_at,
      s.serial_number,
      s.marketplace,
      e.player_name,
      e.set_name,
      e.tier::text AS tier,
      e.circulation_count
    FROM sales s
    JOIN editions e ON e.id = s.edition_id
    WHERE s.collection_id = p_collection_id
      AND s.sold_at >= p_since
      AND s.price_usd >= 100
      AND s.edition_id IS NOT NULL
    ORDER BY s.price_usd DESC
    LIMIT p_limit
  ), filled AS MATERIALIZED (
    SELECT (p_limit IS NOT NULL AND (SELECT count(*) FROM hi) >= p_limit) AS ok
  )
  SELECT json_agg(row_to_json(t)) FROM (
    SELECT u.price_usd, u.sold_at, u.serial_number, u.marketplace,
           u.player_name, u.set_name, u.tier, u.circulation_count
    FROM (
      SELECT hi.* FROM hi WHERE (SELECT f.ok FROM filled f)
      UNION ALL
      SELECT lo.* FROM (
        SELECT
          s.price_usd,
          s.sold_at,
          s.serial_number,
          s.marketplace,
          e.player_name,
          e.set_name,
          e.tier::text AS tier,
          e.circulation_count
        FROM sales s
        JOIN editions e ON e.id = s.edition_id
        WHERE s.collection_id = p_collection_id
          AND s.sold_at >= p_since
          AND s.price_usd > 0
        ORDER BY s.price_usd DESC
        LIMIT CASE WHEN (SELECT f.ok FROM filled f) THEN 0 ELSE p_limit END
      ) lo
    ) u
    ORDER BY u.price_usd DESC
  ) t;
$function$;

-- Post-conditions: one overload, and the language, volatility, settings and ACL are what they were.
DO $$
DECLARE
  f regprocedure := 'public.get_top_sales(uuid,timestamp with time zone,integer)'::regprocedure;
  r record;
BEGIN
  SELECT p.proconfig, p.provolatile, p.prosecdef, l.lanname INTO r
  FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang WHERE p.oid = f;
  IF r.proconfig IS DISTINCT FROM ARRAY['search_path=public, pg_temp'] THEN
    RAISE EXCEPTION 'get_top_sales settings changed: %', r.proconfig;
  END IF;
  IF r.provolatile <> 's' OR r.prosecdef OR r.lanname <> 'sql' THEN
    RAISE EXCEPTION 'get_top_sales volatility, security or language changed';
  END IF;
  IF NOT (has_function_privilege('anon', f, 'EXECUTE') AND has_function_privilege('authenticated', f, 'EXECUTE')
          AND has_function_privilege('service_role', f, 'EXECUTE')) THEN
    RAISE EXCEPTION 'get_top_sales lost an EXECUTE grant it had';
  END IF;
  IF (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'get_top_sales') <> 1 THEN
    RAISE EXCEPTION 'get_top_sales has more than one overload';
  END IF;
END $$;
