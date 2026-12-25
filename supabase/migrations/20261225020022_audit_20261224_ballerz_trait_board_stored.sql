-- audit_20261224_ballerz_trait_board_stored (2026-12-24 PT)
--
-- get_ballerz_trait_board() aggregated all 9,902 Ballerz and their holders on every uncached call:
-- 20 calls, mean 5.5 s, max 16.0 s, over the reader's 8 s bound on four routes (daytime monitor,
-- 12-24 5:33 PM PT). Its inputs change once a day (the holder census, 3:17 AM PT); traits never do.
-- Now the census builds it once and stores it, and the reader reads one row.
--
-- 1. ballerz_trait_board_store: one row, service_role only (RLS on, no policy).
-- 2. build_ballerz_trait_board(): the old body, unchanged.
-- 3. refresh_ballerz_trait_board(): builds, then writes. A failed build leaves yesterday's board.
-- 4. get_ballerz_trait_board(): the stored board, with built_at; builds on the spot only if none was ever stored.
--
-- anon-exec: revoked (build_ballerz_trait_board) - new fn; REVOKE below names all three roles.
-- anon-exec: revoked (refresh_ballerz_trait_board) - new fn; REVOKE below names all three roles.
-- anon-exec: unchanged (get_ballerz_trait_board) - CREATE OR REPLACE of an existing fn; ACL preserved, anon=false since 20261224155321.
--
-- Revert: re-run the get_ballerz_trait_board() block of 20261224155321; drop function public.refresh_ballerz_trait_board();
--         drop function public.build_ballerz_trait_board(); drop table public.ballerz_trait_board_store;
set local lock_timeout = '3s';

create table public.ballerz_trait_board_store (
  only_row boolean primary key default true check (only_row),
  board jsonb not null,
  built_at timestamptz not null
);
alter table public.ballerz_trait_board_store enable row level security;
revoke all on public.ballerz_trait_board_store from public, anon, authenticated;
grant select, insert, update on public.ballerz_trait_board_store to service_role;

create or replace function public.build_ballerz_trait_board()
returns jsonb
language sql stable
set search_path = public, pg_temp
as $$
  with b as materialized (
    select template_id, baller_number, team, role, body, hair, jersey,
           string_to_array(coalesce(accessories, 'None'), ', ') as acc,
           overall, shooting, playmaking, defense, dunks
    from ballerz_templates where minted > 0
  ), h as materialized (
    select i.template_id, min(i.holder_address) as holder
    from flow_items i
    where i.collection_id = '8ea6e910-7755-4130-8372-59693ee9b187' and i.kind = 'baller'
      and i.holder_address is not null and i.template_id is not null
      and not exists (select 1 from flowty_excluded_addresses x where lower(x.address) = i.holder_address)
    group by i.template_id
  ), t as (
    select v.trait, v.value, b.template_id, b.baller_number, b.role, b.overall, b.shooting, b.playmaking, b.defense, b.dunks, h.holder
    from b left join h on h.template_id = b.template_id
    cross join lateral (
      select 'team' as trait, b.team as value
      union all select 'role', b.role
      union all select 'body', b.body
      union all select 'hair', b.hair
      union all select 'jersey', b.jersey
      union all select 'accessory', a from unnest(b.acc) a
    ) v
    where v.value is not null and v.value <> ''
  ), g as (
    select trait, value, count(*) as n,
           round(avg(overall), 1) as overall, round(avg(shooting), 1) as shooting, round(avg(playmaking), 1) as playmaking,
           round(avg(defense), 1) as defense, round(avg(dunks), 1) as dunks,
           max(overall) as best, (array_agg(template_id order by overall desc nulls last, template_id))[1] as best_template,
           (array_agg(baller_number order by overall desc nulls last, template_id))[1] as best_number,
           count(*) filter (where role = 'Captain') as captains,
           count(holder) as located, count(distinct holder) as holders
    from t group by trait, value
  )
  select jsonb_build_object(
    'total', (select count(*) from b),
    'traits', (select coalesce(jsonb_agg(to_jsonb(g) order by trait, n, value), '[]'::jsonb) from g),
    'ratings', (select jsonb_object_agg(r.k, r.v) from (
      select s.k, jsonb_build_object('min', min(s.x), 'p10', percentile_disc(0.1) within group (order by s.x), 'p50', percentile_disc(0.5) within group (order by s.x),
               'p90', percentile_disc(0.9) within group (order by s.x), 'p99', percentile_disc(0.99) within group (order by s.x), 'max', max(s.x),
               'n90', count(*) filter (where s.x >= 90)) as v
      from b cross join lateral (values ('overall', b.overall), ('shooting', b.shooting::numeric), ('playmaking', b.playmaking::numeric), ('defense', b.defense::numeric), ('dunks', b.dunks::numeric)) s(k, x)
      where s.x is not null group by s.k) r)
  )
$$;
revoke execute on function public.build_ballerz_trait_board() from public, anon, authenticated;
grant execute on function public.build_ballerz_trait_board() to postgres, service_role;

create or replace function public.refresh_ballerz_trait_board()
returns jsonb
language plpgsql volatile
set search_path = public, pg_temp
as $$
declare
  v_board jsonb := public.build_ballerz_trait_board();
begin
  if coalesce((v_board->>'total')::int, 0) = 0 or jsonb_array_length(v_board->'traits') = 0 then
    raise exception 'refresh_ballerz_trait_board: built an empty board; the stored one is kept';
  end if;
  insert into ballerz_trait_board_store (only_row, board, built_at) values (true, v_board, clock_timestamp())
  on conflict (only_row) do update set board = excluded.board, built_at = excluded.built_at;
  return jsonb_build_object('total', v_board->'total', 'traits', jsonb_array_length(v_board->'traits'));
end
$$;
revoke execute on function public.refresh_ballerz_trait_board() from public, anon, authenticated;
grant execute on function public.refresh_ballerz_trait_board() to postgres, service_role;

create or replace function public.get_ballerz_trait_board()
returns jsonb
language sql stable
set search_path = public, pg_temp
as $$
  select coalesce(
    (select s.board || jsonb_build_object('built_at', s.built_at) from ballerz_trait_board_store s where s.only_row),
    public.build_ballerz_trait_board()
  )
$$;

select public.refresh_ballerz_trait_board();
