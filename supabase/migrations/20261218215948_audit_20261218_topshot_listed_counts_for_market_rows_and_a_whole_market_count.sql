-- audit_20261218_topshot_listed_counts_for_market_rows_and_a_whole_market_count
-- Applied 2026-12-18 (PT) from a claude.ai cloud chat; the minute is in docs/overnight/ledger.md.
--
-- WHY. Since 20261218211716 the catalogue walk keeps Top Shot's own count of copies for sale per
-- edition (`topshot_atlas_edition_listed.num_listed`, from the SearchEditions page it already
-- downloads), and since 20261218214353 the edition page answers it. Two more surfaces had no count
-- to show, or said something false:
--   1. the Market tab's "# Listed" column is an em-dash on EVERY Top Shot row, because
--      get_topshot_sniper_deals_v3 returns no count and RPC's own window (ts_listings, a 24 h view of
--      a change-only feed, #149) cannot give one;
--   2. /analytics/listings tells readers the Top Shot order book feed "is retired" and that its last
--      row was written 2026-05-15, which has been untrue since the feed was rewired on 2026-09-07.
-- Both can be answered from the stored count with no new request to Top Shot.
--
-- WHAT. Two read-only SQL functions, service_role only. Neither changes an existing object.
--   get_topshot_listed_counts(text[])  external_id -> Top Shot's count, only where the count was read
--                                      within 6 hours (the same freshness rule as the edition page).
--                                      An edition with no fresh row is simply absent: the caller
--                                      shows nothing for it, never a zero.
--   topshot_listed_census()            one jsonb row: how many editions RPC knows, how many of those
--                                      have a fresh count, how many have a copy listed, and the copies
--                                      listed in all. It publishes the coverage beside the total so a
--                                      reader of it can refuse a partial walk as a market total; the
--                                      threshold lives in lib/analytics/topshot-listed-census.ts.
--
-- anon-exec: revoked (get_topshot_listed_counts) -- new function; EXECUTE revoked FROM PUBLIC, anon, authenticated below, granted to service_role only.
-- anon-exec: revoked (topshot_listed_census) -- new function; EXECUTE revoked FROM PUBLIC, anon, authenticated below, granted to service_role only.
--
-- REVERT.
--   DROP FUNCTION IF EXISTS public.get_topshot_listed_counts(text[]);
--   DROP FUNCTION IF EXISTS public.topshot_listed_census();
-- (after the code that calls them is reverted; a missing function reads as a failed read there, and
--  both callers then show nothing rather than a number.)

CREATE OR REPLACE FUNCTION public.get_topshot_listed_counts(p_external_ids text[])
RETURNS TABLE(external_id text, num_listed integer, seen_at timestamp with time zone)
LANGUAGE sql
STABLE
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT m.external_id, l.num_listed, l.seen_at
    FROM public.topshot_atlas_edition_map m
    JOIN public.topshot_atlas_edition_listed l ON l.atlas_edition_id = m.atlas_edition_id
   WHERE m.external_id = ANY (p_external_ids)
     AND l.seen_at > now() - interval '6 hours'
$function$;

CREATE OR REPLACE FUNCTION public.topshot_listed_census()
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH f AS (
    SELECT count(m.rpc_edition_id)                              AS editions_read,
           count(m.rpc_edition_id) FILTER (WHERE l.num_listed > 0) AS editions_listed,
           COALESCE(sum(l.num_listed), 0)                       AS copies_listed,
           min(l.seen_at)                                       AS oldest_seen_at,
           max(l.seen_at)                                       AS newest_seen_at
      FROM public.topshot_atlas_edition_listed l
      LEFT JOIN public.topshot_atlas_edition_map m ON m.atlas_edition_id = l.atlas_edition_id
     WHERE l.seen_at > now() - interval '6 hours'
  ), k AS (
    SELECT count(*) AS editions_known FROM public.topshot_atlas_edition_map
  )
  SELECT jsonb_build_object(
           'editions_known',  k.editions_known,
           'editions_read',   f.editions_read,
           'editions_listed', f.editions_listed,
           'copies_listed',   f.copies_listed,
           'oldest_seen_at',  f.oldest_seen_at,
           'newest_seen_at',  f.newest_seen_at,
           'age_hours',       CASE WHEN f.oldest_seen_at IS NULL THEN NULL
                                   ELSE round((extract(epoch FROM (now() - f.oldest_seen_at)) / 3600.0)::numeric, 2) END
         )
    FROM f, k
$function$;

REVOKE ALL ON FUNCTION public.get_topshot_listed_counts(text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_topshot_listed_counts(text[]) TO service_role;
REVOKE ALL ON FUNCTION public.topshot_listed_census() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.topshot_listed_census() TO service_role;