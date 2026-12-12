-- audit_20261211_mfl_club_owner
--
-- MFL Club pages: who holds this Club and what that wallet holds (2026-12-11). A Club page said
-- nothing about its owner; the Player page has had a "Held by" line since 12-06. MFL assigns Players
-- to Clubs inside the game (not on chain), so this is the OWNER'S WALLET, never "this Club's squad".
--
-- Returns null when the Club is unknown or no holder is recorded. Otherwise:
--   address, checked_at + source ('wallet_check' = when RPC last saw the Club there; 'sale' = the
--   Club sold after that check, so the latest buyer, as of the sale), username, kind (same classes as
--   get_mfl_player_holder), clubs / players / best_overall / top11_avg / rated_85_plus / stats_at from
--   mfl_wallet_holdings (null when RPC has never counted that wallet), best: the wallet's 11 highest
--   rated Players RPC has read.
--
-- anon-exec: revoked (get_mfl_club_owner) — service_role only, like every other flow_items reader.
-- Revert: drop function public.get_mfl_club_owner(bigint);

create or replace function public.get_mfl_club_owner(p_club_id bigint)
returns jsonb
language sql
stable
set search_path = public
as $$
  with f as (
    select ci.holder_address, ci.holder_checked_at
    from flow_items ci
    where ci.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and ci.kind = 'club' and ci.nft_id = p_club_id
  ), s as (
    -- A Club that sold after RPC last saw its holder belongs to that sale's buyer.
    select s.buyer_address, s.sold_at
    from flow_item_sales s, f
    where s.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and s.kind = 'club' and s.nft_id = p_club_id
      and s.buyer_address is not null and (f.holder_checked_at is null or s.sold_at > f.holder_checked_at)
    order by s.sold_at desc
    limit 1
  ), c as (
    select coalesce((select s.buyer_address from s), f.holder_address) as address,
           coalesce((select s.sold_at from s), f.holder_checked_at) as checked_at,
           case when exists (select 1 from s) then 'sale' else 'wallet_check' end as source
    from f
    where coalesce((select s.buyer_address from s), f.holder_address) is not null
  ), w as (
    select h.* from mfl_wallet_holdings h, c where h.address = c.address
  )
  select jsonb_build_object(
    'address', c.address,
    'checked_at', c.checked_at,
    'source', c.source,
    'username', (select u.username from wallet_usernames u where u.wallet_addr = c.address limit 1),
    'kind', case
      when c.address in ('0xff8d2bbed8164db0', '0x15e71a9f7fe7d53d') then 'mfl'
      when c.address in ('0x6fec8986261ecf49') then 'unidentified'
      when exists (select 1 from flowty_excluded_addresses x where lower(x.address) = c.address) then 'system'
      else 'collector' end,
    'counted', exists (select 1 from w),
    'clubs', (select w.clubs from w),
    'players', (select w.players from w),
    'best_overall', (select w.best_overall from w),
    'top11_avg', (select w.top11_avg from w),
    'rated_85_plus', (select w.rated_85_plus from w),
    'stats_at', (select w.stats_at from w),
    'best', coalesce((
      select jsonb_agg(jsonb_build_object('nft_id', b.nft_id, 'name', b.name, 'overall', b.overall, 'positions', b.positions) order by b.overall desc, b.nft_id)
      from (
        select fi.nft_id, fi.name, fi.overall, fi.positions
        from w cross join lateral unnest(w.player_ids) as u(pid)
        join flow_items fi on fi.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and fi.kind = 'player' and fi.nft_id = u.pid
        where fi.overall is not null
        order by fi.overall desc, fi.nft_id
        limit 11
      ) b
    ), '[]'::jsonb)
  )
  from c
$$;

revoke execute on function public.get_mfl_club_owner(bigint) from public, anon, authenticated;
grant execute on function public.get_mfl_club_owner(bigint) to service_role;
