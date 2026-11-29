-- audit_20261128_fast_break_saved_lineup
-- Classic/Pro: the collector's SAVED lineup for a night, read off Top Shot's Fast Break page by the
-- sync reader (2026-11-28 ~5:15 PM PT). Once a player's game starts Top Shot locks him in his slot
-- ("<name> locked in - game started"), and once the slate tips the bench locks too ("<name> locked
-- on the bench"). RPC's tonight route kept recommending a fresh five after tip-off — including a
-- player locked on the bench as a starter, and ignoring locked starters' stats toward the target.
-- This stores the saved lineup so the route can keep what is locked and fill only the open slots.
-- fast_break_ingest_saved_lineup() replaces (user, run, night) wholesale.
-- Revert: drop function public.fast_break_ingest_saved_lineup(jsonb); drop table public.fast_break_saved_lineup;
set local lock_timeout = '3s';

create table if not exists public.fast_break_saved_lineup (
  user_id       uuid        not null,
  run_id        uuid        not null references public.fast_break_runs(id) on delete cascade,
  game_date     date        not null,
  player_name   text        not null,
  nba_player_id uuid,
  slot          smallint    check (slot between 1 and 10),
  on_bench      boolean     not null default false,
  locked        boolean     not null default false,
  captured_at   timestamptz not null default now(),
  primary key (user_id, run_id, game_date, player_name)
);
alter table public.fast_break_saved_lineup enable row level security;
revoke all on public.fast_break_saved_lineup from anon, authenticated;
grant select, insert, update, delete on public.fast_break_saved_lineup to service_role;

create or replace function public.fast_break_ingest_saved_lineup(p jsonb)
returns jsonb
language plpgsql
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_user uuid := (p->>'user_id')::uuid;
  v_date date := (p->>'today')::date;
  v_contest text := regexp_replace(coalesce(p->>'contest_id', ''),
                      '^(contest-run-nba-(classic|pro)-\d{4}-\d{2}-\d{2})-\d{4}-\d{2}-\d{2}$', '\1');
  v_run uuid;
  v_n int := 0;
begin
  if v_user is null or v_date is null or jsonb_typeof(p->'lineup') is distinct from 'array' then
    raise exception 'fast_break_ingest_saved_lineup: user, date and a lineup array are required';
  end if;
  select id into v_run from public.fast_break_runs where contest_id = v_contest;
  if v_run is null then
    raise exception 'fast_break_ingest_saved_lineup: no run for %', v_contest;
  end if;
  -- Replace the night's saved lineup: a player taken out on Top Shot must not linger.
  delete from public.fast_break_saved_lineup where user_id = v_user and run_id = v_run and game_date = v_date;
  insert into public.fast_break_saved_lineup
    (user_id, run_id, game_date, player_name, nba_player_id, slot, on_bench, locked, captured_at)
  select v_user, v_run, v_date, x->>'name',
         (select coalesce(np.id, npa.nba_player_id)
            from (select public.normalize_player_name(x->>'name') as k) kk
            left join public.nba_players np on np.full_name_normalized = kk.k
            left join public.nba_player_aliases npa on npa.alias_normalized = kk.k
           limit 1),
         nullif(x->>'slot', '')::smallint, coalesce((x->>'bench')::boolean, false),
         coalesce((x->>'locked')::boolean, false), now()
    from jsonb_array_elements(p->'lineup') x
   where coalesce(x->>'name', '') <> ''
  on conflict (user_id, run_id, game_date, player_name) do nothing;
  get diagnostics v_n = row_count;
  return jsonb_build_object('run_id', v_run, 'date', v_date, 'players', v_n);
end
$function$;
revoke execute on function public.fast_break_ingest_saved_lineup(jsonb) from public, anon, authenticated;
grant execute on function public.fast_break_ingest_saved_lineup(jsonb) to service_role;
-- anon-exec: revoked (fast_break_ingest_saved_lineup) — new function; writes a collector's saved lineup, called only by the sync route (service_role).
