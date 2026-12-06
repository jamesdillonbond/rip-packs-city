-- audit_20261206_mfl_squad_board_unranked
--
-- First census (2026-12-06 12:24 PM PT, 300,172 wallets, 0 failed batches) put one account on top
-- of "Biggest squads RPC found" that RPC cannot call a collector: 0x6fec8986261ecf49 holds 14,163
-- Players, no Clubs, no Packs, has never bought or sold an MFL item in RPC's history, and carries
-- 22 signing keys (a collector's Dapper account carries one or two; MFL's distributor carries
-- 4,400). RPC does not know whose it is, so it is neither ranked as a squad nor counted as MFL's:
-- the board reports it separately (unranked_players / unranked_accounts) and the page says so.
-- ⚠ Evidence, not identity: remove an address from the list the day it is identified either way.
--
-- anon-exec: revoked (get_mfl_squad_board) — service_role only; it reads mfl_wallet_holdings, which has no anon policy.
-- Revert: re-apply get_mfl_squad_board from 20261206200139_audit_20261206_mfl_squad_census.sql.

set local lock_timeout = '3s';

create or replace function public.get_mfl_squad_board(p_limit integer default 25)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  with h as (
    select w.address, w.players, w.clubs, w.packs, w.checked_at,
           (w.address in ('0xff8d2bbed8164db0', '0x15e71a9f7fe7d53d')
            or exists (select 1 from flowty_excluded_addresses x where lower(x.address) = w.address)) as system,
           (w.address in ('0x6fec8986261ecf49')) as unranked
    from mfl_wallet_holdings w
    where w.players + w.clubs + w.packs > 0
  ), c as (
    select * from h where not system and not unranked
  )
  select jsonb_build_object(
    'holders', (select count(*) from c),
    'player_holders', (select count(*) from c where players > 0),
    'players', (select coalesce(sum(players), 0) from c),
    'clubs', (select coalesce(sum(clubs), 0) from c),
    'packs', (select coalesce(sum(packs), 0) from c),
    'system_players', (select coalesce(sum(players), 0) from h where system),
    'system_packs', (select coalesce(sum(packs), 0) from h where system),
    'unranked_players', (select coalesce(sum(players), 0) from h where unranked and not system),
    'unranked_accounts', (select count(*) from h where unranked and not system),
    'oldest_check', (select min(checked_at) from c),
    'newest_check', (select max(checked_at) from c),
    'top', (select coalesce(jsonb_agg(jsonb_build_object(
              'address', t.address, 'players', t.players, 'clubs', t.clubs, 'packs', t.packs,
              'username', (select u.username from wallet_usernames u where u.wallet_addr = t.address limit 1))
              order by t.players desc, t.clubs desc, t.address), '[]'::jsonb)
            from (select * from c where players > 0 order by players desc, clubs desc, address limit greatest(least(p_limit, 100), 1)) t)
  )
$$;

comment on function public.get_mfl_squad_board(integer) is
  'MFL squads RPC has FOUND in the wallets it knows (not every holder): holders, Players / Clubs / Packs found, what MFL''s own accounts hold, what sits in accounts RPC cannot tell from a service account (unranked), check times, and the top squads by Players with the Dapper username when RPC knows it.';

revoke execute on function public.get_mfl_squad_board(integer) from public, anon, authenticated;
grant execute on function public.get_mfl_squad_board(integer) to service_role;
