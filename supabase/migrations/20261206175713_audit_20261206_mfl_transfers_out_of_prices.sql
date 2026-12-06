-- audit_20261206_mfl_transfers_out_of_prices
--
-- MFL collectors move Players between their own wallets by accepting a $0.01 offer. In the 30 days
-- to 2026-12-06, 489 of 4,168 secondary Player sales (11.7 %) were priced <= $0.02: every one an
-- accepted offer, in only 89 seller->buyer pairs (top pairs 37-42 Players each), 108 of them on
-- Players rated 75+. They are transfers, not prices, yet the comparable ladders counted them:
-- /mfl/overview showed "87 MID $0.01 (5)" and "84 GK $0.01 (5)", ranges opened at $0.01 and the
-- squad-estimate average was pulled down.
--
-- Walk-forward, sales of the last 14 days priced from the 30 days before each (same rating +
-- position group, fresh-aware, tested on sales > $0.02):
--   squad total, Sigma sold / Sigma comparable mean:  1.228 -> 1.123 (other Players), 1.189 -> 1.127 (fresh pulls)
--   listing sales, transfers out: middle half caught 56.9 %, p10-p90 80.8 %, Sigma 0.975
--   accepted offers sit lower (p10-p90 64.8 %, 27.8 % below) - they are liquidations.
-- The "8 in 10" range holds only with enough comparables (p10-p90 caught: 3-5 sales ~45 %,
-- 6-9 ~60 %, 10-19 ~71 %, 20+ 77-81 %), so the pages state it only at 20+ (lib/flow-items/read.ts
-- COMP_CLAIM_MIN_SALES).
--
--  get_mfl_comp_ladder / get_mfl_comp_ladder_fresh - leave out sales <= $0.02.
--  get_flow_item_overview - sales / volume / buyers leave transfers out; new per-kind `transfers`.
--  get_mfl_recent_pulls(p_days, p_limit) - highest-rated Players delivered from Packs (new).
--  flow_items_name_trgm - Player / Club name search on /mfl/market.
--
-- anon-exec: granted (get_flow_item_overview) — unchanged ACL (CREATE OR REPLACE keeps it); SECURITY INVOKER read over anon-readable flow_item_sales, as in 20261128223000.
-- anon-exec: granted (get_mfl_comp_ladder) — unchanged ACL; SECURITY INVOKER read over anon-readable flow_item_sales, as in 20261128223000.
-- anon-exec: granted (get_mfl_comp_ladder_fresh) — unchanged ACL; SECURITY INVOKER read over anon-readable flow_item_sales + mfl_player_deliveries, as in 20261129203000.
-- anon-exec: granted (get_mfl_recent_pulls) — SECURITY INVOKER read over anon-readable mfl_player_deliveries + flow_items, same as get_mfl_comp_ladder_fresh; limit capped at 50.
-- Revert: re-apply the bodies in 20261128223000 (overview, comp ladder) and 20261129203000 (fresh ladder);
--         drop function public.get_mfl_recent_pulls(integer, integer); drop index public.flow_items_name_trgm;

set local lock_timeout = '3s';

create or replace function public.get_flow_item_overview(p_collection_id uuid, p_days integer default 30)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  with w as (
    select kind, price_usd, buyer_address, is_primary, sold_at,
           (not is_primary and price_usd <= 0.02) as transfer
    from flow_item_sales
    where collection_id = p_collection_id
      and sold_at >= now() - make_interval(days => greatest(1, least(p_days, 365)))
  ), k as (
    select kind,
           count(*) filter (where not transfer) as sales,
           round(coalesce(sum(price_usd) filter (where not transfer), 0), 2) as volume_usd,
           count(distinct buyer_address) filter (where not transfer) as buyers,
           count(*) filter (where is_primary) as primary_sales,
           round(coalesce(sum(price_usd) filter (where is_primary), 0), 2) as primary_volume_usd,
           count(*) filter (where transfer) as transfers,
           max(sold_at) filter (where not transfer) as last_sale_at
    from w
    group by kind
  )
  select jsonb_build_object(
    'days', greatest(1, least(p_days, 365)),
    'by_kind', coalesce((select jsonb_object_agg(kind, to_jsonb(k) - 'kind') from k), '{}'::jsonb),
    'buyers', (select count(distinct buyer_address) from w where not transfer),
    'last_sale_at', (select max(sold_at) from flow_item_sales where collection_id = p_collection_id),
    'first_sale_at', (select min(sold_at) from flow_item_sales where collection_id = p_collection_id)
  )
$$;

comment on function public.get_flow_item_overview(uuid, integer) is
  'Item-grain collection totals for the last p_days by kind. sales / volume_usd / buyers leave out TRANSFERS (secondary sales priced <= $0.02 - collectors moving items between wallets); transfers are counted separately per kind.';

