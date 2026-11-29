-- audit_20261128_mfl_pack_mints
--
-- An MFL Pack's TEMPLATE (which pack product it is) for openings RPC never saw held: Packs are
-- often bought and opened within minutes (Pack #251483, 11-28 9:42 PM PT — bought from MFL and
-- opened before the 10-minute lane could read it), so flow_items has no template for them. The
-- template is on MFLPack.Minted(id, packTemplateID); MFL mints Packs in batches shortly before
-- they sell (370 mints in the 2 days before 11-28, ids 254,346–254,715). The flow-items openings
-- scan now records every Minted event here, and get_mfl_pack_openings falls back to it.
--
-- Also (same function): an opening is paired with the first delivery to its opener within 300
-- blocks, so a collector opening several Packs back to back could pair two openings with ONE
-- delivery and count its Players twice — 66 deliveries / 152 openings of 13,807 matched (1.1 %)
-- in the 60-day load of 11-28. A delivery claimed by more than one opening is now AMBIGUOUS:
-- those openings are returned unmatched (delivery_tx NULL, no value) — excluded, never guessed.
--
-- anon-exec: unchanged (get_mfl_pack_openings) — CREATE OR REPLACE of the function created in 20261129050000 with the same signature; ACL preserved (anon EXECUTE granted there, verified true).
-- Revert: re-apply 20261129050000's get_mfl_pack_openings body; drop table public.mfl_pack_mints;

set local lock_timeout = '3s';

create table if not exists public.mfl_pack_mints (
  pack_id       bigint primary key,
  template_id   bigint not null,
  block_height  bigint not null,
  minted_at     timestamptz not null,
  created_at    timestamptz not null default now()
);
comment on table public.mfl_pack_mints is 'MFLPack.Minted(id, packTemplateID) from the flow-items lane: which pack product each MFL Pack is.';
alter table public.mfl_pack_mints enable row level security;
drop policy if exists mfl_pack_mints_read on public.mfl_pack_mints;
create policy mfl_pack_mints_read on public.mfl_pack_mints for select to anon, authenticated using (true);
revoke all on public.mfl_pack_mints from anon, authenticated;
grant select on public.mfl_pack_mints to anon, authenticated;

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
  paired as (
    select o.open_tx, o.pack_id, o.opened_at, d.delivery_tx, d.to_address, d.player_ids
    from opens o
    left join lateral (
      select d.delivery_tx, d.to_address, d.player_ids from public.mfl_player_deliveries d
      where d.to_address = o.opener and d.block_height between o.block_height and o.block_height + 300
      order by d.block_height
      limit 1
    ) d on true
  ),
  claims as (
    select delivery_tx, to_address, count(*) as n from paired where delivery_tx is not null group by 1, 2
  ),
  matched as (
    select p.open_tx, p.pack_id, p.opened_at,
           case when c.n = 1 then p.delivery_tx end as delivery_tx,
           case when c.n = 1 then p.player_ids end as player_ids
    from paired p
    left join claims c on c.delivery_tx = p.delivery_tx and c.to_address = p.to_address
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
  select m.open_tx, m.pack_id, coalesce(p.pack_template_id, mm.template_id) as template_id, t.name as template_name, m.opened_at, m.delivery_tx,
         coalesce(cardinality(m.player_ids), 0) as players,
         (select count(*) from pv where pv.open_tx = m.open_tx and pv.v is not null)::integer as players_priced,
         case when m.player_ids is not null and cardinality(m.player_ids) > 0
                   and (select count(*) from pv where pv.open_tx = m.open_tx and pv.v is null) = 0
              then round((select sum(pv.v) from pv where pv.open_tx = m.open_tx), 2) end as value_usd
  from matched m
  left join public.flow_items p
    on p.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and p.kind = 'pack' and p.nft_id = m.pack_id
  left join public.mfl_pack_mints mm on mm.pack_id = m.pack_id
  left join public.mfl_pack_templates t on t.id = coalesce(p.pack_template_id, mm.template_id)
$$;
