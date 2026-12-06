-- audit_20261206_mfl_catalog_refresh_list_and_discovery
--
-- The first full catalog walk (2026-12-06 2:37–2:48 PM PT) read 416,455 Players against a chain
-- supply of 421,335. The 4,880 it missed were exactly the held Player ids outside the two id
-- ranges the walk had been given (744 near 465k–480k, 4,136 in 690,000–700,000): a static range
-- list is a guess about where MFL mints, and it was wrong the day it was written.
--
-- So the daily walk no longer owns an id range:
--   REFRESH   get_mfl_catalog_slice(slice)       the ids RPC already knows, a seventh a day
--   DISCOVER  get_mfl_uncataloged_held_ids(n)    ids the squad census found in a wallet that
--                                                flow_items lacks — a newly minted Player sits in
--                                                MFL's distribution account first, so it is found
--                                                the day after it is minted, wherever its id is
-- (CLAUDE.md: "DISCOVERY must not double as the REFRESH list".) The run still reports
-- chain_supply beside players_known; what stays uncounted is a Player minted straight into a
-- wallet RPC does not know.
--
-- anon-exec: revoked (get_mfl_catalog_slice) — service_role only, like every other flow_items reader.
-- anon-exec: revoked (get_mfl_uncataloged_held_ids) — service_role only; it reads mfl_wallet_holdings, which has no anon policy.
-- Revert: drop function public.get_mfl_catalog_slice(integer, integer); drop function public.get_mfl_uncataloged_held_ids(integer);

set local lock_timeout = '3s';

create or replace function public.get_mfl_catalog_slice(p_slice integer, p_slices integer default 7)
returns bigint[]
language sql
stable
security invoker
set search_path = public
as $$
  select coalesce(array_agg(f.nft_id order by f.nft_id), '{}')
  from flow_items f
  where f.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and f.kind = 'player'
    and (f.nft_id / 500) % greatest(p_slices, 1) = ((p_slice % greatest(p_slices, 1)) + greatest(p_slices, 1)) % greatest(p_slices, 1)
$$;

create or replace function public.get_mfl_uncataloged_held_ids(p_limit integer default 20000)
returns bigint[]
language sql
stable
security invoker
set search_path = public
as $$
  select coalesce(array_agg(x.pid order by x.pid), '{}')
  from (
    select distinct pid
    from mfl_wallet_holdings w cross join lateral unnest(w.player_ids) as pid
    where not exists (select 1 from flow_items f where f.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and f.kind = 'player' and f.nft_id = pid)
    order by pid
    limit greatest(least(p_limit, 100000), 1)
  ) x
$$;

comment on function public.get_mfl_catalog_slice(integer, integer) is
  'The MFL Player ids RPC already knows that belong to one refresh slice (blocks of 500 ids, block % p_slices). The catalog''s REFRESH list — discovery is get_mfl_uncataloged_held_ids and the sales / pulls lane.';
comment on function public.get_mfl_uncataloged_held_ids(integer) is
  'MFL Player ids found in a wallet by the squad census that flow_items does not have yet. The catalog''s DISCOVERY list: a newly minted Player sits in MFL''s distribution account first, so it appears here the day after it is minted.';

revoke execute on function public.get_mfl_catalog_slice(integer, integer) from public, anon, authenticated;
grant execute on function public.get_mfl_catalog_slice(integer, integer) to service_role;
revoke execute on function public.get_mfl_uncataloged_held_ids(integer) from public, anon, authenticated;
grant execute on function public.get_mfl_uncataloged_held_ids(integer) to service_role;
