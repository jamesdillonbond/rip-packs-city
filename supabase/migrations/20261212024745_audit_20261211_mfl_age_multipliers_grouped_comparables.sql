-- audit_20261211_mfl_age_multipliers_grouped_comparables
--
-- mfl_refresh_age_multipliers: same fit, ~25× less work (2026-12-11). Each of ~6,300 learning sales
-- found its 30-day comparables by scanning the whole 105-day sale set (~24k rows): ~150M comparisons,
-- 54 s of the function's 90 s statement_timeout, growing with the market. The sales are now grouped
-- once per rating + position group into time-ordered arrays, and each sale reads only its own group.
-- Measured 12-11 ~7 PM PT on the read part: 54 s → 1.9 s (51k buffers, all from the base read); the
-- fit is IDENTICAL (1:142:3.500 2:754:2.000 3:1514:1.309 4:1472:0.963 5:2385:0.500 both ways).
-- The season-turn handling from 20261212024202 is kept as is.
--
-- anon-exec: unchanged (mfl_refresh_age_multipliers) — CREATE OR REPLACE of an existing fn; ACL preserved, verified anon=false via has_function_privilege.
-- Revert: re-apply the body from 20261212024202_audit_20261211_mfl_age_multipliers_age_at_sale.sql.

create or replace function public.mfl_refresh_age_multipliers()
returns jsonb
language plpgsql
set search_path = public
set statement_timeout = '90s'
as $function$
declare
  v_now timestamptz := now();
  v_bands integer;
  v_sales bigint;
  v_turn timestamptz := public.get_mfl_last_age_turn(200);
begin
  with s as materialized (
    select s.nft_id, s.price_usd, s.sold_at, s.overall_at_sale as overall, public.mfl_position_group(s.positions_at_sale) as grp
    from flow_item_sales s
    where s.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and s.kind = 'player' and not s.is_primary
      and s.overall_at_sale is not null and s.price_usd > 0.02 and s.sold_at >= v_now - interval '105 days'
  ), g as materialized (
    -- each rating + position group's sales in time order, so a sale's 30-day comparables come from
    -- its own group (~100 sales) instead of a scan of every sale (2026-12-11: 54 s → ~2 s, same fit)
    select s.overall, s.grp, array_agg(s.sold_at order by s.sold_at) as times, array_agg(s.price_usd order by s.sold_at) as prices
    from s group by s.overall, s.grp
  ), d as materialized (
    select unnest(d.player_ids) as pid, d.delivered_at from mfl_player_deliveries d where d.delivered_at >= v_now - interval '170 days'
  ), t as (
    -- the sales to learn from: last 75 days, NOT a fresh pull, age at sale = the age read from MFL,
    -- moved one year when the latest season turn falls between the sale and the read
    select s.*, public.mfl_current_age_band(
             a.age + case
               when v_turn is not null and a.read_at < v_turn and s.sold_at >= v_turn then 1
               when v_turn is not null and s.sold_at < v_turn and a.read_at >= v_turn then -1
               else 0 end) as age_band
    from s join mfl_player_api a on a.player_id = s.nft_id and a.age is not null
    where s.sold_at >= v_now - interval '75 days'
      and not exists (select 1 from d where d.pid = s.nft_id and d.delivered_at between s.sold_at - interval '90 days' and s.sold_at)
  ), r as (
    select t.age_band, t.price_usd / b.med as ratio
    from t
    join g on g.overall = t.overall and g.grp is not distinct from t.grp
    cross join lateral (
      select count(*) as n, percentile_cont(0.5) within group (order by u.p) as med
      from unnest(g.times, g.prices) as u(ts, p)
      where u.ts >= t.sold_at - interval '30 days' and u.ts < t.sold_at
    ) b
    where b.n >= 3 and b.med > 0
  ), agg as (
    select age_band, count(*)::integer as sales, round((percentile_cont(0.5) within group (order by ratio))::numeric, 3) as multiplier
    from r group by age_band
  ), up as (
    insert into mfl_age_multipliers (age_band, sales, multiplier, computed_at)
    select age_band, sales, multiplier, v_now from agg
    on conflict (age_band) do update set sales = excluded.sales, multiplier = excluded.multiplier, computed_at = excluded.computed_at
    returning sales
  )
  select count(*), coalesce(sum(sales), 0) into v_bands, v_sales from up;

  -- A band with no sale to learn from this time keeps no stale multiplier.
  if v_sales > 0 then
    update mfl_age_multipliers set sales = 0, multiplier = null, computed_at = v_now where computed_at < v_now;
  end if;

  return jsonb_build_object('bands', v_bands, 'sales', v_sales, 'turn', v_turn);
end
$function$;
