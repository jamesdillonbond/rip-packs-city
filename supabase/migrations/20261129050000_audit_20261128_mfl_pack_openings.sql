-- audit_20261128_mfl_pack_openings
--
-- MFL Pack value MEASURED from real openings (2026-11-28 ~9:10 PM PT), not modelled from slot
-- odds: mfl_pack_templates.slots gives odds by RARITY and no first-party source maps rarity to
-- rating, so an odds model would rest on an invented mapping.
--
-- Chain facts (probe 11-28, three openings): MFLPack.Opened(id) burns the pack (opener = the
-- MFLPack.Withdraw `from` in the same tx); the Players arrive ~25 blocks later in a SEPARATE tx
-- signed and paid by MFL's distribution wallet 0xff8d2bbed8164db0, which withdraws them from
-- itself and deposits them to the opener.
--
-- The flow-items live lane writes both sides; get_mfl_pack_openings pairs them (an opening with
-- no delivery inside 300 blocks stays UNMATCHED — counted, never guessed) and reads each
-- delivered Player's rating from flow_items (read from the opener at delivery time).
--
-- anon-exec: granted (get_mfl_pack_openings) — SECURITY INVOKER read over anon-readable tables; the public MFL overview reads it.
-- Revert: drop function public.get_mfl_pack_openings(integer); drop table public.mfl_player_deliveries; drop table public.mfl_pack_opens;

set local lock_timeout = '3s';

create table if not exists public.mfl_pack_opens (
  open_tx       text primary key,
  pack_id       bigint not null,
  opener        text not null,
  block_height  bigint not null,
  opened_at     timestamptz not null,
  created_at    timestamptz not null default now()
);
create index if not exists mfl_pack_opens_opener_idx on public.mfl_pack_opens (opener, block_height);
create index if not exists mfl_pack_opens_opened_at_idx on public.mfl_pack_opens (opened_at desc);
comment on table public.mfl_pack_opens is 'MFL Pack openings (MFLPack.Opened) from the flow-items lane; opener = MFLPack.Withdraw.from in the same tx.';

create table if not exists public.mfl_player_deliveries (
  delivery_tx   text primary key,
  from_address  text not null,
  to_address    text not null,
  player_ids    bigint[] not null,
  block_height  bigint not null,
  delivered_at  timestamptz not null,
  created_at    timestamptz not null default now()
);
create index if not exists mfl_player_deliveries_to_idx on public.mfl_player_deliveries (to_address, block_height);
comment on table public.mfl_player_deliveries is 'MFL Players sent by MFL''s pack-distribution wallet(s) (lib/flow-items/registry.ts MFL_DISTRIBUTOR_WALLETS) to one recipient in one tx — the Players a pack opening produced.';

alter table public.mfl_pack_opens enable row level security;
alter table public.mfl_player_deliveries enable row level security;
drop policy if exists mfl_pack_opens_read on public.mfl_pack_opens;
create policy mfl_pack_opens_read on public.mfl_pack_opens for select to anon, authenticated using (true);
drop policy if exists mfl_player_deliveries_read on public.mfl_player_deliveries;
create policy mfl_player_deliveries_read on public.mfl_player_deliveries for select to anon, authenticated using (true);
revoke all on public.mfl_pack_opens, public.mfl_player_deliveries from anon, authenticated;
grant select on public.mfl_pack_opens, public.mfl_player_deliveries to anon, authenticated;

-- One row per opening in the window: its template (when RPC knows the pack), its delivery, and
-- the value of the Players it produced at their comparable AVERAGES (the squad-estimate basis:
-- same rating + position group with ≥ 3 sales, else same rating across groups with ≥ 3 —
-- lib/flow-items/read.ts compValueFor). value_usd is NULL unless EVERY delivered Player was
-- read and priced; players_priced says how many were.
create or replace function public.get_mfl_pack_openings(p_days integer default 30)
returns table (
  open_tx text, pack_id bigint, template_id bigint, template_name text, opened_at timestamptz,
  delivery_tx text, players integer, players_priced integer, value_usd numeric
)
language sql
stable
security invoker
set search_path = public
as $$
  with ladder as (
    select * from public.get_mfl_comp_ladder(30)
  ),
  by_rating as (
    select l.overall, sum(l.sales) as sales,
           (array_agg(l.mean_usd order by l.sales desc))[1] as mean_usd
    from ladder l group by l.overall
  ),
  opens as (
    select o.* from public.mfl_pack_opens o
    where o.opened_at >= now() - make_interval(days => greatest(1, least(p_days, 365)))
  ),
  matched as (
    select o.open_tx, o.pack_id, o.opened_at, d.delivery_tx, d.player_ids
    from opens o
    left join lateral (
      select d.delivery_tx, d.player_ids from public.mfl_player_deliveries d
      where d.to_address = o.opener and d.block_height between o.block_height and o.block_height + 300
      order by d.block_height
      limit 1
    ) d on true
  ),
  pv as (
    select m.open_tx, pid,
           coalesce(
             (select l.mean_usd from ladder l where l.overall = i.overall and l.position_group = public.mfl_position_group(i.positions) and l.sales >= 3),
             (select r.mean_usd from by_rating r where r.overall = i.overall and r.sales >= 3)
           ) as v
    from matched m
    cross join lateral unnest(coalesce(m.player_ids, '{}'::bigint[])) as pid
    left join public.flow_items i
      on i.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and i.kind = 'player' and i.nft_id = pid
  )
  select m.open_tx, m.pack_id, p.pack_template_id as template_id, t.name as template_name, m.opened_at, m.delivery_tx,
         coalesce(cardinality(m.player_ids), 0) as players,
         (select count(*) from pv where pv.open_tx = m.open_tx and pv.v is not null)::integer as players_priced,
         case when m.player_ids is not null and cardinality(m.player_ids) > 0
                   and (select count(*) from pv where pv.open_tx = m.open_tx and pv.v is null) = 0
              then round((select sum(pv.v) from pv where pv.open_tx = m.open_tx), 2) end as value_usd
  from matched m
  left join public.flow_items p
    on p.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and p.kind = 'pack' and p.nft_id = m.pack_id
  left join public.mfl_pack_templates t on t.id = p.pack_template_id
$$;

revoke execute on function public.get_mfl_pack_openings(integer) from public, anon, authenticated;
grant execute on function public.get_mfl_pack_openings(integer) to anon, authenticated, service_role;
