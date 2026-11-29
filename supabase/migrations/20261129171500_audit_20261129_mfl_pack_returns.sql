-- audit_20261129_mfl_pack_returns
--
-- "What MFL Packs returned" — precomputed per pack type over the last 30 days (2026-11-29). The
-- live pairing function is too slow for a page read (two 60-day calls timed out at 60 s), so the
-- flow-items lane refreshes this table hourly and the MFL overview reads it.
--
-- Attribution (same rule as lib/flow-items/read.ts readPackOpening): MFL often delivers a Pack's
-- Players ONE PER TX, so an opening's Players are the deliveries to its opener from the opening up
-- to that opener's NEXT opening (≤ 300 blocks), counted only when their number equals the pack
-- type's yield (non-Club slot counts). Everything else is unattributed — counted, never valued.
-- A Player is valued at its comparable AVERAGE (same rating + position group, ≥ 3 sales in 30 days,
-- else same rating) — the squad-estimate basis (Σ means ≈ 0.97 of realised, 11-28 backtest). An
-- opening is valued only when every one of its Players is.
--
-- anon-exec: revoked (refresh_mfl_pack_returns) — it WRITES; only the lane (service_role) runs it.
-- Revert: drop function public.refresh_mfl_pack_returns(); drop table public.mfl_pack_returns;

set local lock_timeout = '3s';

create table if not exists public.mfl_pack_returns (
  template_id       bigint primary key,
  template_name     text,
  players_per_pack  integer,
  window_days       integer not null,
  openings          integer not null,
  attributed        integer not null,
  valued            integer not null,
  median_usd        numeric,
  p25_usd           numeric,
  p75_usd           numeric,
  mean_usd          numeric,
  pack_price_usd    numeric,
  pack_price_sales  integer not null default 0,
  computed_at       timestamptz not null default now()
);
comment on table public.mfl_pack_returns is 'Per MFL pack type, last window_days: openings, how many could be attributed and valued, and the value of what they produced at comparable averages vs MFL''s primary price. Written only by refresh_mfl_pack_returns().';
alter table public.mfl_pack_returns enable row level security;
drop policy if exists mfl_pack_returns_read on public.mfl_pack_returns;
create policy mfl_pack_returns_read on public.mfl_pack_returns for select to anon, authenticated using (true);
revoke all on public.mfl_pack_returns from anon, authenticated;
grant select on public.mfl_pack_returns to anon, authenticated;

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
  with ladder as (select * from public.get_mfl_comp_ladder(30)),
  by_rating as (
    select l.overall, sum(l.sales) as sales, (array_agg(l.mean_usd order by l.sales desc))[1] as mean_usd
    from ladder l group by l.overall
  ),
  tpl as (
    select t.id, t.name,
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
    select ow.open_tx, ow.template_id, t.name, t.yield_players, g.ids,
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
    select distinct on (m.template_id) m.template_id, s.price_usd,
           count(*) over (partition by m.template_id) as sales
    from public.flow_item_sales s
    join public.mfl_pack_mints m on m.pack_id = s.nft_id
    where s.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and s.kind = 'pack' and s.is_primary and s.sold_at >= now() - interval '90 days'
    order by m.template_id, s.sold_at desc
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

  delete from public.mfl_pack_returns;
  insert into public.mfl_pack_returns select * from _mfl_pack_returns;
  get diagnostics n = row_count;
  return n;
end;
$$;

revoke execute on function public.refresh_mfl_pack_returns() from public, anon, authenticated;
grant execute on function public.refresh_mfl_pack_returns() to service_role;
