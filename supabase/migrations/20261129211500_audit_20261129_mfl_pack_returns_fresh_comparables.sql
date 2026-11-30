-- audit_20261129_mfl_pack_returns_fresh_comparables
--
-- refresh_mfl_pack_returns() valued pulled Players at comparables over ALL Player sales; fresh pulls
-- sell for a median 2.0–3.7× those (2026-11-29), so every opening was valued 2–4× low and the MFL
-- overview section was pulled (PACK_RETURNS_PUBLISHED = false). Now valued against fresh-pull sales
-- only (get_mfl_comp_ladder_fresh, fresh = true). Also `delete … where true`: the hourly refresh through
-- PostgREST failed every run with "DELETE requires a WHERE clause". Body otherwise unchanged from 20261129174500.
--
-- anon-exec: unchanged (refresh_mfl_pack_returns) — CREATE OR REPLACE of an existing fn; ACL preserved, verified has_function_privilege anon=false authenticated=false.
-- Revert: re-apply the function block of 20261129174500_audit_20261129_mfl_pack_returns_merge_rereleases.sql.

set local lock_timeout = '3s';

create or replace function public.refresh_mfl_pack_returns()
returns integer
language plpgsql
security invoker
set search_path = public
set statement_timeout = '120s'
as $$
declare
  n integer;
begin
  -- Compute first, then swap inside one transaction: a failed compute leaves the old rows.
  create temp table _mfl_pack_returns on commit drop as
  -- Every Player from an opening in this window is a FRESH pull, so it is valued only against
  -- other fresh pulls (20261129203000: they sell 2–4× other Players at the same rating).
  with ladder as (select * from public.get_mfl_comp_ladder_fresh(30, 90) where fresh),
  by_rating as (
    select l.overall, sum(l.sales) as sales, (array_agg(l.mean_usd order by l.sales desc))[1] as mean_usd
    from ladder l group by l.overall
  ),
  tpl as (
    -- Re-released products (same name AND same slots, e.g. Limited Pack 52 and 98) are ONE pack
    -- type: report them under the lowest template id so the page never shows two identical rows.
    select t.id, t.name,
           min(t.id) over (partition by t.name, coalesce(t.slots, '[]'::jsonb)) as canon_id,
           (select coalesce(sum((sl->>'count')::int), 0) from jsonb_array_elements(coalesce(t.slots, '[]'::jsonb)) sl where upper(sl->>'type') <> 'CLUB') as yield_players
    from public.mfl_pack_templates t
  ),
  o as (
    select o.open_tx, o.pack_id, o.opener, o.block_height as h, o.opened_at,
           least(o.block_height + 300,
                 coalesce(lead(o.block_height) over (partition by o.opener order by o.block_height) - 1, o.block_height + 300)) as until,
           coalesce(fi.pack_template_id, mm.template_id) as template_id
    from public.mfl_pack_opens o
    left join public.mfl_pack_mints mm on mm.pack_id = o.pack_id
    left join public.flow_items fi on fi.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and fi.kind = 'pack' and fi.nft_id = o.pack_id
    where o.opened_at >= now() - interval '31 days'
  ),
  ow as (select * from o where opened_at >= now() - interval '30 days' and template_id is not null),
  got as (
    select ow.open_tx, array_agg(pid) as ids
    from ow
    join public.mfl_player_deliveries d on d.to_address = ow.opener and d.block_height between ow.h and ow.until
    cross join lateral unnest(d.player_ids) as pid
    group by 1
  ),
  att as (
    select ow.open_tx, coalesce(t.canon_id, ow.template_id) as template_id, t.name, t.yield_players, g.ids,
           coalesce(t.yield_players > 0 and cardinality(g.ids) = t.yield_players, false) as attributed
    from ow
    left join tpl t on t.id = ow.template_id
    left join got g on g.open_tx = ow.open_tx
  ),
  pv as (
    select a.open_tx, pid,
           coalesce(
             (select l.mean_usd from ladder l where l.overall = i.overall and l.position_group = public.mfl_position_group(i.positions) and l.sales >= 3),
             (select r.mean_usd from by_rating r where r.overall = i.overall and r.sales >= 3)
           ) as v
    from att a
    cross join lateral unnest(a.ids) as pid
    left join public.flow_items i on i.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and i.kind = 'player' and i.nft_id = pid
    where a.attributed
  ),
  val as (
    select open_tx, case when count(*) filter (where v is null) = 0 then sum(v) end as value
    from pv group by 1
  ),
  price as (
    -- MFL's own price for the pack type: its latest primary sale (MFL prices are fixed per type).
    select distinct on (coalesce(t.canon_id, m.template_id)) coalesce(t.canon_id, m.template_id) as template_id, s.price_usd,
           count(*) over (partition by coalesce(t.canon_id, m.template_id)) as sales
    from public.flow_item_sales s
    join public.mfl_pack_mints m on m.pack_id = s.nft_id
    left join tpl t on t.id = m.template_id
    where s.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and s.kind = 'pack' and s.is_primary and s.sold_at >= now() - interval '90 days'
    order by coalesce(t.canon_id, m.template_id), s.sold_at desc
  )
  select a.template_id, max(a.name) as template_name, max(a.yield_players) as players_per_pack, 30 as window_days,
         count(*)::integer as openings,
         count(*) filter (where a.attributed)::integer as attributed,
         count(val.value)::integer as valued,
         round((percentile_cont(0.5) within group (order by val.value))::numeric, 2) as median_usd,
         round((percentile_cont(0.25) within group (order by val.value))::numeric, 2) as p25_usd,
         round((percentile_cont(0.75) within group (order by val.value))::numeric, 2) as p75_usd,
         round(avg(val.value), 2) as mean_usd,
         max(pr.price_usd) as pack_price_usd,
         coalesce(max(pr.sales), 0)::integer as pack_price_sales,
         now() as computed_at
  from att a
  left join val on val.open_tx = a.open_tx
  left join price pr on pr.template_id = a.template_id
  group by a.template_id;

  -- `where true`: called through PostgREST the DB's safe-update guard rejects a bare DELETE
  -- ("DELETE requires a WHERE clause" — all 8 hourly refreshes failed, 11-29 10:03 AM → 5:03 PM PT).
  delete from public.mfl_pack_returns where true;
  insert into public.mfl_pack_returns select * from _mfl_pack_returns;
  get diagnostics n = row_count;
  return n;
end;
$$;
