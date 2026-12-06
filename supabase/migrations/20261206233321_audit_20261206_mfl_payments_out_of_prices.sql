-- audit_20261206_mfl_payments_out_of_prices
--
-- The mirror of the $0.01 transfers (20261206175713). A handful of MFL wallets pay each other by
-- selling a near-worthless Player for hundreds of dollars: 24 secondary Player sales in the 60 days
-- to 2026-12-06 were priced at 50x or more the median of their rating + position group (and at
-- least $50) — e.g. a 43-rated, 37-year-old MID for $800, a 43-rated DEF for $2,000, a 40-rated FWD
-- for $740 — 18 of them accepted offers, recurring among the same wallets (0x6b0fc26d…,
-- 0x250d964c…, 0xc02fb68a…, 0xedecde20…, 0x6c632c00…). Those 24 carried 7.1 % of all Player USD.
-- There is a clean gap above them: only 1 sale sat between 30x and 50x, and the 10-30x band is
-- plausible prices for high-rated Players (80 FWD $430 vs $27.80 median).
--
-- Ranges (percentiles) barely moved, but the AVERAGE — which sums a squad estimate and values pack
-- openings — did: on 12-06 the comparable mean for 44 MID was $43.10 against a $0.28 median, 41 FWD
-- $60.09 vs $0.12, 72 FWD $140.62 vs $15.00; a 40 FWD's non-fresh mean was $370 off 2 sales.
--
-- Rule: within the window, a sale is a PAYMENT when price >= $50 AND price >= 50 x the median of
-- its rating + position group (transfers already out). Payments are left out of both ladders.
-- Walk-forward, sales of 11-30 -> 12-05 PT each priced from the 30 days before its PT day,
-- scored on sales >= $1 that are not themselves payments:
--   other Players  Sigma sold / Sigma mean 0.954 -> 0.975, p10-p90 78.9 % -> 78.9 %, p25-p75 57.6 % -> 57.6 %
--   fresh pulls    Sigma 1.040 -> 1.048,                  p10-p90 72.6 % -> 72.6 %, p25-p75 52.7 % -> 52.7 %
-- Mirrors PAYMENT_MIN_USD / PAYMENT_MEDIAN_MULTIPLE in lib/flow-items/registry.ts.
--
-- Base verified 2026-12-06 3:33 PM PT: live prosrc md5 of both functions equals the bodies in
-- 20261206175713 (8a3216c2… / 48d21193…).
--
-- anon-exec: granted (get_mfl_comp_ladder) — unchanged ACL (CREATE OR REPLACE keeps it); SECURITY INVOKER read over anon-readable flow_item_sales, as in 20261206175713.
-- anon-exec: granted (get_mfl_comp_ladder_fresh) — unchanged ACL; SECURITY INVOKER read over anon-readable flow_item_sales + mfl_player_deliveries, as in 20261206175713.
-- Revert: re-apply both function bodies from 20261206175713.

set local lock_timeout = '3s';

create or replace function public.get_mfl_comp_ladder(p_days integer default 30)
returns table (overall integer, position_group text, sales bigint, median_usd numeric, p25_usd numeric, p75_usd numeric, last_sale_at timestamp with time zone, mean_usd numeric, p10_usd numeric, p90_usd numeric)
language sql
stable
security invoker
set search_path = public
as $$
  with s as materialized (
    select s.price_usd, s.sold_at, s.overall_at_sale, public.mfl_position_group(s.positions_at_sale) as pg
    from flow_item_sales s
    where s.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4'
      and s.kind = 'player'
      and not s.is_primary
      and s.overall_at_sale is not null
      and s.price_usd > 0.02
      and s.sold_at >= now() - make_interval(days => greatest(1, least(p_days, 365)))
  ),
  -- Payments (20261206233321): >= $50 and >= 50x the group median are not prices.
  m as (
    select s.overall_at_sale, s.pg, percentile_cont(0.5) within group (order by s.price_usd) as med
    from s group by 1, 2
  ),
  p as (
    select s.* from s join m on m.overall_at_sale = s.overall_at_sale and m.pg is not distinct from s.pg
    where not (s.price_usd >= 50 and s.price_usd >= 50 * m.med)
  )
  select p.overall_at_sale as overall,
         p.pg as position_group,
         count(*) as sales,
         round((percentile_cont(0.5) within group (order by p.price_usd))::numeric, 2) as median_usd,
         round((percentile_cont(0.25) within group (order by p.price_usd))::numeric, 2) as p25_usd,
         round((percentile_cont(0.75) within group (order by p.price_usd))::numeric, 2) as p75_usd,
         max(p.sold_at) as last_sale_at,
         round(avg(p.price_usd), 2) as mean_usd,
         round((percentile_cont(0.10) within group (order by p.price_usd))::numeric, 2) as p10_usd,
         round((percentile_cont(0.90) within group (order by p.price_usd))::numeric, 2) as p90_usd
  from p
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
  -- Payments (20261206233321): >= $50 and >= 50x the median of the whole rating + position group
  -- (fresh and not) are not prices.
  m as (
    select s.overall_at_sale, public.mfl_position_group(s.positions_at_sale) as pg,
           percentile_cont(0.5) within group (order by s.price_usd) as med
    from s group by 1, 2
  ),
  sp as materialized (
    select s.* from s join m on m.overall_at_sale = s.overall_at_sale and m.pg is not distinct from public.mfl_position_group(s.positions_at_sale)
    where not (s.price_usd >= 50 and s.price_usd >= 50 * m.med)
  ),
  d as materialized (
    select unnest(d.player_ids) as pid, d.delivered_at
    from mfl_player_deliveries d
    where d.delivered_at >= now() - make_interval(days => greatest(1, least(p_days, 365)) + greatest(1, least(p_fresh_days, 365)))
  ),
  f as (
    select sp.nft_id, sp.price_usd, sp.sold_at, sp.overall_at_sale, sp.positions_at_sale,
           coalesce(bool_or(d.delivered_at between sp.sold_at - make_interval(days => greatest(1, least(p_fresh_days, 365))) and sp.sold_at), false) as fresh
    from sp left join d on d.pid = sp.nft_id
    group by sp.nft_id, sp.price_usd, sp.sold_at, sp.overall_at_sale, sp.positions_at_sale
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
