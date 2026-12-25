-- audit_20261224_ballerz_trait_board_stored (written 2026-12-24 PT; QUEUED, not applied)
--
-- The daytime monitor's 5:33 PM PT filing (docs/overnight/inbox/2026-12-25T0136Z-…): the new
-- get_ballerz_trait_board() overran the app's 8 s bound on four routes. Measured 12-24 ~6:00 PM PT:
-- its holder step fetches every Baller's row from flow_items (9,793 rows spread over a 305 MB table,
-- 9,913 blocks) to learn who holds it. pg_stat_statements for the PostgREST call: 20 calls, mean
-- 5,473 ms, max 15,965 ms, of which 4,004 ms a call is disk reads. Nothing else on the estate keeps
-- those rows in memory, so the read is slow whenever they are cold. The trait and rating steps
-- together are about 1,000 blocks and half a second.
--
-- The board changes when the holder census runs (once a day, ~3:17 AM PT) or the Flow EVM read lands
-- (~2:28 PM PT); a Baller's traits never change. So the board is computed on a schedule and stored:
--
-- 1. compute_ballerz_trait_board() — the body get_ballerz_trait_board() had, unchanged.
-- 2. ballerz_trait_board_kept — one row: the board and when it was computed.
-- 3. refresh_ballerz_trait_board() — computes and stores. A computed board that is empty or
--    misshapen, an error and a statement-timeout kill all leave the stored board as it was and are
--    recorded as a failed run (pipeline ballerz-trait-board-refresh).
-- 4. get_ballerz_trait_board() — same name, same answer shape, so no app change: returns the stored
--    board (one row, a handful of blocks). With no stored board, or one more than 26 hours old (eight
--    missed refreshes), it computes live as it does today, so a dead schedule cannot leave an old
--    board on the page for good.
-- 5. pg_cron rpc-ballerz-trait-board-refresh, every 3 hours at :26 (8 heavy reads a day; the app asked 20
--    times in the function's first ten hours). The board is at most 3 hours behind the census, plus the
--    hour the app keeps its copy.
--
-- Every function is service_role only, as before.
--
-- Revert: select cron.unschedule('rpc-ballerz-trait-board-refresh');
--         then CREATE OR REPLACE get_ballerz_trait_board() from migration 20261224155321 (lines 29-78);
--         drop function public.refresh_ballerz_trait_board(); drop function public.compute_ballerz_trait_board();
--         drop table public.ballerz_trait_board_kept;
--         delete from public.pipeline_cadence_watchlist where pipeline = 'ballerz-trait-board-refresh';
set local lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public.compute_ballerz_trait_board()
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
revoke execute on function public.compute_ballerz_trait_board() from public, anon, authenticated;
grant execute on function public.compute_ballerz_trait_board() to postgres, service_role;

create table if not exists public.ballerz_trait_board_kept (
  id          boolean     primary key default true check (id),
  board       jsonb       not null,
  computed_at timestamptz not null default now()
);
comment on table public.ballerz_trait_board_kept is
  'One row: the BALLERZ trait board as refresh_ballerz_trait_board() last computed it (pg_cron rpc-ballerz-trait-board-refresh, every 3 hours). get_ballerz_trait_board() reads it; older than 26 hours it is ignored and the board is computed live.';
alter table public.ballerz_trait_board_kept enable row level security;
revoke all on public.ballerz_trait_board_kept from public, anon, authenticated;
grant select on public.ballerz_trait_board_kept to service_role;

CREATE OR REPLACE FUNCTION public.refresh_ballerz_trait_board()
returns jsonb
language plpgsql
set search_path = public, pg_temp
as $fn$
declare
  v_start timestamptz := clock_timestamp();
  v_board jsonb;
  v_total integer;
  v_lines integer;
  v_err   text;
  v_out   jsonb;
begin
  begin
    v_board := compute_ballerz_trait_board();
    v_total := (v_board ->> 'total')::integer;
    v_lines := case when jsonb_typeof(v_board -> 'traits') = 'array' then jsonb_array_length(v_board -> 'traits') end;
    if coalesce(v_total, 0) > 0 and coalesce(v_lines, 0) > 0 and jsonb_typeof(v_board -> 'ratings') = 'object' then
      insert into ballerz_trait_board_kept as k (id, board, computed_at)
      values (true, v_board, clock_timestamp())
      on conflict (id) do update set board = excluded.board, computed_at = excluded.computed_at;
    else
      v_err := 'the computed board is empty or misshapen; the stored board is unchanged';
    end if;
  exception when query_canceled or others then
    -- Everything after this is one read of one row and one insert: bounded without the timer.
    v_err := sqlerrm;
  end;
  v_out := jsonb_build_object(
    'total', v_total, 'trait_lines', v_lines, 'stored', v_err is null,
    'stored_board_age_minutes', (select round(extract(epoch from clock_timestamp() - k.computed_at) / 60) from ballerz_trait_board_kept k where k.id));
  insert into pipeline_runs (pipeline, collection_slug, started_at, finished_at, rows_found, rows_written, ok, error, extra)
  values ('ballerz-trait-board-refresh', 'ballerz', v_start, clock_timestamp(), v_lines,
          case when v_err is null then 1 else 0 end, v_err is null, v_err, v_out);
  return v_out;
end
$fn$;
revoke execute on function public.refresh_ballerz_trait_board() from public, anon, authenticated;
grant execute on function public.refresh_ballerz_trait_board() to postgres, service_role;

-- anon-exec: unchanged (get_ballerz_trait_board) — CREATE OR REPLACE of an existing fn; ACL preserved, has_function_privilege('anon', oid, 'EXECUTE') read false 2026-12-24.
CREATE OR REPLACE FUNCTION public.get_ballerz_trait_board()
returns jsonb
language sql stable
set search_path = public, pg_temp
as $$
  select coalesce(
    (select k.board from ballerz_trait_board_kept k where k.id and k.computed_at > now() - interval '26 hours'),
    compute_ballerz_trait_board())
$$;

insert into public.pipeline_cadence_watchlist (pipeline, max_silent_minutes, severity, notes, is_active, max_minutes_without_success)
values ('ballerz-trait-board-refresh', 400, 'info',
        'pg_cron rpc-ballerz-trait-board-refresh (26 */3 * * * UTC) since 2026-12-24. Stores the BALLERZ trait board. Silent or failing for 26 hours = get_ballerz_trait_board() computes live again (slow, as before 12-24), not a wrong page.',
        true, 780)
on conflict (pipeline) do nothing;

select cron.schedule('rpc-ballerz-trait-board-refresh', '26 */3 * * *', $cron$SELECT public.refresh_ballerz_trait_board()$cron$);

-- Store the first board now, so the reader is fast from the first call. A failure here is recorded
-- and leaves the reader computing live.
select public.refresh_ballerz_trait_board();
