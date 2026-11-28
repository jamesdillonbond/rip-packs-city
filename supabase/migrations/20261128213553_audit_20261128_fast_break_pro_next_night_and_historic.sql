-- audit_20261128_fast_break_pro_next_night_and_historic
--
-- Trevor 2026-11-28: "Figure out pro and historical runs too".
--
-- 1. PRO, one night ahead. A Pro night allows only some Moments, and Top Shot lists them per night
--    (11-29 Pro chip: 215 cards). The Top Shot sync now also reads the NEXT night's cards and
--    fast_break_ingest_topshot() stores them under that night's date, so /api/fast-break/tonight can
--    plan tonight's Pro lineup around tomorrow. Base: 20261128195017 (live prosrc md5-matched).
--    NOTE: the reader sends players as tuples [name, left, total]; the next-night insert reads both
--    the tuple and the object shape (the route normalises tonight's list but passes next_night as sent).
-- 2. HISTORIC (nbatopshot.com/fastbreak?league=simulation): five franchise legends under 350 Roster
--    Points, scored on Fast Break Points. fast_break_historic_pool holds the collector's own pool per
--    night (Roster Points with THEIR collector discount, PTS/REB/AST/STL/BLK; STL/BLK null for a
--    legend already in their saved lineup — the page hides them there). fast_break_ingest_historic()
--    replaces a night's pool wholesale for that collector.
-- Both tables: RLS on, no anon/authenticated access; service_role writes through the functions.
-- Revert: re-apply 20261128195017's ingest body; drop function public.fast_break_ingest_historic(jsonb);
--         drop table public.fast_break_historic_pool;
set local lock_timeout = '3s';

create table if not exists public.fast_break_historic_pool (
  user_id     uuid        not null,
  game_date   date        not null,
  contest_id  text        not null,
  player_name text        not null,
  rp          smallint    not null check (rp between 1 and 350),
  pts         numeric     not null,
  reb         numeric     not null,
  ast         numeric     not null,
  stl         numeric,
  blk         numeric,
  in_lineup   boolean     not null default false,
  captured_at timestamptz not null default now(),
  primary key (user_id, game_date, player_name)
);
alter table public.fast_break_historic_pool enable row level security;
revoke all on public.fast_break_historic_pool from anon, authenticated;
grant select, insert, update, delete on public.fast_break_historic_pool to service_role;

create or replace function public.fast_break_ingest_historic(p jsonb)
returns jsonb
language plpgsql
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_user uuid := (p->>'user_id')::uuid;
  v_date date := (p->>'today')::date;
  v_contest text := p->>'contest_id';
  v_n int := 0;
begin
  if v_user is null or v_date is null or coalesce(v_contest, '') !~ '^run-fb-historic-' then
    raise exception 'fast_break_ingest_historic: user, date and a run-fb-historic contest id are required';
  end if;
  if jsonb_typeof(p->'pool') is distinct from 'array' or jsonb_array_length(p->'pool') < 5 then
    raise exception 'fast_break_ingest_historic: pool must list at least 5 legends';
  end if;
  -- Replace the night's pool: a legend no longer offered must not linger.
  delete from public.fast_break_historic_pool where user_id = v_user and game_date = v_date;
  insert into public.fast_break_historic_pool
    (user_id, game_date, contest_id, player_name, rp, pts, reb, ast, stl, blk, in_lineup, captured_at)
  select v_user, v_date, v_contest, x->>0, (x->>1)::smallint, (x->>2)::numeric, (x->>3)::numeric,
         (x->>4)::numeric, nullif(x->>5, '')::numeric, nullif(x->>6, '')::numeric, (x->>7) = '1', now()
    from jsonb_array_elements(p->'pool') x
   where coalesce(x->>0, '') <> ''
  on conflict (user_id, game_date, player_name) do nothing;
  get diagnostics v_n = row_count;
  return jsonb_build_object('date', v_date, 'contest_id', v_contest, 'legends', v_n);
end
$function$;
revoke execute on function public.fast_break_ingest_historic(jsonb) from public, anon, authenticated;
grant execute on function public.fast_break_ingest_historic(jsonb) to service_role;
-- anon-exec: revoked (fast_break_ingest_historic) — new function; writes a collector's pool, called only by the sync route (service_role).

create or replace function public.fast_break_ingest_topshot(p jsonb)
returns jsonb
language plpgsql
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_contest text := regexp_replace(coalesce(p->>'contest_id', ''),
                      '^(contest-run-nba-(classic|pro)-\d{4}-\d{2}-\d{2})-\d{4}-\d{2}-\d{2}$', '\1');
  v_m text[];
  v_mode text;
  v_start date;
  v_end date;
  v_today date := coalesce((p->>'today')::date, (now() at time zone 'America/New_York')::date);
  v_user uuid := (p->>'user_id')::uuid;
  v_run uuid;
  v_name text;
  v_nights int := 0;
  v_unparsed int := 0;
  v_cards int := 0;
  v_unresolved int := 0;
  v_uses int := 0;
  v_results int := 0;
  v_next_cards int := 0;
begin
  v_m := regexp_match(v_contest, '^contest-run-nba-(classic|pro)-(\d{4}-\d{2}-\d{2})$');
  if v_m is null then
    raise exception 'fast_break_ingest_topshot: unrecognised contest id %', p->>'contest_id';
  end if;
  v_mode := v_m[1];
  v_start := v_m[2]::date;
  select max((x->>'date')::date) into v_end
    from jsonb_array_elements(coalesce(p->'nights', '[]'::jsonb)) x;
  if v_end is null or v_end < v_start then
    raise exception 'fast_break_ingest_topshot: no nights for %', v_contest;
  end if;

  insert into public.fast_break_runs as r
    (name, start_date, end_date, lineup_size, format, objective, has_captain, is_active, mode, contest_id)
  values ('', v_start, v_end, 5, v_mode, 'thresholds', false, false, v_mode, v_contest)
  on conflict (contest_id) where contest_id is not null
  do update set start_date = excluded.start_date,
                end_date = greatest(r.end_date, excluded.end_date),
                mode = excluded.mode
  returning id, end_date into v_run, v_end;

  v_name := initcap(v_mode) || ' Run — ' || to_char(v_start, 'Mon FMDD') || '–' ||
            case when date_trunc('month', v_start) = date_trunc('month', v_end)
                 then to_char(v_end, 'FMDD') else to_char(v_end, 'Mon FMDD') end;
  update public.fast_break_runs set name = v_name where id = v_run and name is distinct from v_name;

  if v_today between v_start and v_end then
    update public.fast_break_runs set is_active = (id = v_run)
     where mode = v_mode and is_active is distinct from (id = v_run);
  end if;

  insert into public.fast_break_nights as n (run_id, game_date, objective, targets, source)
  select v_run, (x->>'date')::date, x->>'objective',
         public.fast_break_parse_targets(x->>'objective'), 'topshot_page_sync'
    from jsonb_array_elements(coalesce(p->'nights', '[]'::jsonb)) x
   where x->>'date' is not null and coalesce(x->>'objective', '') <> ''
  on conflict (run_id, game_date) do update
     set objective = excluded.objective, targets = excluded.targets, source = excluded.source;
  get diagnostics v_nights = row_count;
  select count(*) into v_unparsed
    from public.fast_break_nights where run_id = v_run and targets = '{}'::jsonb;

  -- The collector's own result per night, read off Top Shot's date chips (won / lost / open …).
  if v_user is not null then
    insert into public.fast_break_user_nights as un (user_id, run_id, game_date, status, captured_at)
    select v_user, v_run, (x->>'date')::date, x->>'status', now()
      from jsonb_array_elements(coalesce(p->'nights', '[]'::jsonb)) x
     where x->>'date' is not null
       and x->>'status' in ('won', 'lost', 'live', 'open', 'upcoming', 'missed', 'no_entry')
    on conflict (user_id, run_id, game_date) do update
       set status = excluded.status, captured_at = excluded.captured_at;
    get diagnostics v_results = row_count;
  end if;

  if v_user is not null and jsonb_typeof(p->'players') = 'array' then
    insert into public.fast_break_topshot_cards as c
      (user_id, run_id, game_date, player_name, nba_player_id, plays_left, plays_total, captured_at)
    select v_user, v_run, v_today, x->>'name',
           (select coalesce(np.id, npa.nba_player_id)
              from (select public.normalize_player_name(x->>'name') as k) kk
              left join public.nba_players np on np.full_name_normalized = kk.k
              left join public.nba_player_aliases npa on npa.alias_normalized = kk.k
             limit 1),
           nullif(x->>'left', '')::smallint, nullif(x->>'total', '')::smallint, now()
      from jsonb_array_elements(p->'players') x
     where coalesce(x->>'name', '') <> ''
    on conflict (user_id, run_id, game_date, player_name) do update
       set nba_player_id = excluded.nba_player_id, plays_left = excluded.plays_left,
           plays_total = excluded.plays_total, captured_at = excluded.captured_at;
    get diagnostics v_cards = row_count;

    -- The next night's cards (2026-11-28): on Pro they are the only list of what that night allows.
    if jsonb_typeof(p->'next_night'->'players') = 'array' and (p->'next_night'->>'date') is not null
       and (p->'next_night'->>'date')::date between v_start and v_end then
      insert into public.fast_break_topshot_cards as c
        (user_id, run_id, game_date, player_name, nba_player_id, plays_left, plays_total, captured_at)
      select v_user, v_run, (p->'next_night'->>'date')::date,
             coalesce(x->>0, x->>'name'),
             (select coalesce(np.id, npa.nba_player_id)
                from (select public.normalize_player_name(coalesce(x->>0, x->>'name')) as k) kk
                left join public.nba_players np on np.full_name_normalized = kk.k
                left join public.nba_player_aliases npa on npa.alias_normalized = kk.k
               limit 1),
             nullif(coalesce(x->>1, x->>'left'), '')::smallint, nullif(coalesce(x->>2, x->>'total'), '')::smallint, now()
        from jsonb_array_elements(p->'next_night'->'players') x
       where coalesce(x->>0, x->>'name', '') <> ''
      on conflict (user_id, run_id, game_date, player_name) do update
         set nba_player_id = excluded.nba_player_id, plays_left = excluded.plays_left,
             plays_total = excluded.plays_total, captured_at = excluded.captured_at;
      get diagnostics v_next_cards = row_count;
    end if;
    select count(*) into v_unresolved
      from public.fast_break_topshot_cards
     where user_id = v_user and run_id = v_run and game_date = v_today and nba_player_id is null;

    if p->>'wallet' is not null then
      insert into public.fast_break_player_uses as u
        (user_id, run_id, nba_player_id, highest_tier_owned, total_allowed, times_used,
         dates_used, best_moment_id, best_serial, updated_at)
      select v_user, v_run, c.nba_player_id, e.highest_tier::tier_type, c.plays_total,
             c.plays_total - c.plays_left, '{}'::date[], e.best_moment_id, e.best_serial, now()
        from public.fast_break_topshot_cards c
        join public.get_fb_eligible_players_v3(p->>'wallet', v_run, v_user) e
          on e.nba_player_id = c.nba_player_id
       where c.user_id = v_user and c.run_id = v_run and c.game_date = v_today
         and c.plays_total is not null and c.plays_left is not null
         and c.plays_total - c.plays_left > 0
      on conflict (user_id, run_id, nba_player_id) do update
         set times_used = excluded.times_used,
             total_allowed = excluded.total_allowed, updated_at = now();
      get diagnostics v_uses = row_count;
    end if;
  end if;

  return jsonb_build_object('run_id', v_run, 'run', v_name, 'mode', v_mode,
                            'active', v_today between v_start and v_end,
                            'nights_upserted', v_nights, 'nights_unparsed', v_unparsed,
                            'cards', v_cards, 'cards_unresolved', v_unresolved, 'uses_synced', v_uses,
                            'night_results', v_results, 'next_night_cards', v_next_cards);
end
$function$;
-- anon-exec: unchanged (fast_break_ingest_topshot) — CREATE OR REPLACE of an existing fn, same signature; ACL preserved (service_role only since 20261128161222).
