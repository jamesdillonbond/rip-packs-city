-- audit_20261211_mfl_pack_returns_per_type_join
--
-- refresh_mfl_pack_returns (hourly, from the flow-items indexer): ~22–34 s → ~2 s, same rows (2026-12-11).
-- The final step joined every opening (att) to its valued opening (val) and then grouped by pack type.
-- The planner ran that join as a nested loop: ~12k openings × ~6k-row materialized val, 76M rows
-- filtered (~18 s of a warm run; 39.6 s cold, against the function's 120 s statement_timeout). Each
-- side is now totalled per pack type first and the two per-type rows are joined on template_id.
-- open_tx is mfl_pack_opens' primary key, so att has one row per opening and the totals are the same.
-- Each pulled Player's position group is also worked out once in its own CTE (pi).
-- Rolled-back A/B 12-11 ~7:25 PM PT: old 28.1 s, new 2.2 s, 23 rows each, 0 rows differing on every
-- published column.
--
-- Body otherwise verbatim from live prosrc (md5 b78f1f5cca2d574f99c56acacda1e7fa).
-- anon-exec: unchanged (refresh_mfl_pack_returns) — CREATE OR REPLACE of an existing fn; ACL preserved, verified anon=false via has_function_privilege.
-- Revert: re-apply the live body as of 12-11 (20261129211500_audit_20261129_mfl_pack_returns_fresh_comparables.sql
--         plus the `where true` delete that followed it).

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
  pi as (
    -- Each pulled Player's rating and position group, worked out once per Player (2026-12-11).
    select a.open_tx, a.template_id, pid, i.overall, public.mfl_position_group(i.positions) as grp
    from att a
    cross join lateral unnest(a.ids) as pid
    left join public.flow_items i on i.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and i.kind = 'player' and i.nft_id = pid
    where a.attributed
  ),
  pv as (
    select p.open_tx, p.template_id, p.pid,
           coalesce(
             (select l.mean_usd from ladder l where l.overall = p.overall and l.position_group = p.grp and l.sales >= 3),
             (select r.mean_usd from by_rating r where r.overall = p.overall and r.sales >= 3)
           ) as v
    from pi p
  ),
  val as (
    select open_tx, template_id, case when count(*) filter (where v is null) = 0 then sum(v) end as value
    from pv group by 1, 2
  ),
  -- Per pack type on each side, then joined on template_id (2026-12-11). Joining att to val per
  -- opening first was planned as a nested loop over ~12k × ~12k openings (76M rows filtered, ~18 s
  -- of each run); open_tx is mfl_pack_opens' primary key, so att has one row per opening and the
  -- per-type totals are the same.
  att_t as (
    select a.template_id, max(a.name) as template_name, max(a.yield_players) as players_per_pack,
           count(*)::integer as openings, count(*) filter (where a.attributed)::integer as attributed
    from att a group by a.template_id
  ),
  val_t as (
    select v.template_id, count(v.value)::integer as valued,
           round((percentile_cont(0.5) within group (order by v.value))::numeric, 2) as median_usd,
           round((percentile_cont(0.25) within group (order by v.value))::numeric, 2) as p25_usd,
           round((percentile_cont(0.75) within group (order by v.value))::numeric, 2) as p75_usd,
           round(avg(v.value), 2) as mean_usd
    from val v group by v.template_id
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
  select a.template_id, a.template_name, a.players_per_pack, 30 as window_days,
         a.openings,
         a.attributed,
         coalesce(v.valued, 0)::integer as valued,
         v.median_usd,
         v.p25_usd,
         v.p75_usd,
         v.mean_usd,
         pr.price_usd as pack_price_usd,
         coalesce(pr.sales, 0)::integer as pack_price_sales,
         now() as computed_at
  from att_t a
  left join val_t v on v.template_id = a.template_id
  left join price pr on pr.template_id = a.template_id;

  -- `where true`: called through PostgREST the DB's safe-update guard rejects a bare DELETE
  -- ("DELETE requires a WHERE clause" — all 8 hourly refreshes failed, 11-29 10:03 AM → 5:03 PM PT).
  delete from public.mfl_pack_returns where true;
  insert into public.mfl_pack_returns select * from _mfl_pack_returns;
  get diagnostics n = row_count;
  return n;
end;
$$;
