-- audit_20261211_get_panini_one_away_sets
-- 2026-12-11 evening (Cowork cloud; Trevor: "Do it all"). For a Panini username: how many ranked sets it has completed,
-- and every set it is ONE player away from, with the missing player and an edition of that player in the set
-- (the Sets tab's "One card away" card + concierge). Reads panini_set_owner_counts / panini_set_completers (built by
-- the owner-sliced refresh) and the user's own serials via idx_panini_serials_owner_lower_cover. Counts are floors.
-- Superseded the same minute by 20261212035139 (lists only sets the live read shows exactly one player short).
-- Revert: DROP FUNCTION public.get_panini_one_away_sets(text, integer);
create or replace function public.get_panini_one_away_sets(p_username text, p_limit integer default 50)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with mine as materialized (
    select c.product_set_id, c.set_name, c.owned, z.cards, z.set_slug, z.product_name, z.holders, z.completers, z.computed_at
      from panini_set_owner_counts c
      join panini_set_completers z on z.product_set_id = c.product_set_id and z.set_name = c.set_name
     where lower(c.owner) = lower(p_username)
  ), away as materialized (
    select * from mine where owned = cards - 1
  ), held as materialized (
    select distinct e.product_set_id, e.set_name, e.player_name
      from panini_card_serials s
      join panini_editions e on e.external_id = s.edition_external_id
     where lower(s.owner) = lower(p_username) and s.owner <> '' and s.serial_state is distinct from 'BURNT'
       and exists (select 1 from away a where a.product_set_id = e.product_set_id and a.set_name = e.set_name)
  ), missing as (
    select a.product_set_id, a.set_name, a.set_slug, a.product_name, a.cards, a.holders, a.completers,
           e.player_name, min(e.external_id) as edition_external_id
      from away a
      join panini_editions e on e.product_set_id = a.product_set_id and e.set_name = a.set_name and e.player_name is not null
     where not exists (select 1 from held h where h.product_set_id = e.product_set_id and h.set_name = e.set_name and h.player_name = e.player_name)
     group by 1, 2, 3, 4, 5, 6, 7, 8
  )
  select jsonb_build_object(
    'completed', (select count(*) from mine where owned >= cards),
    'one_away', (select count(*) from away),
    'sets_held', (select count(*) from mine),
    'computed_at', (select max(computed_at) from mine),
    'sets', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.holders desc, x.product_name, x.set_name)
        from (select * from missing order by holders desc, product_name, set_name limit greatest(1, least(p_limit, 200))) x
    ), '[]'::jsonb)
  )
$$;

-- anon-exec: revoked (get_panini_one_away_sets) — new SECURITY DEFINER reader; service_role only.
revoke execute on function public.get_panini_one_away_sets(text, integer) from public, anon, authenticated;
grant execute on function public.get_panini_one_away_sets(text, integer) to service_role;
