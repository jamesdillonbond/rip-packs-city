-- 2026-12-06 ~12:20 PM PT (Cowork cloud, Panini audit pass) — follow-up to `20261206185917`.
--
-- The hourly set-sales cache rebuild took 82.1 s on its 12:15 PM PT tick (14.8 s at 11:15, 28.7 s on first
-- fill) against pg_cron's 120 s default. The cost is the read itself (about 350k sale rows across 12 set
-- names), and a set's top and recent sales do not need an hourly rebuild when a Panini sale takes days to
-- reach RPC. Now: every 3 hours, a 300 s budget on the command, and a 7-hour freshness window in
-- panini_set_sales_cached (two missed rebuilds still serve the cache; after that the live read).
--
-- anon-exec: unchanged (panini_set_sales_cached) — CREATE OR REPLACE of an existing fn; ACL preserved, verified anon=false.
--
-- Revert: re-apply the panini_set_sales_cached body and the cron.schedule call from 20261206185917.

CREATE OR REPLACE FUNCTION public.panini_set_sales_cached(p_set_names text[], p_limit integer DEFAULT 10)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE(
    (SELECT c.payload
       FROM panini_set_sales_cache c
      WHERE cardinality(p_set_names) = 1
        AND c.set_name = p_set_names[1]
        AND COALESCE(p_limit, 10) = 10
        AND c.refreshed_at > now() - interval '7 hours'),
    public.panini_set_sales(p_set_names, p_limit))
$function$;

COMMENT ON FUNCTION public.panini_set_sales_cached(text[], integer) IS
  'panini_set_sales with a cache in front for one set name at limit 10 (names with 400+ editions), rebuilt every 3 hours. A missing or 7-hour-old row falls back to the live read (2026-12-06).';

DO $$
DECLARE v bigint;
BEGIN
  v := cron.schedule('rpc-panini-set-sales-cache', '15 */3 * * *',
    'SET statement_timeout = ''300s''; SELECT public.refresh_panini_set_sales_cache(), public.panini_name_products_from_asset_path()');
  IF v IS DISTINCT FROM 979 THEN RAISE EXCEPTION 'expected to re-schedule job 979, got %', v; END IF;
END $$;
