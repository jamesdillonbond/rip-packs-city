-- 2026-12-23 ~10:31 PM PT (Claude Code cloud, evening full-audit pass).
-- get_top_sales: ask the small "sales of $100 and up" indexes first; the original read runs only when
-- they do not fill the limit.
--
-- anon-exec: unchanged (get_top_sales) — CREATE OR REPLACE of an existing function, same signature; ACL preserved, read with has_function_privilege before the apply: anon=true, authenticated=true, service_role=true (a SECURITY INVOKER read; the caller's own table rights and RLS apply, as before).
--
-- WHY
--   The Analytics tab runs ten functions for one page load and each scans the period's raw sales. This
--   one was the heaviest: it fetched every sale of the period from the table and sorted them to keep
--   the dearest few. Top Shot, 30 days, measured 7:22 PM PT: 116,503 rows, 75,003 pages, 3.1 s, to
--   return 10. Five Analytics loads in the 23 hours to 7:23 PM logged a 30 s statement timeout.
--   The same function answers /api/top-sales (limit 5).
--
-- WHAT
--   `hi` reads sales of $100 and up with an edition, in the period, for the collection, through
--   idx_sales_YYYY_top_sales_board (a partial index on sold_at for exactly that predicate; 608 kB for
--   all of 2026). If it finds at least p_limit rows, those are returned and the original read is not
--   executed (it sits behind a one-time filter). If it finds fewer, the original read runs unchanged.
--
-- EXACT, NOT APPROXIMATE
--   When the period holds p_limit sales of $100 and up, the dearest p_limit of them are the dearest
--   p_limit of all: every sale left out of `hi` is under $100. Rows that tie on price were unordered
--   before (ORDER BY price_usd DESC, no tiebreak) and still are.
--   Proven on production at 10:09 to 10:11 PM PT with the new body as a temporary function beside the
--   live one, every row of `collections`, periods of 1, 7, 30 and 90 days, limits 5, 10, 25 and 50
--   (10 and 25 at 90 days): 126 calls, 96 byte-identical. The other 30 have the same price sequence
--   and the same rows above the lowest price shown; they differ only in which of several sales at
--   that lowest price made the list, or in the order of two rows with one price.
--
-- COST
--   Top Shot, 30 days, limit 10, as a query at 10:09 PM PT: 823 buffers, 0 from disk (801 index rows).
--   Through the function, before -> after, is in the ledger entry for this migration.
--   When the first pass does not fill the limit (a quiet collection, a one-day period, a large
--   limit) the call pays the first pass and then the original read.
--
-- NOT FIXED
--   The other nine functions behind the Analytics tab still scan the period's raw sales. The rollup
--   that would serve them is queue item 5 in docs/handoff-2026-12-23-evening-full-audit.md.
--
-- REVERT
--   Re-apply the previous body (md5, whitespace normalised: f3d397b0312e685df149274d8f4313d9). No
--   migration file holds it: the function predates this directory, and 20260427030000 only set its
--   search_path. It is reproduced here.
--
--   The statement's header lines (signature with its three defaults, RETURNS json, LANGUAGE sql, STABLE,
--   SET search_path TO 'public', 'pg_temp') are unchanged; put this body back between the dollar quotes:
--
--     SELECT json_agg(row_to_json(t)) FROM (
--       SELECT s.price_usd, s.sold_at, s.serial_number, s.marketplace,
--              e.player_name, e.set_name, e.tier::text, e.circulation_count
--       FROM sales s JOIN editions e ON e.id = s.edition_id
--       WHERE s.collection_id = p_collection_id AND s.sold_at >= p_since AND s.price_usd > 0
--       ORDER BY s.price_usd DESC LIMIT p_limit
--     ) t;
--
--   Then delete supabase/tests/get_top_sales.sql and its PINS registration.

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
  -- unchanged; when `hi` fills the limit the original read is never executed (a one-time filter).
  -- Rows that tie on price are unordered here, as they were before.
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
        WHERE NOT (SELECT f.ok FROM filled f)
          AND s.collection_id = p_collection_id
          AND s.sold_at >= p_since
          AND s.price_usd > 0
        ORDER BY s.price_usd DESC
        LIMIT p_limit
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
