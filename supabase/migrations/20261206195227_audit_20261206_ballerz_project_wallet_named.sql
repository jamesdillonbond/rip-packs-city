-- 2026-12-06 (PT) · BALLERZ: the project's own wallet is named, not ranked as a collector.
--
-- 0x9eef2e4511390ce4 is a Gaia set creator / allowed minter (Gaia.getSetInfo(...).creator and
-- returnAllowedAccounts(), read on chain 12-06). It holds 4,808 Gaia NFTs: 23 of the 25 Gaia set 3
-- Ballerz and 4,779 Bryson DeChambeau NFTs. It joins flowty_excluded_addresses (the "system
-- accounts are not collectors" list every holder board already reads), and get_baller_profile
-- returns that list's label so a Baller's page says whose wallet it is.
--
-- anon-exec: unchanged (get_baller_profile) — CREATE OR REPLACE of an existing fn; ACL preserved, verified has_function_privilege('anon', oid, 'EXECUTE') = false on 2026-12-06.
-- Base checked: live prosrc read immediately before this file was written and equal to 20261206175744's body.
-- Revert: delete from public.flowty_excluded_addresses where address = '0x9eef2e4511390ce4';
--         re-apply get_baller_profile from 20261206175744_audit_20261206_ballerz_holder_census_and_baller_pages.sql.

insert into public.flowty_excluded_addresses (address, label, reason)
values ('0x9eef2e4511390ce4', 'BALLERZ project wallet', 'Gaia set creator / allowed minter; holds unsold Gaia NFTs — not a collector')
on conflict (address) do nothing;

create or replace function public.get_baller_profile(p_template_id bigint)
returns jsonb
language sql stable
set search_path = public, pg_temp
as $$
  with b as (
    select template_id, set_id, baller_number, title, team, role, body, hair, jersey, accessories, jersey_number,
           shooting, playmaking, defense, dunks, image_url, overall
    from ballerz_templates where minted > 0
  ), me as (select * from b where template_id = p_template_id),
  nft as (
    select i.nft_id, i.holder_address, i.holder_checked_at
    from flow_items i
    where i.collection_id = '8ea6e910-7755-4130-8372-59693ee9b187' and i.kind = 'baller' and i.template_id = p_template_id
    order by i.holder_checked_at desc nulls last limit 1
  )
  select case when not exists (select 1 from me) then null else jsonb_build_object(
    'baller', (select to_jsonb(me) from me),
    'total', (select count(*) from b),
    'ranks', (select jsonb_build_object(
      'overall', (select count(*) + 1 from b where b.overall > me.overall),
      'shooting', (select count(*) + 1 from b where b.shooting > me.shooting),
      'playmaking', (select count(*) + 1 from b where b.playmaking > me.playmaking),
      'defense', (select count(*) + 1 from b where b.defense > me.defense),
      'dunks', (select count(*) + 1 from b where b.dunks > me.dunks)) from me),
    'counts', (select jsonb_build_object(
      'team', (select count(*) from b where b.team is not distinct from me.team),
      'role', (select count(*) from b where b.role is not distinct from me.role),
      'body', (select count(*) from b where b.body is not distinct from me.body),
      'hair', (select count(*) from b where b.hair is not distinct from me.hair),
      'jersey', (select count(*) from b where b.jersey is not distinct from me.jersey),
      'accessories', (select count(*) from b where b.accessories is not distinct from me.accessories)) from me),
    'team_rank', (select count(*) + 1 from b, me where b.team is not distinct from me.team and b.overall > me.overall),
    'nft', (select jsonb_build_object(
      'nft_id', nft.nft_id, 'holder_address', nft.holder_address, 'holder_checked_at', nft.holder_checked_at,
      'username', (select u.username from wallet_usernames u where u.wallet_addr = nft.holder_address),
      'label', (select x.label from flowty_excluded_addresses x where lower(x.address) = nft.holder_address)) from nft),
    'sales', (select jsonb_build_object('n', count(*), 'last_price_usd', (array_agg(s.price_usd order by s.sold_at desc))[1], 'last_sold_at', max(s.sold_at))
              from flow_item_sales s, nft
              where s.collection_id = '8ea6e910-7755-4130-8372-59693ee9b187' and s.kind = 'baller' and s.nft_id = nft.nft_id)
  ) end
$$;
