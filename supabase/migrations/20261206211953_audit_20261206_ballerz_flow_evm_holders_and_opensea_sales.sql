-- audit_20261206_ballerz_flow_evm_holders_and_opensea_sales
--
-- BALLERZ on Flow EVM (Trevor 2026-12-06 1:14 PM PT: "Are you picking up on ballerz sales on
-- opensea?" — RPC was not). Gaia NFTs bridged to Flow EVM (ERC-721 0x798b…fAb6) can be listed on
-- OpenSea; lib/flow-items/evm.ts reads their holders and OpenSea (Seaport) sales once a day.
--   1. flow_item_sales.venue accepts 'opensea_flow_evm'. Its rows carry an EVM transaction hash
--      (0x + 64 hex), EVM addresses and an EVM block number in block_height.
--   2. A Baller on EVM is stored in flow_items with a 0x + 40-hex holder_address. The holder
--      board and the team summary rank Cadence wallets only (a binder cannot open an EVM
--      address) and the board counts the EVM ones apart as evm_held.
--   (The lane's cadence watch is added by a later migration, after its first real run.)
--
-- anon-exec: unchanged (get_ballerz_holder_board) — CREATE OR REPLACE of an existing fn; ACL preserved, verified has_function_privilege('anon', oid, 'EXECUTE') = false on 2026-12-06.
-- anon-exec: unchanged (get_ballerz_team_summary) — CREATE OR REPLACE of an existing fn; ACL preserved, verified has_function_privilege('anon', oid, 'EXECUTE') = false on 2026-12-06.
-- Base checked: live prosrc of both read immediately before this file was written (md5 9a3996c4… / 6b0bd05e…),
-- equal to 20261206195645 and 20261206190218.
-- Revert: re-apply both functions from those two files; delete the 'opensea_flow_evm' sales and restore the 4-venue CHECK.

set local lock_timeout = '3s';

alter table public.flow_item_sales drop constraint flow_item_sales_venue_check;
alter table public.flow_item_sales add constraint flow_item_sales_venue_check
  check (venue = any (array['dapper_storefront_v1'::text, 'dapper_storefront_v2'::text, 'dapper_offers_v2'::text, 'flowty_storefront_v2'::text, 'opensea_flow_evm'::text]));

create or replace function public.get_ballerz_holder_board(p_limit integer default 25)
returns jsonb
language sql stable
set search_path = public, pg_temp
as $$
  with h as (
    select i.holder_address, i.holder_checked_at, t.overall, t.team
    from flow_items i
    join ballerz_templates t on t.template_id = i.template_id and t.minted > 0
    where i.collection_id = '8ea6e910-7755-4130-8372-59693ee9b187' and i.kind = 'baller' and i.holder_address is not null
      and length(i.holder_address) = 18
      and not exists (select 1 from flowty_excluded_addresses x where lower(x.address) = i.holder_address)
  ), g as (
    select holder_address, count(*) n, max(overall) best_overall, count(distinct team) teams from h group by holder_address
  )
  select jsonb_build_object(
    'total', (select count(*) from ballerz_templates where minted > 0),
    'located', (select count(*) from h),
    'holders', (select count(*) from g),
    'system_held', (select count(*) from flow_items i
                    join ballerz_templates t on t.template_id = i.template_id and t.minted > 0
                    where i.collection_id = '8ea6e910-7755-4130-8372-59693ee9b187' and i.kind = 'baller' and i.holder_address is not null
                      and exists (select 1 from flowty_excluded_addresses x where lower(x.address) = i.holder_address)),
    'evm_held', (select count(*) from flow_items i
                 join ballerz_templates t on t.template_id = i.template_id and t.minted > 0
                 where i.collection_id = '8ea6e910-7755-4130-8372-59693ee9b187' and i.kind = 'baller' and length(i.holder_address) = 42),
    'evm_wallets', (select count(distinct i.holder_address) from flow_items i
                    join ballerz_templates t on t.template_id = i.template_id and t.minted > 0
                    where i.collection_id = '8ea6e910-7755-4130-8372-59693ee9b187' and i.kind = 'baller' and length(i.holder_address) = 42),
    'oldest_check', (select min(holder_checked_at) from h),
    'newest_check', (select max(holder_checked_at) from h),
    'top', (select coalesce(jsonb_agg(jsonb_build_object(
              'holder_address', holder_address, 'ballerz', n, 'best_overall', best_overall, 'teams', teams,
              'username', (select u.username from wallet_usernames u where u.wallet_addr = g2.holder_address)) order by n desc, holder_address), '[]'::jsonb)
            from (select * from g order by n desc, holder_address limit greatest(least(p_limit, 100), 1)) g2)
  )
$$;

create or replace function public.get_ballerz_team_summary(p_team text)
returns jsonb
language sql stable
set search_path = public, pg_temp
as $$
  with b as (
    select template_id, baller_number, overall from ballerz_templates where minted > 0 and team = p_team
  ), h as (
    select i.holder_address
    from flow_items i join b on b.template_id = i.template_id
    where i.collection_id = '8ea6e910-7755-4130-8372-59693ee9b187' and i.kind = 'baller' and i.holder_address is not null
      and length(i.holder_address) = 18
      and not exists (select 1 from flowty_excluded_addresses x where lower(x.address) = i.holder_address)
  ), g as (select holder_address, count(*) n from h group by holder_address)
  select case when not exists (select 1 from b) then null else jsonb_build_object(
    'team', p_team,
    'ballerz', (select count(*) from b),
    'avg_overall', (select round(avg(overall), 1) from b),
    'best_overall', (select max(overall) from b),
    'located', (select count(*) from h),
    'holders', (select count(*) from g),
    'top', (select coalesce(jsonb_agg(jsonb_build_object('holder_address', holder_address, 'ballerz', n,
              'username', (select u.username from wallet_usernames u where u.wallet_addr = g2.holder_address)) order by n desc, holder_address), '[]'::jsonb)
            from (select * from g order by n desc, holder_address limit 5) g2)
  ) end
$$;
