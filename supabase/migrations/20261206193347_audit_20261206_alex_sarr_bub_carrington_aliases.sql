-- audit_20261206_alex_sarr_bub_carrington_aliases
--
-- Hardcourt names two players by their full given names: "Alexandre Sarr" (nba_players "Alex Sarr",
-- WAS, fb48b279-9f79-43db-8ce1-9f232edb8a98) and "Carlton Carrington" (nba_players "Bub Carrington",
-- WAS, 0ababd16-bd26-49ce-bebb-1a3e48edc590). The daily Hardcourt lineup run on 2026-12-06 could not
-- score either ("missing"). The league's spelling is an alias, never a rename. Normalized keys checked
-- live: 'alexandresarr' and 'carltoncarrington' match no nba_players name and no existing alias.
--
-- Revert:
--   delete from public.nba_player_aliases
--    where alias_normalized in ('alexandresarr', 'carltoncarrington') and source = 'manual';
set local lock_timeout = '3s';

insert into public.nba_player_aliases (nba_player_id, alias_normalized, source)
select v.id, public.normalize_player_name(v.alias), 'manual'
  from (values ('fb48b279-9f79-43db-8ce1-9f232edb8a98'::uuid, 'Alexandre Sarr'),
               ('0ababd16-bd26-49ce-bebb-1a3e48edc590'::uuid, 'Carlton Carrington')) v(id, alias)
 where exists (select 1 from public.nba_players p where p.id = v.id)
on conflict (alias_normalized) do nothing;
