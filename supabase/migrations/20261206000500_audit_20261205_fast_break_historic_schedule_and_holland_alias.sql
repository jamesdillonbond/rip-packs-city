-- audit_20261205_fast_break_historic_schedule_and_holland_alias
--
-- (1) Fast Break HISTORIC schedule. Historic does not run every night: on 2026-12-05 Top Shot's strip
-- jumped "FINAL Thu, Dec 3" -> "OPEN Sun, Dec 6", so there was no slate that night. RPC kept no
-- schedule, so its Historic page could not tell "no slate tonight" from "not synced" and asked the
-- collector to sync a pool that did not exist. The sync reader now sends the date strip as
-- [date, status] pairs; fast_break_ingest_historic_schedule() stores them. The strip is the same for
-- every collector, so the table is keyed by date alone. A night the strip's own date range covers but
-- no longer lists is deleted AFTER the new rows are written (write first, delete only what this sync
-- did not write).
--
-- (2) "Ron Holland II": Top Shot's card name for nba_players "Ronald Holland II" (DET,
-- 7be70fb2-41ce-48d3-befd-724a05ea2a0e). It is the only fast_break_topshot_cards name that never
-- resolved (Classic + Pro 12-05). The league's spelling is an alias, never a rename. Normalized key
-- checked live: 'ronhollandii', no nba_players or alias collision.
--
-- Revert:
--   drop function public.fast_break_ingest_historic_schedule(jsonb);
--   drop table public.fast_break_historic_schedule;
--   delete from public.nba_player_aliases where alias_normalized = 'ronhollandii' and source = 'manual';
set local lock_timeout = '3s';

create table if not exists public.fast_break_historic_schedule (
  game_date date        primary key,
  status    text,
  seen_at   timestamptz not null default now()
);
alter table public.fast_break_historic_schedule enable row level security;
revoke all on public.fast_break_historic_schedule from anon, authenticated;
grant select, insert, update, delete on public.fast_break_historic_schedule to service_role;

create or replace function public.fast_break_ingest_historic_schedule(p jsonb)
returns jsonb
language plpgsql
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_min date;
  v_max date;
  v_written int := 0;
  v_dropped int := 0;
begin
  if jsonb_typeof(p->'schedule') is distinct from 'array' then
    raise exception 'fast_break_ingest_historic_schedule: a schedule array is required';
  end if;
  select min((x->>0)::date), max((x->>0)::date) into v_min, v_max
    from jsonb_array_elements(p->'schedule') x
   where x->>0 ~ '^\d{4}-\d{2}-\d{2}$';
  if v_min is null then
    return jsonb_build_object('written', 0, 'dropped', 0);
  end if;
  insert into public.fast_break_historic_schedule as s (game_date, status, seen_at)
  select distinct on ((x->>0)::date) (x->>0)::date, nullif(x->>1, ''), now()
    from jsonb_array_elements(p->'schedule') x
   where x->>0 ~ '^\d{4}-\d{2}-\d{2}$'
  on conflict (game_date) do update set status = excluded.status, seen_at = excluded.seen_at;
  get diagnostics v_written = row_count;
  delete from public.fast_break_historic_schedule s
   where s.game_date between v_min and v_max
     and not exists (select 1 from jsonb_array_elements(p->'schedule') x
                      where x->>0 ~ '^\d{4}-\d{2}-\d{2}$' and (x->>0)::date = s.game_date);
  get diagnostics v_dropped = row_count;
  return jsonb_build_object('written', v_written, 'dropped', v_dropped, 'from', v_min, 'to', v_max);
end
$function$;
revoke execute on function public.fast_break_ingest_historic_schedule(jsonb) from public, anon, authenticated;
grant execute on function public.fast_break_ingest_historic_schedule(jsonb) to service_role;
-- anon-exec: revoked (fast_break_ingest_historic_schedule) — new function; writes Top Shot's Historic date strip, called only by the sync route (service_role).

insert into public.nba_player_aliases (nba_player_id, alias_normalized, source)
select '7be70fb2-41ce-48d3-befd-724a05ea2a0e'::uuid, public.normalize_player_name('Ron Holland II'), 'manual'
 where exists (select 1 from public.nba_players where id = '7be70fb2-41ce-48d3-befd-724a05ea2a0e')
on conflict (alias_normalized) do nothing;
