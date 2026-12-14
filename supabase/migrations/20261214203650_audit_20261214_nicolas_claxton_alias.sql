-- audit_20261214_nicolas_claxton_alias
--
-- Hardcourt lists Nic Claxton (nba_players "Nic Claxton", CHI, 3a80ad28-ee02-4cde-95e6-ac06fc73bb47)
-- under his full given name "Nicolas Claxton". The daily Hardcourt lineup run on 2026-12-14 could
-- not score him ("missing"). The league's spelling is an alias, never a rename. Normalized key
-- checked live: 'nicolasclaxton' matches no nba_players name and no existing alias.
--
-- Revert:
--   delete from public.nba_player_aliases where alias_normalized = 'nicolasclaxton' and source = 'manual';
set local lock_timeout = '3s';

insert into public.nba_player_aliases (nba_player_id, alias_normalized, source)
select v.id, public.normalize_player_name(v.alias), 'manual'
  from (values ('3a80ad28-ee02-4cde-95e6-ac06fc73bb47'::uuid, 'Nicolas Claxton')) v(id, alias)
 where exists (select 1 from public.nba_players p where p.id = v.id)
on conflict (alias_normalized) do nothing;
