-- 2026-12-06 (PT) · BALLERZ holder census + a page for every Baller.
--
-- Why: ballerz.md "Next" 1 and 2 waited on Dune (a Gaia Deposit history) for (a) who holds
-- Ballerz and (b) the NFT id ↔ template map. Neither needs it: Gaia.Collection.getIDs() is
-- public, so scanning every Flow wallet RPC already knows (1,000 addresses per script, 0.4 s
-- measured 12-06) finds the holders, and each holder's collection gives NFT id → template.
-- A sample of 2,000 known wallets held 494 Gaia NFTs in 56 wallets.
--
--   flow_wallet_candidates          every Flow address RPC has seen (sales parties, cached
--                                   wallets, usernames, saved wallets). The census lane
--                                   (app/api/flow-items-indexer?mode=census) walks it.
--   refresh_flow_wallet_candidates  add-only top-up from the last p_days of activity.
--   ballerz_templates.overall       mean of the four ratings (sortable, indexable).
--   get_ballerz_facets              catalog filters in ONE call (was 10 paged reads per render).
--   get_baller_profile              one Baller: ratings, ranks, trait counts, NFT id, holder, sales.
--   get_ballerz_holder_board        located count + top holders (system accounts excluded).
--   get_ballerz_summary             recorded-sales facts + top-rated Ballerz for the overview.
--
-- Revert: drop the five functions, the table, the column and the index (all additive):
--   drop function public.get_ballerz_summary(); drop function public.get_ballerz_holder_board(integer);
--   drop function public.get_baller_profile(bigint); drop function public.get_ballerz_facets();
--   drop function public.refresh_flow_wallet_candidates(integer); drop table public.flow_wallet_candidates;
--   drop index public.flow_items_template_idx; alter table public.ballerz_templates drop column overall;

SET LOCAL lock_timeout = '3s';

create table if not exists public.flow_wallet_candidates (
  address text primary key check (address ~ '^0x[0-9a-f]{16}$'),
  source text not null,
  first_seen_at timestamptz not null default now(),
  -- Written by the BALLERZ census only for wallets that hold (or held) Gaia NFTs.
  gaia_scanned_at timestamptz,
  gaia_nft_count integer
);
alter table public.flow_wallet_candidates enable row level security;
revoke all on public.flow_wallet_candidates from public, anon, authenticated;
grant select, insert, update on public.flow_wallet_candidates to service_role;
comment on table public.flow_wallet_candidates is
  'Every Flow address RPC has seen (add-only). Walked by the BALLERZ holder census (flow-items-indexer ?mode=census). Not public.';

create or replace function public.refresh_flow_wallet_candidates(p_days integer default 3)
returns integer
language plpgsql
set search_path = public, pg_temp
as $$
declare
  n integer;
  since timestamptz := now() - make_interval(days => greatest(p_days, 1));
begin
  with src as (
    select lower(buyer_address) a, 'sales' s from sales where sold_at >= since and buyer_address is not null
    union all select lower(seller_address), 'sales' from sales where sold_at >= since and seller_address is not null
    union all select lower(buyer_address), 'flow_item_sales' from flow_item_sales where sold_at >= since and buyer_address is not null
    union all select lower(seller_address), 'flow_item_sales' from flow_item_sales where sold_at >= since and seller_address is not null
    union all select lower(buyer_address), 'pinnacle_sales' from pinnacle_sales where sold_at >= since and buyer_address is not null
    union all select lower(seller_address), 'pinnacle_sales' from pinnacle_sales where sold_at >= since and seller_address is not null
    union all select lower(wallet_addr), 'wallet_usernames' from wallet_usernames where updated_at >= since
    union all select lower(wallet_addr), 'saved_wallets' from saved_wallets where wallet_addr is not null
    union all select lower(holder_address), 'flow_items' from flow_items where holder_address is not null and updated_at >= since
  ), ins as (
    insert into flow_wallet_candidates (address, source)
    select distinct on (a) a, s from src where a ~ '^0x[0-9a-f]{16}$' order by a, s
    on conflict (address) do nothing
    returning 1
  )
  select count(*) into n from ins;
  return n;
end $$;
revoke execute on function public.refresh_flow_wallet_candidates(integer) from public, anon, authenticated;
grant execute on function public.refresh_flow_wallet_candidates(integer) to postgres, service_role;

