-- audit_20261128_mfl_club_ladder (see supabase/migrations/20261129034500_audit_20261128_mfl_club_ladder.sql)
-- anon-exec: granted (get_mfl_club_ladder) — SECURITY INVOKER read over the anon-readable flow_item_sales; the public MFL pages read it.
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