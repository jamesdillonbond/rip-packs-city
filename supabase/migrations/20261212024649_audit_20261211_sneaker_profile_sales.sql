-- audit_20261211_sneaker_profile_sales
-- get_sneaker_profile gains 'sales' (count, last price, date and venue) now that Sneaker sales are recorded
-- (Dapper market from 2026-12-11 + the backfill; OpenSea via the EVM lane). Same shape as get_baller_profile's.
-- anon-exec: unchanged (get_sneaker_profile) — CREATE OR REPLACE of an existing fn, same signature; ACL preserved, verified has_function_privilege(anon)=false 2026-12-11.
-- Revert: re-apply the get_sneaker_profile body from 20261212010444_audit_20261211_sneakerz_catalog.sql.
set local lock_timeout = '3s';

create or replace function public.get_sneaker_profile(p_template_id bigint)
returns jsonb
language sql stable
set search_path = public, pg_temp
as $$
  with s as (
    select template_id, set_id, sneaker_number, title, rarity, design, style, enhancement, accessory, background, team, dripfactor, jump, image_url
    from sneakerz_templates where minted > 0
  ), me as (select * from s where template_id = p_template_id),
  nft as (
    select i.nft_id, i.holder_address, i.holder_checked_at
    from flow_items i
    where i.collection_id = '8ea6e910-7755-4130-8372-59693ee9b187' and i.kind = 'sneaker' and i.template_id = p_template_id
    order by i.holder_checked_at desc nulls last limit 1
  )
  select case when not exists (select 1 from me) then null else jsonb_build_object(
    'sneaker', (select to_jsonb(me) from me),
    'total', (select count(*) from s),
    'jump_rank', (select count(*) + 1 from s, me where s.jump > me.jump),
    'counts', (select jsonb_build_object(
      'rarity', (select count(*) from s where s.rarity is not distinct from me.rarity),
      'design', (select count(*) from s where s.design is not distinct from me.design),
      'enhancement', (select count(*) from s where s.enhancement is not distinct from me.enhancement),
      'accessory', (select count(*) from s where s.accessory is not distinct from me.accessory),
      'background', (select count(*) from s where s.background is not distinct from me.background),
      'dripfactor', (select count(*) from s where s.dripfactor is not distinct from me.dripfactor),
      'team', (select count(*) from s where me.team is not null and s.team = me.team)) from me),
    'nft', (select jsonb_build_object(
      'nft_id', nft.nft_id, 'holder_address', nft.holder_address, 'holder_checked_at', nft.holder_checked_at,
      'username', (select u.username from wallet_usernames u where u.wallet_addr = nft.holder_address),
      'label', (select x.label from flowty_excluded_addresses x where lower(x.address) = nft.holder_address)) from nft),
    'sales', (select jsonb_build_object('n', count(*), 'last_price_usd', (array_agg(x.price_usd order by x.sold_at desc))[1], 'last_sold_at', max(x.sold_at), 'last_venue', (array_agg(x.venue order by x.sold_at desc))[1])
              from flow_item_sales x, nft
              where x.collection_id = '8ea6e910-7755-4130-8372-59693ee9b187' and x.kind = 'sneaker' and x.nft_id = nft.nft_id)
  ) end
$$;
