-- audit_20261223_panini_player_sales_by_edition_keys
--
-- Applied 2026-12-23 (evening full-audit pass). Two read-only functions for the
-- Panini player page's "Top" and "Most recent" sales lists.
--
-- WHY. lib/panini/player-sales.ts read both lists with one PostgREST query each:
--   panini_sales WHERE edition_external_id IN (<every edition key of the player>)
--   ORDER BY sold_at DESC, sku LIMIT 10
-- With the keys as literals the planner estimates thousands of matching rows and
-- concludes the cheapest way to find ten is to walk idx_panini_sales_sold
-- backwards over the WHOLE table, filtering as it goes. Measured for a player
-- with 175 editions (2026-12-23, EXPLAIN ANALYZE, BUFFERS): 32,732 buffers,
-- 14,865 of them read from disk, 18.7 s. The page's read deadline ends it first,
-- so /panini-blockchain/player/<slug> showed "Couldn't load these sales" under
-- "Most recent" on every load. 304 of 6,889 Panini players have more than 40
-- editions; the largest has 322. A LIMIT bounds a query's output, not its cost.
--
-- WHAT. One index probe PER EDITION KEY (idx_panini_sales_edition_sold_cover,
-- which carries sku and amount_usd), each bounded by the limit, then one small
-- sort. The same player, same clock: 1,402 buffers. The cost is bounded by
-- (number of keys x limit) for "recent" and by the player's own sales for
-- "top"; neither can reach the rest of the table.
--
-- Callers: the service role only (lib/panini/player-sales.ts, server-side).
-- No table, grant, policy or existing function is changed.
--
-- REVERT:
--   DROP FUNCTION IF EXISTS public.panini_recent_sales_for_editions(text[], integer);
--   DROP FUNCTION IF EXISTS public.panini_top_sales_for_editions(text[], integer);
-- (after reverting the code commit that calls them, or the player page's two
-- lists fail to null and say so).

CREATE FUNCTION public.panini_recent_sales_for_editions(p_edition_keys text[], p_limit integer DEFAULT 10)
RETURNS TABLE (sku text, edition_external_id text, sold_at timestamptz, amount_usd numeric)
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $fn$
  SELECT s.sku, s.edition_external_id, s.sold_at, s.amount_usd
  FROM unnest(p_edition_keys) AS k(edition_key)
  CROSS JOIN LATERAL (
    SELECT p.sku, p.edition_external_id, p.sold_at, p.amount_usd
    FROM public.panini_sales p
    WHERE p.edition_external_id = k.edition_key
    ORDER BY p.sold_at DESC, p.sku ASC
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 10), 1), 50)
  ) s
  ORDER BY s.sold_at DESC, s.sku ASC
  LIMIT LEAST(GREATEST(COALESCE(p_limit, 10), 1), 50)
$fn$;

CREATE FUNCTION public.panini_top_sales_for_editions(p_edition_keys text[], p_limit integer DEFAULT 10)
RETURNS TABLE (sku text, edition_external_id text, sold_at timestamptz, amount_usd numeric)
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $fn$
  SELECT s.sku, s.edition_external_id, s.sold_at, s.amount_usd
  FROM unnest(p_edition_keys) AS k(edition_key)
  CROSS JOIN LATERAL (
    SELECT p.sku, p.edition_external_id, p.sold_at, p.amount_usd
    FROM public.panini_sales p
    WHERE p.edition_external_id = k.edition_key
    ORDER BY p.amount_usd DESC, p.sku ASC, p.sold_at DESC
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 10), 1), 50)
  ) s
  ORDER BY s.amount_usd DESC, s.sku ASC, s.sold_at DESC
  LIMIT LEAST(GREATEST(COALESCE(p_limit, 10), 1), 50)
$fn$;

-- This database carries a PUBLIC default and ALTER DEFAULT PRIVILEGES grants for
-- anon and authenticated, so all three are named in one statement.
REVOKE EXECUTE ON FUNCTION public.panini_recent_sales_for_editions(text[], integer) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.panini_top_sales_for_editions(text[], integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.panini_recent_sales_for_editions(text[], integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.panini_top_sales_for_editions(text[], integer) TO service_role;

DO $check$
BEGIN
  IF has_function_privilege('anon', 'public.panini_recent_sales_for_editions(text[], integer)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.panini_recent_sales_for_editions(text[], integer)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.panini_top_sales_for_editions(text[], integer)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.panini_top_sales_for_editions(text[], integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'panini_*_sales_for_editions must not be executable by anon or authenticated';
  END IF;
  IF NOT has_function_privilege('service_role', 'public.panini_recent_sales_for_editions(text[], integer)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.panini_top_sales_for_editions(text[], integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'service_role must be able to execute panini_*_sales_for_editions';
  END IF;
END
$check$;
