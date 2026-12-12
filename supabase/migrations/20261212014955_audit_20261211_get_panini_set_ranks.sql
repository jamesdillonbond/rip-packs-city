-- audit_20261211_get_panini_set_ranks
-- 2026-12-11 ~6 PM PT (Cowork cloud). Panini Sets tab: where a username stands in each set of a product — players held
-- of the set's players, and rank among every holder (1 + holders with more players). Reads the working counts that
-- refresh_panini_set_completers_step keeps (panini_set_owner_counts; sets of 5+ players, from panini_set_completers),
-- so it is as fresh as the owner cycle (one pass a day). Read by /api/panini-set-progress (service role).
-- Revert: DROP FUNCTION public.get_panini_set_ranks(text, integer);

CREATE OR REPLACE FUNCTION public.get_panini_set_ranks(p_username text, p_product_set_id integer)
RETURNS TABLE(set_name text, players integer, owned_players integer, rank integer, holders integer, counted_at timestamptz)
LANGUAGE sql
STABLE
SET search_path TO 'public'
AS $function$
  WITH me AS (
    SELECT c.set_name, max(c.owned) AS owned
      FROM panini_set_owner_counts c
     WHERE c.product_set_id = p_product_set_id AND lower(c.owner) = lower(p_username)
     GROUP BY c.set_name
  )
  SELECT m.set_name,
         sc.cards,
         m.owned,
         (1 + (SELECT count(*) FROM panini_set_owner_counts o
                WHERE o.product_set_id = p_product_set_id AND o.set_name = m.set_name AND o.owned > m.owned))::int,
         (SELECT count(*) FROM panini_set_owner_counts o
           WHERE o.product_set_id = p_product_set_id AND o.set_name = m.set_name)::int,
         (SELECT st.last_cycle_completed_at FROM panini_set_completers_state st WHERE st.id = 1)
    FROM me m
    JOIN panini_set_completers sc ON sc.product_set_id = p_product_set_id AND sc.set_name = m.set_name
$function$;

-- anon-exec: revoked (get_panini_set_ranks) — new function over a table with no anon policy; service_role only (the route reads it).
REVOKE EXECUTE ON FUNCTION public.get_panini_set_ranks(text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_panini_set_ranks(text, integer) TO service_role;
