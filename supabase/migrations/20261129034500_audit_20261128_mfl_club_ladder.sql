-- audit_20261128_mfl_club_ladder
--
-- MFL Club prices by division (2026-11-28 ~7:50 PM PT). Walk-forward backtest, Aug 1 → Nov 28
-- 2026, each Club secondary sale priced from the 30 days BEFORE it in the same division:
--   * sales under $1 are excluded on both sides — Division 1–3 "sales" are mostly $0.01
--     transfers (median $0.01), which are not prices;
--   * accuracy is driven by the comparable count, not the division: with ≥ 20 comparable sales
--     the median was within ±25 % of the sale 90 % of the time (978 sales; 40+ comps 91.6 %,
--     20–39 78.3 %); with 10–19 only 63.8 %, with 3–9 46.5 %.
-- So RPC shows a Club's TYPICAL price (the division median) only at ≥ 20 sales, a range below
-- that, nothing under 3 (lib/flow-items/read.ts clubValueFor). This function supplies the
-- per-division figures; the thresholds live in the reader.
--
-- anon-exec: granted (get_mfl_club_ladder) — SECURITY INVOKER read over the anon-readable flow_item_sales; the public MFL pages read it.
-- Revert: drop function public.get_mfl_club_ladder(integer);

create or replace function public.get_mfl_club_ladder(p_days integer default 30)
returns table (division integer, sales bigint, median_usd numeric, p25_usd numeric, p75_usd numeric, mean_usd numeric, last_sale_at timestamptz)
language sql
stable
security invoker
set search_path = public
as $$
  select s.division_at_sale as division,
         count(*) as sales,
         round((percentile_cont(0.5) within group (order by s.price_usd))::numeric, 2) as median_usd,
         round((percentile_cont(0.25) within group (order by s.price_usd))::numeric, 2) as p25_usd,
         round((percentile_cont(0.75) within group (order by s.price_usd))::numeric, 2) as p75_usd,
         round(avg(s.price_usd), 2) as mean_usd,
         max(s.sold_at) as last_sale_at
  from flow_item_sales s
  where s.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4'
    and s.kind = 'club'
    and not s.is_primary
    and s.division_at_sale is not null
    and s.price_usd >= 1
    and s.sold_at >= now() - make_interval(days => greatest(1, least(p_days, 365)))
  group by 1
$$;

revoke execute on function public.get_mfl_club_ladder(integer) from public, anon, authenticated;
grant execute on function public.get_mfl_club_ladder(integer) to anon, authenticated, service_role;
