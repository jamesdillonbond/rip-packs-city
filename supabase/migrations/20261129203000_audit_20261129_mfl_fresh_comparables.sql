-- audit_20261129_mfl_fresh_comparables
--
-- MFL Players freshly delivered from a Pack are not comparable to other Players at the same rating +
-- position: in the last 30 days they sold for a median 2.0–3.7× the others (2026-11-29). Walk-forward
-- backtest (Oct 1 → Nov 28, 11,339 sales; comparables = the 30 days before each sale's week):
--   fresh pulls,  all-sales comparables:  p10–p90 67.7 %, Σ sold ÷ Σ mean 2.00
--   fresh pulls,  fresh-only comparables: p10–p90 73.3 %, Σ 1.05
--   other Players, all-sales comparables: p10–p90 86.2 %, Σ 0.86
--   other Players, non-fresh comparables: p10–p90 80.1 %, Σ 1.03
-- So: a fresh pull gets the fresh-only range + mean; any other Player keeps the all-sales RANGE and
-- gets the non-fresh MEAN (lib/flow-items/read.ts compValueForPlayer). "Fresh" = delivered from a
-- Pack (mfl_player_deliveries) within p_fresh_days before the sale (default 90).
--
--  get_mfl_comp_ladder_fresh(p_days, p_fresh_days) — get_mfl_comp_ladder split by fresh.
--  mfl_fresh_players(p_ids, p_fresh_days)          — which of these Players are fresh NOW.
--
-- anon-exec: granted (get_mfl_comp_ladder_fresh) — SECURITY INVOKER read over anon-readable tables (flow_item_sales, mfl_player_deliveries), same as get_mfl_comp_ladder.
-- anon-exec: granted (mfl_fresh_players) — SECURITY INVOKER read over anon-readable mfl_player_deliveries; input capped at 2,000 ids.
-- Revert: drop function public.get_mfl_comp_ladder_fresh(integer, integer); drop function public.mfl_fresh_players(bigint[], integer); drop index public.mfl_player_deliveries_player_ids_gin;

set local lock_timeout = '3s';

create index if not exists mfl_player_deliveries_player_ids_gin on public.mfl_player_deliveries using gin (player_ids);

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

comment on function public.get_mfl_comp_ladder_fresh(integer, integer) is 'MFL Player comparables split by fresh (delivered from a Pack within p_fresh_days before the sale). Fresh pulls sell 2-4x other Players at the same rating+position (2026-11-29 backtest in 20261129203000).';

create or replace function public.mfl_fresh_players(p_ids bigint[], p_fresh_days integer default 90)
returns setof bigint
language plpgsql
stable
security invoker
set search_path = public
as $$
begin
  -- Over the cap is an ERROR, never an empty set: empty would read as "none of them are fresh".
  if cardinality(p_ids) > 2000 then
    raise exception 'mfl_fresh_players: % ids over the 2,000 cap — chunk the call', cardinality(p_ids);
  end if;
  return query
    select distinct pid
    from mfl_player_deliveries d
    cross join lateral unnest(d.player_ids) as pid
    where d.player_ids && p_ids
      and pid = any(p_ids)
      and d.delivered_at >= now() - make_interval(days => greatest(1, least(p_fresh_days, 365)));
end;
$$;

comment on function public.mfl_fresh_players(bigint[], integer) is 'Which of these MFL Player ids were delivered from a Pack within p_fresh_days (default 90). Input capped at 2,000 ids (more RAISES — callers must chunk).';

revoke execute on function public.get_mfl_comp_ladder_fresh(integer, integer) from public, anon, authenticated;
grant execute on function public.get_mfl_comp_ladder_fresh(integer, integer) to anon, authenticated, service_role;
revoke execute on function public.mfl_fresh_players(bigint[], integer) from public, anon, authenticated;
grant execute on function public.mfl_fresh_players(bigint[], integer) to anon, authenticated, service_role;
