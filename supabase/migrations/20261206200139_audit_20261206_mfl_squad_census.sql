-- audit_20261206_mfl_squad_census
--
-- Who holds MFL. `flow_items.holder_address` is stamped only when RPC reads an item (a sale or a
-- pull), so it cannot say how big anyone's squad is. MFL's collections expose getLength()
-- publicly, and one script answers for 1,000 addresses in ~0.4 s (measured 2026-12-06), so the
-- daily census asks every Flow wallet RPC knows (flow_wallet_candidates, the BALLERZ census's
-- list) how many MFL Players, Clubs and Packs it holds (lib/flow-items/mfl-census.ts,
-- /api/flow-items-indexer?mode=mfl-census, pipeline `mfl-squad-census`).
--
-- COUNTS per wallet, not a row per NFT: ~420k Players exist and their traits are read elsewhere.
-- ⚠ A census of the wallets RPC knows, not of the chain: every reader says "found", never "all".
--
--  mfl_wallet_holdings      one row per wallet that holds (or held) MFL items. RLS, no anon policy.
--  get_mfl_squad_board(n)   jsonb: holders and items found, system-held counts, check times and
--                           the top n squads by Players. MFL's own accounts (pack distribution
--                           0xff8d2bbed8164db0, publisher 0x15e71a9f7fe7d53d) and
--                           flowty_excluded_addresses are system accounts, not collectors.
--
-- anon-exec: revoked (get_mfl_squad_board) — service_role only; it reads mfl_wallet_holdings, which has no anon policy.
-- Revert: drop function public.get_mfl_squad_board(integer); drop table public.mfl_wallet_holdings;

set local lock_timeout = '3s';

create table if not exists public.mfl_wallet_holdings (
  address text primary key,
  players integer not null default 0,
  clubs integer not null default 0,
  packs integer not null default 0,
  checked_at timestamptz not null,
  first_seen_at timestamptz not null default now()
);
create index if not exists mfl_wallet_holdings_players on public.mfl_wallet_holdings (players desc) where players > 0;

alter table public.mfl_wallet_holdings enable row level security;
revoke all on public.mfl_wallet_holdings from anon, authenticated;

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
            or exists (select 1 from flowty_excluded_addresses x where lower(x.address) = w.address)) as system
    from mfl_wallet_holdings w
    where w.players + w.clubs + w.packs > 0
  ), c as (
    select * from h where not system
  )
  select jsonb_build_object(
    'holders', (select count(*) from c),
    'player_holders', (select count(*) from c where players > 0),
    'players', (select coalesce(sum(players), 0) from c),
    'clubs', (select coalesce(sum(clubs), 0) from c),
    'packs', (select coalesce(sum(packs), 0) from c),
    'system_players', (select coalesce(sum(players), 0) from h where system),
    'system_packs', (select coalesce(sum(packs), 0) from h where system),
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
  'MFL squads RPC has FOUND in the wallets it knows (not every holder): holders, Players / Clubs / Packs found, what MFL''s own accounts hold, check times, and the top squads by Players with the Dapper username when RPC knows it.';

revoke execute on function public.get_mfl_squad_board(integer) from public, anon, authenticated;
grant execute on function public.get_mfl_squad_board(integer) to service_role;
