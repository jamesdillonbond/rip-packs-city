-- audit_20261128_mfl_comp_ladder_ranges
--
-- Backtest 2026-11-28 ~4:45 PM PT, walk-forward on August 2026 MFL Player secondary sales,
-- each priced from the 30 days BEFORE it (same rating × position group, ≥ 3 sales):
--   * a single value (the median) is within ±25 % of the sale only 27.7 % of the time
--     (n 5,915; median ratio 1.000; MdAPE 52 %) — far under the 70 % bar, so RPC does NOT
--     publish a point price for a Player;
--   * the RANGE is calibrated: the prior middle half (p25–p75) caught 55.7 % of sales and
--     p10–p90 caught 78.7 % (sample n 1,500; misses 22.9 % below / 21.4 % above);
--   * for a SQUAD total, the sum of comparable MEANS read 0.959 of realised (sum of medians
--     0.648 — MFL prices skew right, so medians understate a sum).
-- So the ladder now also returns mean, p10 and p90: pages show the range per Player and the
-- binder's squad estimate sums means.
--
-- The return type changes, so the function is dropped and recreated; its grants are restated.
-- anon-exec: granted (get_mfl_comp_ladder) — SECURITY INVOKER read over an anon-readable table; the public pages and binder read it. Re-granted after the DROP/CREATE.
-- Revert: re-apply 20261128223000's get_mfl_comp_ladder (DROP this one first: the return type differs).

drop function if exists public.get_mfl_comp_ladder(integer);

create function public.get_mfl_comp_ladder(p_days integer default 30)
returns table (overall integer, position_group text, sales bigint, median_usd numeric, p25_usd numeric, p75_usd numeric, last_sale_at timestamptz, mean_usd numeric, p10_usd numeric, p90_usd numeric)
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
    and s.sold_at >= now() - make_interval(days => greatest(1, least(p_days, 365)))
  group by 1, 2
$$;

revoke execute on function public.get_mfl_comp_ladder(integer) from public, anon, authenticated;
grant execute on function public.get_mfl_comp_ladder(integer) to anon, authenticated, service_role;
