-- audit_20261211_mfl_age_multipliers_age_at_sale
--
-- MFL age multipliers learn from sales by AGE AT SALE across a season turn (2026-12-11).
-- mfl_refresh_age_multipliers fits a price multiplier per age band from the last 75 days of Player
-- sales, using the age RPC last read from MFL's API (mfl_player_api) as the age at sale. That holds
-- only while no season turn falls between the sale and the read: Players age a year at a turn, so a
-- sale before the turn of a Player re-read after it would be filed one band too old, and a Player
-- read before the turn but sold after it one band too young. With get_mfl_last_age_turn() (the start
-- of the latest turn, 20261212021256) the age at sale is now the read age −1 / +1 in exactly those two
-- cases, and unchanged otherwise. Before any turn is seen (null, as on 12-11) the fit is identical
-- to the previous body; the return gains 'turn'.
--
-- Body otherwise verbatim from the live prosrc (md5 5047db147679d3e307aa5603ddceb8b7, read 12-11 6:45 PM PT).
-- anon-exec: unchanged (mfl_refresh_age_multipliers) — CREATE OR REPLACE of an existing fn; ACL preserved, verified anon=false via has_function_privilege.
-- Revert: re-apply the body from 20261206234516_audit_20261206_mfl_risers_catalog_browser_age_comps.sql.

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
    cross join lateral (
      select count(*) as n, percentile_cont(0.5) within group (order by c.price_usd) as med
      from s c
      where c.overall = t.overall and c.grp is not distinct from t.grp
        and c.sold_at >= t.sold_at - interval '30 days' and c.sold_at < t.sold_at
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
