-- audit_20261129_fast_break_user_results_and_projection_snapshots
-- Trevor 2026-11-29 ("Yes do it all", with screenshots of the 11-28 finals): score RPC against the
-- lineup the collector ACTUALLY played, not only the whole-slate pick.
--   1. fast_break_projection_snapshots — each player's projection as it stood before his game
--      tipped, written hourly by /api/cron/fast-break-predictions until tip-off. The live table
--      (nba_player_projections) keeps syncing after the game (11-28: 11:21 PM PT) and its
--      recent-form term takes in the game itself, so scoring against it would leak the answer.
--   2. fast_break_user_results — a finished Classic/Pro night as Top Shot shows it: WON/LOST,
--      rank, points, the target totals and each player's line ("Came in for Josh Giddey",
--      bench "Not needed"), read by the sync reader. Names are resolved to nba_player_id here.
-- Revert: drop function public.fast_break_ingest_user_results(jsonb);
--         drop table public.fast_break_user_results; drop table public.fast_break_projection_snapshots;
set local lock_timeout = '3s';

create table if not exists public.fast_break_projection_snapshots (
  game_date     date        not null,
  nba_player_id uuid        not null,
  game_id       uuid,
  stats         jsonb       not null,
  injury_status text,
  taken_at      timestamptz not null default now(),
  primary key (game_date, nba_player_id)
);
alter table public.fast_break_projection_snapshots enable row level security;
revoke all on public.fast_break_projection_snapshots from anon, authenticated;
grant select, insert, update, delete on public.fast_break_projection_snapshots to service_role;

create table if not exists public.fast_break_user_results (
  user_id     uuid        not null,
  run_id      uuid        not null references public.fast_break_runs(id) on delete cascade,
  game_date   date        not null,
  status      text        check (status in ('won', 'lost')),
  rank        integer     check (rank > 0),
  points      numeric,
  totals      jsonb       not null default '{}'::jsonb,
  players     jsonb       not null default '[]'::jsonb,
  captured_at timestamptz not null default now(),
  primary key (user_id, run_id, game_date)
);
alter table public.fast_break_user_results enable row level security;
revoke all on public.fast_break_user_results from anon, authenticated;
grant select, insert, update, delete on public.fast_break_user_results to service_role;

create or replace function public.fast_break_ingest_user_results(p jsonb)
returns jsonb
language plpgsql
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_user uuid := (p->>'user_id')::uuid;
  v_contest text := regexp_replace(coalesce(p->>'contest_id', ''),
                      '^(contest-run-nba-(classic|pro)-\d{4}-\d{2}-\d{2})-\d{4}-\d{2}-\d{2}$', '\1');
  v_run uuid;
  v_n int := 0;
begin
  if v_user is null or jsonb_typeof(p->'results') is distinct from 'array' then
    raise exception 'fast_break_ingest_user_results: user and a results array are required';
  end if;
  select id into v_run from public.fast_break_runs where contest_id = v_contest;
  if v_run is null then
    raise exception 'fast_break_ingest_user_results: no run for %', v_contest;
  end if;
  insert into public.fast_break_user_results as u
    (user_id, run_id, game_date, status, rank, points, totals, players, captured_at)
  select v_user, v_run, (x->>'date')::date, x->>'status',
         nullif(x->>'rank', '')::int, nullif(x->>'points', '')::numeric,
         coalesce(x->'totals', '{}'::jsonb),
         coalesce((select jsonb_agg(pl || jsonb_build_object('nba_player_id',
                     (select coalesce(np.id, npa.nba_player_id)
                        from (select public.normalize_player_name(pl->>'name') as k) kk
                        left join public.nba_players np on np.full_name_normalized = kk.k
                        left join public.nba_player_aliases npa on npa.alias_normalized = kk.k
                       limit 1)) order by ord)
                     from jsonb_array_elements(coalesce(x->'players', '[]'::jsonb)) with ordinality as e(pl, ord)), '[]'::jsonb),
         now()
    from jsonb_array_elements(p->'results') x
   where x->>'date' is not null and x->>'status' in ('won', 'lost')
  on conflict (user_id, run_id, game_date) do update
     set status = excluded.status, rank = excluded.rank, points = excluded.points,
         totals = excluded.totals, players = excluded.players, captured_at = excluded.captured_at;
  get diagnostics v_n = row_count;
  return jsonb_build_object('run_id', v_run, 'nights', v_n);
end
$function$;
revoke execute on function public.fast_break_ingest_user_results(jsonb) from public, anon, authenticated;
grant execute on function public.fast_break_ingest_user_results(jsonb) to service_role;
-- anon-exec: revoked (fast_break_ingest_user_results) — new function; writes a collector's finished-night results, called only by the sync route (service_role).
