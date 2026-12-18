-- audit_20261218_topshot_listed_counts_joins_the_id_list_instead_of_scanning_it
-- Applied 2026-12-18 (PT) from a claude.ai cloud chat; the minute is in docs/overnight/ledger.md.
--
-- WHY. get_topshot_listed_counts (20261218215948, twenty minutes old, no caller yet) filtered the
-- edition map with `external_id = ANY (p_external_ids)`. Inside a SQL function the array is a
-- parameter, not a constant, so Postgres compares every one of the map's ~15,500 rows against
-- every id in the list. Measured on production before any caller shipped:
--     50 ids   26 ms        500 ids   222 ms
-- The Market tab asks for a page of 50 by default and up to 1,000. Joining the id list instead
-- lets the planner hash it once:
--     50 ids    3 ms        500 ids     8 ms      (same rows returned: 50 and 500)
--
-- WHAT. Same signature, same answer, same freshness rule. The id list is de-duplicated first, so
-- an id passed twice is still answered once. A NULL or empty list answers nothing.
--
-- anon-exec: unchanged (get_topshot_listed_counts) -- CREATE OR REPLACE of an existing function, same signature; ACL preserved (anon and authenticated EXECUTE false, service_role true, read back after the apply).
--
-- REVERT. Re-apply the function body from 20261218215948 (the ANY form). Slower, same answer.

CREATE OR REPLACE FUNCTION public.get_topshot_listed_counts(p_external_ids text[])
RETURNS TABLE(external_id text, num_listed integer, seen_at timestamp with time zone)
LANGUAGE sql
STABLE
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT m.external_id, l.num_listed, l.seen_at
    FROM (SELECT DISTINCT x.id FROM unnest(p_external_ids) AS x(id)) k
    JOIN public.topshot_atlas_edition_map m ON m.external_id = k.id
    JOIN public.topshot_atlas_edition_listed l ON l.atlas_edition_id = m.atlas_edition_id
   WHERE l.seen_at > now() - interval '6 hours'
$function$;