create or replace function public.get_mfl_comp_ladder(p_days integer default 30)
returns table (overall integer, position_group text, sales bigint, median_usd numeric, p25_usd numeric, p75_usd numeric, last_sale_at timestamp with time zone, mean_usd numeric, p10_usd numeric, p90_usd numeric)
language sql
stable
security invoker
set search_path = public
as $$
  select s.overall_at_sale as overall,
         public.mfl_position_group(s.positions_at_sale) as position_group,
         count(*) as sales,
         round((percentile_cont(0.5) within group (order by s.price_usd))::numeric, 2) as median_usd,
         round((percentile_cont(0.25) within group (order by s.price_usd))::numeric, 2) as p25_usd,
         round((percentile_cont(0.75) within group (order by s.price_usd))::numeric, 2) as p75_usd,
         max(s.sold_at) as last_sale_at,
         round(avg(s.price_usd), 2) as mean_usd,
         round((percentile_cont(0.10) within group (order by s.price_usd))::numeric, 2) as p10_usd,
         round((percentile_cont(0.90) within group (order by s.price_usd))::numeric, 2) as p90_usd
  from flow_item_sales s
  where s.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4'
    and s.kind = 'player'
    and not s.is_primary
    and s.overall_at_sale is not null
    and s.price_usd > 0.02
    and s.sold_at >= now() - make_interval(days => greatest(1, least(p_days, 365)))
  group by 1, 2
$$;

create or replace function public.get_mfl_comp_ladder_fresh(p_days integer default 30, p_fresh_days integer default 90)
returns table(overall integer, position_group text, fresh boolean, sales bigint, median_usd numeric, p25_usd numeric, p75_usd numeric,
              last_sale_at timestamp with time zone, mean_usd numeric, p10_usd numeric, p90_usd numeric)
language sql
stable
security invoker
set search_path = public
as $$
  with s as materialized (
    select s.nft_id, s.price_usd, s.sold_at, s.overall_at_sale, s.positions_at_sale
    from flow_item_sales s
    where s.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4'
      and s.kind = 'player'
      and not s.is_primary
      and s.overall_at_sale is not null
      and s.price_usd > 0.02
      and s.sold_at >= now() - make_interval(days => greatest(1, least(p_days, 365)))
  ),
  d as materialized (
    select unnest(d.player_ids) as pid, d.delivered_at
    from mfl_player_deliveries d
    where d.delivered_at >= now() - make_interval(days => greatest(1, least(p_days, 365)) + greatest(1, least(p_fresh_days, 365)))
  ),
  f as (
    select s.nft_id, s.price_usd, s.sold_at, s.overall_at_sale, s.positions_at_sale,
           coalesce(bool_or(d.delivered_at between s.sold_at - make_interval(days => greatest(1, least(p_fresh_days, 365))) and s.sold_at), false) as fresh
    from s left join d on d.pid = s.nft_id
    group by s.nft_id, s.price_usd, s.sold_at, s.overall_at_sale, s.positions_at_sale
  )
  select f.overall_at_sale as overall,
         public.mfl_position_group(f.positions_at_sale) as position_group,
         f.fresh,
         count(*) as sales,
         round((percentile_cont(0.5) within group (order by f.price_usd))::numeric, 2) as median_usd,
         round((percentile_cont(0.25) within group (order by f.price_usd))::numeric, 2) as p25_usd,
         round((percentile_cont(0.75) within group (order by f.price_usd))::numeric, 2) as p75_usd,
         max(f.sold_at) as last_sale_at,
         round(avg(f.price_usd), 2) as mean_usd,
         round((percentile_cont(0.10) within group (order by f.price_usd))::numeric, 2) as p10_usd,
         round((percentile_cont(0.90) within group (order by f.price_usd))::numeric, 2) as p90_usd
  from f
  group by 1, 2, 3
$$;

create or replace function public.get_mfl_recent_pulls(p_days integer default 7, p_limit integer default 12)
returns table(player_id bigint, name text, overall integer, positions text[], image_url text, delivered_at timestamp with time zone, to_address text)
language sql
stable
security invoker
set search_path = public
as $$
  select i.nft_id as player_id, i.name, i.overall, i.positions, i.image_url, d.delivered_at, d.to_address
  from mfl_player_deliveries d
  cross join lateral unnest(d.player_ids) as pid
  join flow_items i
    on i.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and i.kind = 'player' and i.nft_id = pid
  where d.delivered_at >= now() - make_interval(days => greatest(1, least(p_days, 30)))
    and i.overall is not null
  order by i.overall desc, d.delivered_at desc, i.nft_id
  limit greatest(1, least(p_limit, 50))
$$;

comment on function public.get_mfl_recent_pulls(integer, integer) is
  'The highest-rated MFL Players delivered from Packs in the last p_days (1-30), newest first within a rating; at most 50 rows.';

revoke execute on function public.get_mfl_recent_pulls(integer, integer) from public, anon, authenticated;
grant execute on function public.get_mfl_recent_pulls(integer, integer) to anon, authenticated, service_role;

create index if not exists flow_items_name_trgm on public.flow_items using gin (name extensions.gin_trgm_ops);
