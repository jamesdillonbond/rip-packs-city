-- audit_20261211: Panini New Collectors — monthly acquisition funnel from panini_sales.
create table if not exists public.panini_new_collectors_board (
  id smallint primary key default 1 check (id = 1),
  payload jsonb not null,
  computed_at timestamptz not null default now()
);
alter table public.panini_new_collectors_board enable row level security;
revoke all on public.panini_new_collectors_board from anon, authenticated;

create or replace function public.refresh_panini_new_collectors()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_payload jsonb;
  v_complete_cut date;   -- a month is complete when its last day is at least c_lag_days old
  c_lag_days constant int := 45;  -- panini_sales arrival lag p95 ~42 d (12-11 read)
  c_months constant int := 24;
  v_lag jsonb;
begin
  create temp table _nc_s on commit drop as
    select lower(buyer) as b, sold_at, amount_usd, edition_external_id as e
    from panini_sales
    where buyer is not null and buyer <> '' and amount_usd > 0;

  create temp table _nc_f on commit drop as
    with o as (
      select b, sold_at, amount_usd, e,
             row_number() over (partition by b order by sold_at, amount_usd desc) as rn
      from _nc_s
    ), firsts as (
      select b, sold_at as first_at, amount_usd as first_usd, e as first_e from o where rn = 1
    )
    select f.b, f.first_at, f.first_usd, f.first_e,
           (date_trunc('month', f.first_at at time zone 'America/Los_Angeles'))::date as cohort_month,
           min(s.sold_at) filter (where s.sold_at > f.first_at + interval '1 day') as next_at,
           sum(s.amount_usd) filter (where s.sold_at <= f.first_at + interval '90 days') as spend90
    from firsts f join _nc_s s using (b)
    group by f.b, f.first_at, f.first_usd, f.first_e;

  -- newest month whose last day is >= c_lag_days old
  v_complete_cut := (date_trunc('month', (now() at time zone 'America/Los_Angeles') - make_interval(days => c_lag_days)))::date;

  select jsonb_build_object(
           'p50_days', round((percentile_cont(0.5) within group (order by extract(epoch from first_seen_at - sold_at) / 86400))::numeric, 1),
           'p90_days', round((percentile_cont(0.9) within group (order by extract(epoch from first_seen_at - sold_at) / 86400))::numeric, 1))
    into v_lag
    from panini_sales
   where source = 'nft_sales_data'
     and sold_at >= now() - interval '120 days' and sold_at < now() - interval '60 days';

  with months as (
    select (date_trunc('month', now() at time zone 'America/Los_Angeles') - make_interval(months => g))::date as m
    from generate_series(0, c_months - 1) g
  ), act as (
    select (date_trunc('month', sold_at at time zone 'America/Los_Angeles'))::date as m,
           count(distinct b) as active, sum(amount_usd) as market_usd
    from _nc_s
    where sold_at >= ((select min(m) from months)::timestamp at time zone 'America/Los_Angeles')
    group by 1
  ), newm as (
    select cohort_month as m, count(*) as new_buyers,
           percentile_cont(0.5) within group (order by first_usd) as median_first_buy,
           count(*) filter (where next_at <= first_at + interval '30 days') as r30,
           count(*) filter (where next_at <= first_at + interval '60 days') as r60,
           count(*) filter (where next_at <= first_at + interval '90 days') as r90,
           percentile_cont(0.5) within group (order by spend90) as median_spend_90d
    from _nc_f group by 1
  ), newusd as (
    select f.cohort_month as m, sum(s.amount_usd) as new_usd
    from _nc_f f join _nc_s s using (b)
    where (date_trunc('month', s.sold_at at time zone 'America/Los_Angeles'))::date = f.cohort_month
    group by 1
  ), rows as (
    select mo.m,
           mo.m <= v_complete_cut as complete,
           coalesce(n.new_buyers, 0) as new_buyers,
           coalesce(a.active, 0) as active_buyers,
           round(coalesce(a.market_usd, 0)) as market_usd,
           round(coalesce(u.new_usd, 0)) as new_usd,
           n.median_first_buy,
           -- a repeat window is reported only once every member had N days AND the arrival lag passed
           case when (mo.m + interval '1 month' + interval '30 days' + make_interval(days => c_lag_days)) <= now() and n.new_buyers > 0
                then round(100.0 * n.r30 / n.new_buyers, 1) end as repeat_30d_pct,
           case when (mo.m + interval '1 month' + interval '60 days' + make_interval(days => c_lag_days)) <= now() and n.new_buyers > 0
                then round(100.0 * n.r60 / n.new_buyers, 1) end as repeat_60d_pct,
           case when (mo.m + interval '1 month' + interval '90 days' + make_interval(days => c_lag_days)) <= now() and n.new_buyers > 0
                then round(100.0 * n.r90 / n.new_buyers, 1) end as repeat_90d_pct,
           case when (mo.m + interval '1 month' + interval '90 days' + make_interval(days => c_lag_days)) <= now()
                then round(n.median_spend_90d::numeric, 2) end as median_spend_90d
    from months mo
    left join newm n on n.m = mo.m
    left join act a on a.m = mo.m
    left join newusd u on u.m = mo.m
  ), recent as (  -- new buyers whose first buy fell in the last 3 COMPLETE months
    select f.*, pe.player_name, pe.product_set_id
    from _nc_f f
    left join panini_editions pe on pe.external_id = f.first_e
    where f.cohort_month > (v_complete_cut - interval '3 months')::date and f.cohort_month <= v_complete_cut
  ), gw_products as (
    select r.name, r.slug, r.sport, count(*) as buyers
    from recent x
    join panini_product_rollup r on x.product_set_id = any (r.product_set_ids)
    group by r.name, r.slug, r.sport
    order by buyers desc, r.name
    limit 10
  ), gw_players as (
    select player_name as name, count(*) as buyers
    from recent
    where player_name is not null and player_name <> ''
    group by player_name
    order by buyers desc, player_name
    limit 10
  )
  select jsonb_build_object(
    'months', (select coalesce(jsonb_agg(to_jsonb(rows) order by m desc), '[]'::jsonb) from rows),
    'gateway_window', jsonb_build_object(
        'from_month', (v_complete_cut - interval '2 months')::date,
        'to_month', v_complete_cut,
        'new_buyers', (select count(*) from recent),
        'placed_in_product', (select count(*) from recent x where exists (select 1 from panini_product_rollup r where x.product_set_id = any (r.product_set_ids))),
        'with_player', (select count(*) from recent where player_name is not null and player_name <> '')),
    'gateway_products', (select coalesce(jsonb_agg(to_jsonb(g)), '[]'::jsonb) from gw_products g),
    'gateway_players', (select coalesce(jsonb_agg(to_jsonb(g)), '[]'::jsonb) from gw_players g),
    'spend_mix', (select jsonb_build_object(
        'lt5', count(*) filter (where first_usd < 5),
        'b5_25', count(*) filter (where first_usd >= 5 and first_usd < 25),
        'b25_100', count(*) filter (where first_usd >= 25 and first_usd < 100),
        'b100_500', count(*) filter (where first_usd >= 100 and first_usd < 500),
        'b500plus', count(*) filter (where first_usd >= 500),
        'total', count(*)) from recent),
    'buyers_on_record', (select count(*) from _nc_f),
    'first_sale_on_record', (select min(sold_at) from _nc_s),
    'newest_sale_on_record', (select max(sold_at) from _nc_s),
    'complete_through_month', v_complete_cut,
    'lag', v_lag
  ) into v_payload;

  insert into panini_new_collectors_board (id, payload, computed_at)
  values (1, v_payload, now())
  on conflict (id) do update set payload = excluded.payload, computed_at = excluded.computed_at;

  return jsonb_build_object('ok', true, 'buyers', v_payload->'buyers_on_record');
end;
$$;

-- anon-exec: revoked (refresh_panini_new_collectors) — new SECURITY DEFINER writer; revoked from PUBLIC, anon, authenticated.
revoke execute on function public.refresh_panini_new_collectors() from public, anon, authenticated;
grant execute on function public.refresh_panini_new_collectors() to service_role, cron_heavy;
