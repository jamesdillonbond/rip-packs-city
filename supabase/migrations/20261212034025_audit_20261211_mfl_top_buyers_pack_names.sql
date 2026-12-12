-- audit_20261211_mfl_top_buyers_pack_names
--
-- MFL overview: the biggest buyers of the last N days (2026-12-11) — the "top buyers" read the other
-- collections' Analytics pages have. Counts every purchase RPC recorded: resales of Players, Clubs and
-- Packs, plus Packs bought from MFL itself (shown separately). One-cent wallet-to-wallet transfers
-- (price <= $0.02 on a resale) are left out, as in every other MFL total. Accounts on
-- flowty_excluded_addresses and MFL's own accounts are left out of the ranking.
--
-- Returns jsonb { days, buyers, usd, top: [ { address, username, usd, purchases, players, clubs,
-- packs_resale, packs_from_mfl_usd, biggest_usd, biggest: { kind, nft_id, name } } ] }.
--
-- 2026-12-11 follow-up: a Pack's biggest-buy name falls back to its type (flow_items has no Pack names).
-- anon-exec: unchanged (get_mfl_top_buyers) — CREATE OR REPLACE of an existing fn; ACL preserved (revoked in 20261212033404), verified anon=false.
-- Revert: drop function public.get_mfl_top_buyers(integer, integer);

create or replace function public.get_mfl_top_buyers(p_days integer default 7, p_limit integer default 10)
returns jsonb
language sql
stable
set search_path = public
as $$
  with s as materialized (
    select s.buyer_address as address, s.kind, s.nft_id, s.price_usd, s.is_primary, s.sold_at
    from flow_item_sales s
    where s.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4'
      and s.sold_at >= now() - make_interval(days => greatest(1, least(coalesce(p_days, 7), 90)))
      and s.buyer_address is not null
      and (s.is_primary or s.price_usd > 0.02)
      and s.buyer_address not in ('0xff8d2bbed8164db0', '0x15e71a9f7fe7d53d')
      and not exists (select 1 from flowty_excluded_addresses x where lower(x.address) = s.buyer_address)
  ), b as (
    select s.address, sum(s.price_usd) as usd, count(*) as purchases,
           count(*) filter (where s.kind = 'player' and not s.is_primary) as players,
           count(*) filter (where s.kind = 'club' and not s.is_primary) as clubs,
           count(*) filter (where s.kind = 'pack' and not s.is_primary) as packs_resale,
           coalesce(sum(s.price_usd) filter (where s.is_primary), 0) as packs_from_mfl_usd
    from s group by s.address
  ), t as (
    select b.* from b order by b.usd desc, b.address limit greatest(1, least(coalesce(p_limit, 10), 50))
  )
  select jsonb_build_object(
    'days', greatest(1, least(coalesce(p_days, 7), 90)),
    'buyers', (select count(*) from b),
    'usd', (select round(coalesce(sum(usd), 0), 2) from b),
    'top', coalesce((
      select jsonb_agg(jsonb_build_object(
        'address', t.address,
        'username', (select u.username from wallet_usernames u where u.wallet_addr = t.address limit 1),
        'usd', round(t.usd, 2), 'purchases', t.purchases, 'players', t.players, 'clubs', t.clubs,
        'packs_resale', t.packs_resale, 'packs_from_mfl_usd', round(t.packs_from_mfl_usd, 2),
        'biggest_usd', round(big.price_usd, 2),
        'biggest', jsonb_build_object('kind', big.kind, 'nft_id', big.nft_id,
                                      'name', coalesce(
                                        (select f.name from flow_items f where f.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and f.kind = big.kind and f.nft_id = big.nft_id),
                                        -- a Pack has no name on flow_items; its type does (read from its mint)
                                        case when big.kind = 'pack' then (select pt.name from mfl_pack_mints m join mfl_pack_templates pt on pt.id = m.template_id where m.pack_id = big.nft_id) end)))
        order by t.usd desc, t.address)
      from t
      cross join lateral (select s.kind, s.nft_id, s.price_usd from s where s.address = t.address order by s.price_usd desc, s.sold_at desc limit 1) big
    ), '[]'::jsonb)
  )
$$;

