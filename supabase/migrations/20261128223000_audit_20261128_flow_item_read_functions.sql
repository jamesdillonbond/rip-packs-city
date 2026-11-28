-- audit_20261128_flow_item_read_functions
--
-- Read functions for the MFL + BALLERZ item-grain pages (2026-11-28). Both are
-- SECURITY INVOKER and STABLE over tables anon can already SELECT (flow_item_sales,
-- flow_items), so they expose nothing a client could not read row by row; they exist
-- because a 30-day aggregate is > 1,000 rows and PostgREST would clamp a row read.
--
--  get_flow_item_overview(p_collection_id, p_days)
--      jsonb: per kind — sales, volume, distinct buyers, primary/secondary split, last sale
--      time; plus the collection's last sale overall. A kind with no sale is absent.
--  get_mfl_comp_ladder(p_days)
--      MFL Player SECONDARY sales in the window, grouped by rating at sale and position
--      group (GK / DEF / MID / FWD from the first listed position): count, median, p25,
--      p75. Rows whose traits were not read (overall_at_sale NULL) are left out, never
--      bucketed as 0.
--
-- anon-exec: granted (get_flow_item_overview) — SECURITY INVOKER read over anon-readable tables; the public overview page calls it.
-- anon-exec: granted (get_mfl_comp_ladder) — SECURITY INVOKER read over an anon-readable table; the public pages and binder value Players with it.
--
-- Revert: DROP FUNCTION public.get_flow_item_overview(uuid, integer);
--         DROP FUNCTION public.get_mfl_comp_ladder(integer); DROP FUNCTION public.mfl_position_group(text[]);

create or replace function public.mfl_position_group(p_positions text[])
returns text
language sql
immutable
set search_path = public
as $$
  select case
    when p_positions is null or cardinality(p_positions) = 0 then null
    when p_positions[1] = 'GK' then 'GK'
    when p_positions[1] in ('CB', 'LB', 'RB', 'LWB', 'RWB') then 'DEF'
    when p_positions[1] in ('CDM', 'CM', 'CAM', 'LM', 'RM') then 'MID'
    when p_positions[1] in ('LW', 'RW', 'CF', 'ST') then 'FWD'
    else null
  end
$$;
comment on function public.mfl_position_group(text[]) is
  'MFL position group (GK/DEF/MID/FWD) from a player''s FIRST listed position; NULL when unknown.';

create or replace function public.get_flow_item_overview(p_collection_id uuid, p_days integer default 30)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  with w as (
    select kind, price_usd, buyer_address, is_primary, sold_at
    from flow_item_sales
    where collection_id = p_collection_id
      and sold_at >= now() - make_interval(days => greatest(1, least(p_days, 365)))
  ), k as (
    select kind,
           count(*) as sales,
           round(sum(price_usd), 2) as volume_usd,
           count(distinct buyer_address) as buyers,
           count(*) filter (where is_primary) as primary_sales,
           round(coalesce(sum(price_usd) filter (where is_primary), 0), 2) as primary_volume_usd,
           max(sold_at) as last_sale_at
    from w
    group by kind
  )
  select jsonb_build_object(
    'days', greatest(1, least(p_days, 365)),
    'by_kind', coalesce((select jsonb_object_agg(kind, to_jsonb(k) - 'kind') from k), '{}'::jsonb),
    'buyers', (select count(distinct buyer_address) from w),
    'last_sale_at', (select max(sold_at) from flow_item_sales where collection_id = p_collection_id),
    'first_sale_at', (select min(sold_at) from flow_item_sales where collection_id = p_collection_id)
  )
$$;

create or replace function public.get_mfl_comp_ladder(p_days integer default 30)
returns table (overall integer, position_group text, sales bigint, median_usd numeric, p25_usd numeric, p75_usd numeric, last_sale_at timestamptz)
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
         max(s.sold_at) as last_sale_at
  from flow_item_sales s
  where s.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4'
    and s.kind = 'player'
    and not s.is_primary
    and s.overall_at_sale is not null
    and s.sold_at >= now() - make_interval(days => greatest(1, least(p_days, 365)))
  group by 1, 2
$$;

revoke execute on function public.mfl_position_group(text[]) from public, anon, authenticated;
grant execute on function public.mfl_position_group(text[]) to anon, authenticated, service_role;
revoke execute on function public.get_flow_item_overview(uuid, integer) from public, anon, authenticated;
grant execute on function public.get_flow_item_overview(uuid, integer) to anon, authenticated, service_role;
revoke execute on function public.get_mfl_comp_ladder(integer) from public, anon, authenticated;
grant execute on function public.get_mfl_comp_ladder(integer) to anon, authenticated, service_role;
