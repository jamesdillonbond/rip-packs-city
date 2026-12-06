-- audit_20261206_mfl_fresh_ladder_group_once
--
-- Follow-up to 20261206233321 (payments out of prices): computes mfl_position_group() once in the
-- first CTE instead of per row inside the payment join. Same rows, same rule, same output columns.
-- ⚠ CORRECTED 2026-12-06 ~4:00 PM PT: this was shipped on a FALSE premise — "7,897 buffers vs ~2,960"
-- compared the function called through a wrapper (EXPLAIN of select * from fn()) with the old body run
-- INLINE. Through the same wrapper: old body (20261206175713) 6,599 buffers / 127 ms, 20261206233321
-- 7,897, this one 7,783 / 146 ms. The payment rule costs ~18 %, not 2.7x; this rewrite is a tidy-up.
--
-- Base verified 2026-12-06: live prosrc md5 9ff3350d… = the body in 20261206233321.
--
-- anon-exec: granted (get_mfl_comp_ladder_fresh) — unchanged ACL (CREATE OR REPLACE keeps it); SECURITY INVOKER read over anon-readable flow_item_sales + mfl_player_deliveries, as in 20261206175713.
-- Revert: re-apply the get_mfl_comp_ladder_fresh body from 20261206233321.

set local lock_timeout = '3s';

create or replace function public.get_mfl_comp_ladder_fresh(p_days integer default 30, p_fresh_days integer default 90)
returns table(overall integer, position_group text, fresh boolean, sales bigint, median_usd numeric, p25_usd numeric, p75_usd numeric,
              last_sale_at timestamp with time zone, mean_usd numeric, p10_usd numeric, p90_usd numeric)
language sql
stable
security invoker
set search_path = public
as $$
  with s as materialized (
    select s.nft_id, s.price_usd, s.sold_at, s.overall_at_sale, public.mfl_position_group(s.positions_at_sale) as pg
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
    select s.overall_at_sale, s.pg, percentile_cont(0.5) within group (order by s.price_usd) as med
    from s group by 1, 2
  ),
  sp as materialized (
    select s.* from s join m on m.overall_at_sale = s.overall_at_sale and m.pg is not distinct from s.pg
    where not (s.price_usd >= 50 and s.price_usd >= 50 * m.med)
  ),
  d as materialized (
    select unnest(d.player_ids) as pid, d.delivered_at
    from mfl_player_deliveries d
    where d.delivered_at >= now() - make_interval(days => greatest(1, least(p_days, 365)) + greatest(1, least(p_fresh_days, 365)))
  ),
  f as (
    select sp.nft_id, sp.price_usd, sp.sold_at, sp.overall_at_sale, sp.pg,
           coalesce(bool_or(d.delivered_at between sp.sold_at - make_interval(days => greatest(1, least(p_fresh_days, 365))) and sp.sold_at), false) as fresh
    from sp left join d on d.pid = sp.nft_id
    group by sp.nft_id, sp.price_usd, sp.sold_at, sp.overall_at_sale, sp.pg
  )
  select f.overall_at_sale as overall,
         f.pg as position_group,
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
