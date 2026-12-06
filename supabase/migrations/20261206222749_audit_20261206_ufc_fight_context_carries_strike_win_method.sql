-- audit_20261206_ufc_fight_context_carries_strike_win_method — the ESPN answer also carries UFC Strike's "Win Method".
--
-- 2026-12-06 2:27 PM PT (Cowork cloud; Trevor: "Keep going").
-- ESPN's scoreboard carries no method, so the slab took it from the set name ("UFC 303 KO TKO" → KO/TKO,
-- "… SUBMISSION" → SUB). Sets named STRIKING / GRAPPLING name none, so a decision win showed Result, Round and
-- Time with no method. UFC Strike's own token trait has it (first 138 editions read: KO/TKO 86, Submission 34,
-- Decision 12, none 6). get_ufc_moment_fight_context now returns win_method beside ESPN's fields (NULL when the
-- edition has no traits row yet); lib/slab-stats.ts shows it only on a win and only when the set name names none.
-- The fallback arm (source 'ufc_strike') is unchanged.
--
-- Revert: re-apply the function from 20261206203316_audit_20261206_ufc_fight_context_from_strike_traits.sql.

CREATE OR REPLACE FUNCTION public.get_ufc_moment_fight_context(p_edition_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
declare
  v jsonb;
  t public.ufc_aptos_edition_traits%rowtype;
begin
  v := public.get_ufc_moment_fight(p_edition_id);
  select x.* into t from public.ufc_aptos_edition_traits x where x.edition_id = p_edition_id;
  if v is not null then
    -- ESPN carries no method. UFC Strike's own "Win Method" trait rides along (NULL when there is no traits row);
    -- the slab shows it only on a win, where the set name names no method ("Decision").
    return v || jsonb_build_object('source', 'espn', 'win_method', t.win_method);
  end if;
  if t.edition_id is null or t.opponent_name is null then
    return null;
  end if;
  return jsonb_build_object(
    'source', 'ufc_strike',
    'opponent_name', t.opponent_name,
    'weight_class', t.weight_class,
    'event_name', t.event_name,
    'win_method', t.win_method
  );
end
$$;
-- anon-exec: unchanged (get_ufc_moment_fight_context) — CREATE OR REPLACE of an existing fn; ACL preserved, verified has_function_privilege('anon')=false.
