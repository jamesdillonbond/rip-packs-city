-- audit_20261128_fast_break_historic_results
-- Fast Break HISTORIC: a finished night's result per collector, read off Top Shot's FINAL night view
-- by the sync reader (2026-11-28): rank ("You finished 310th"), Fast Break Points (197.5), the
-- five legends' points, the winning lineup's and best possible lineup's totals and the top
-- performers. It is how RPC scores its Historic projections (simulated games have no box score).
-- fast_break_ingest_historic_results() upserts per (user, contest); a re-read replaces the row.
-- Revert: drop function public.fast_break_ingest_historic_results(jsonb); drop table public.fast_break_historic_results;
set local lock_timeout = '3s';

create table if not exists public.fast_break_historic_results (
  user_id        uuid        not null,
  contest_id     text        not null,
  game_date      date        not null,
  rank           integer     check (rank > 0),
  points         numeric,
  winner_points  numeric,
  best_possible  numeric,
  legends        jsonb       not null default '[]'::jsonb,
  top_performers jsonb       not null default '[]'::jsonb,
  captured_at    timestamptz not null default now(),
  primary key (user_id, contest_id)
);
alter table public.fast_break_historic_results enable row level security;
revoke all on public.fast_break_historic_results from anon, authenticated;
grant select, insert, update, delete on public.fast_break_historic_results to service_role;

create or replace function public.fast_break_ingest_historic_results(p jsonb)
returns jsonb
language plpgsql
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_user uuid := (p->>'user_id')::uuid;
  v_n int := 0;
begin
  if v_user is null or jsonb_typeof(p->'results') is distinct from 'array' then
    raise exception 'fast_break_ingest_historic_results: user and a results array are required';
  end if;
  insert into public.fast_break_historic_results as h
    (user_id, contest_id, game_date, rank, points, winner_points, best_possible, legends, top_performers, captured_at)
  select v_user, x->>'contest_id', (x->>'date')::date,
         nullif(x->>'rank', '')::int, nullif(x->>'points', '')::numeric,
         nullif(x->>'winner_points', '')::numeric, nullif(x->>'best_possible', '')::numeric,
         coalesce(x->'legends', '[]'::jsonb), coalesce(x->'top_performers', '[]'::jsonb), now()
    from jsonb_array_elements(p->'results') x
   where x->>'contest_id' ~ '^run-fb-historic-' and x->>'date' is not null
  on conflict (user_id, contest_id) do update
     set game_date = excluded.game_date, rank = excluded.rank, points = excluded.points,
         winner_points = excluded.winner_points, best_possible = excluded.best_possible,
         legends = excluded.legends, top_performers = excluded.top_performers, captured_at = excluded.captured_at;
  get diagnostics v_n = row_count;
  return jsonb_build_object('nights', v_n);
end
$function$;
revoke execute on function public.fast_break_ingest_historic_results(jsonb) from public, anon, authenticated;
grant execute on function public.fast_break_ingest_historic_results(jsonb) to service_role;
-- anon-exec: revoked (fast_break_ingest_historic_results) — new function; writes a collector's Historic results, called only by the sync route (service_role).