alter table public.ballerz_templates
  add column if not exists overall numeric(4,1)
  generated always as (round((shooting + playmaking + defense + dunks) / 4.0, 1)) stored;
create index if not exists ballerz_templates_overall_idx on public.ballerz_templates (overall desc, template_id) where minted > 0;
create index if not exists flow_items_template_idx on public.flow_items (collection_id, template_id) where template_id is not null;

create or replace function public.get_ballerz_facets()
returns jsonb
language sql stable
set search_path = public, pg_temp
as $$
  with b as (select team, body, role from ballerz_templates where minted > 0)
  select jsonb_build_object(
    'total', (select count(*) from b),
    'teams', (select coalesce(jsonb_agg(jsonb_build_object('v', team, 'n', n) order by team), '[]'::jsonb) from (select team, count(*) n from b where team is not null group by team) t),
    'bodies', (select coalesce(jsonb_agg(jsonb_build_object('v', body, 'n', n) order by n desc, body), '[]'::jsonb) from (select body, count(*) n from b where body is not null group by body) t),
    'roles', (select coalesce(jsonb_agg(jsonb_build_object('v', role, 'n', n) order by n desc, role), '[]'::jsonb) from (select role, count(*) n from b where role is not null group by role) t)
  )
$$;
revoke execute on function public.get_ballerz_facets() from public, anon, authenticated;
grant execute on function public.get_ballerz_facets() to postgres, service_role;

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
      'username', (select u.username from wallet_usernames u where u.wallet_addr = nft.holder_address)) from nft),
    'sales', (select jsonb_build_object('n', count(*), 'last_price_usd', (array_agg(s.price_usd order by s.sold_at desc))[1], 'last_sold_at', max(s.sold_at))
              from flow_item_sales s, nft
              where s.collection_id = '8ea6e910-7755-4130-8372-59693ee9b187' and s.kind = 'baller' and s.nft_id = nft.nft_id)
  ) end
$$;
revoke execute on function public.get_baller_profile(bigint) from public, anon, authenticated;
grant execute on function public.get_baller_profile(bigint) to postgres, service_role;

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
      and not exists (select 1 from flowty_excluded_addresses x where lower(x.address) = i.holder_address)
  ), g as (
    select holder_address, count(*) n, max(overall) best_overall, count(distinct team) teams from h group by holder_address
  )
  select jsonb_build_object(
    'total', (select count(*) from ballerz_templates where minted > 0),
    'located', (select count(*) from h),
    'holders', (select count(*) from g),
    'oldest_check', (select min(holder_checked_at) from h),
    'newest_check', (select max(holder_checked_at) from h),
    'top', (select coalesce(jsonb_agg(jsonb_build_object(
              'holder_address', holder_address, 'ballerz', n, 'best_overall', best_overall, 'teams', teams,
              'username', (select u.username from wallet_usernames u where u.wallet_addr = g2.holder_address)) order by n desc, holder_address), '[]'::jsonb)
            from (select * from g order by n desc, holder_address limit greatest(least(p_limit, 100), 1)) g2)
  )
$$;
revoke execute on function public.get_ballerz_holder_board(integer) from public, anon, authenticated;
grant execute on function public.get_ballerz_holder_board(integer) to postgres, service_role;

create or replace function public.get_ballerz_summary()
returns jsonb
language sql stable
set search_path = public, pg_temp
as $$
  with s as (
    select price_usd, sold_at from flow_item_sales
    where collection_id = '8ea6e910-7755-4130-8372-59693ee9b187' and kind = 'baller'
  ), top as (
    select template_id, set_id, baller_number, title, team, role, shooting, playmaking, defense, dunks, image_url, overall
    from ballerz_templates where minted > 0 order by overall desc, template_id limit 12
  )
  select jsonb_build_object(
    'sales', (select jsonb_build_object(
      'n', count(*), 'first_at', min(sold_at), 'last_at', max(sold_at),
      'median_usd', percentile_cont(0.5) within group (order by price_usd),
      'max_usd', max(price_usd), 'volume_usd', sum(price_usd)) from s),
    'top_rated', (select coalesce(jsonb_agg(to_jsonb(top) order by overall desc, template_id), '[]'::jsonb) from top)
  )
$$;
revoke execute on function public.get_ballerz_summary() from public, anon, authenticated;
grant execute on function public.get_ballerz_summary() to postgres, service_role;
