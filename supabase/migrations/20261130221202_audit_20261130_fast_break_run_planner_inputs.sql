-- audit_20261130_fast_break_run_planner_inputs
--
-- Trevor 2026-11-30 ("Make sure we're planning this out right to ensure we're optimizing for the
-- entire run with the amount of uses I have" → "Yes" to building it into RPC): /api/fast-break/tonight
-- plans tonight's lineup over EVERY remaining night of the run, not one night ahead. Three inputs it
-- did not have:
--
--   1. The schedule for the whole run. nba_games only ever held today + tomorrow (the dispatch asked
--      ESPN for those two dates). Once a day (the 3 AM PT tick) the dispatch now also asks for the
--      next 14 days; the drain's scoreboard branch already upserts any slate_date it is given, and
--      projections stay today/tomorrow-only (the drain's projection join is unchanged). Games ESPN
--      lists with TBD teams (NBA Cup knockout nights) carry no team id, so the drain skips them and
--      that night stays "slate unknown" — the planner does not plan it.
--   2. Each player's latest projection (get_fb_latest_projections): a future night has no
--      projection row of its own, so the planner uses the player's most recent one.
--   3. Which sets and badges each player's Moments carry (get_fb_player_moment_traits), so a Pro
--      night's rule ("Only Moments with the Rookie Year badge…", "Only Origins, … or Mojo Moments…")
--      can be applied to nights whose cards Top Shot has not shown yet. Checked live 11-30 against
--      Top Shot's own qualifying lists: 32 of 32 cards tonight (Origins rule), 95 of 98 for 12-01
--      (flagship-sets rule).
--
-- Revert:
--   drop function public.get_fb_latest_projections(uuid[], date);
--   drop function public.get_fb_player_moment_traits(text);
--   restore nba_espn_dispatch from 20261128050200_audit_20261127_nba_box_scores_and_fast_break_nights.sql

create or replace function public.nba_espn_dispatch()
 returns jsonb
 language plpgsql
 set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_today  date := (now() at time zone 'America/Los_Angeles')::date;
  v_season int;
  v_req    bigint;
  v_n      int := 0;
  v_box    int := 0;
  v_dates  date[];
  d        date;
  g        record;
begin
  -- one batch in flight; the drain abandons anything older than 10 minutes
  if exists (select 1 from public.nba_espn_requests
              where drained_at is null and dispatched_at > now() - interval '10 minutes') then
    return jsonb_build_object('skipped', 'in_flight');
  end if;

  v_season := extract(year from v_today)::int
              + case when extract(month from v_today) >= 8 then 1 else 0 end;

  -- today + tomorrow every tick; the next 14 days once a day (the schedule for a whole Fast Break
  -- run — 2026-11-30). Schedules barely move, so one read a day is enough.
  v_dates := array[v_today, v_today + 1];
  if extract(hour from now() at time zone 'America/Los_Angeles') = 3 then
    v_dates := v_dates || array(select v_today + k from generate_series(2, 15) k);
  end if;

  foreach d in array v_dates loop
    v_req := net.http_get(
      url := 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates='
             || to_char(d, 'YYYYMMDD'),
      timeout_milliseconds := 20000);
    insert into public.nba_espn_requests (request_id, kind, slate_date, season_id)
    values (v_req, 'scoreboard', d, v_season);
    v_n := v_n + 1;
  end loop;

  v_req := net.http_get(
    url := 'https://lm-api-reads.fantasy.espn.com/apis/v3/games/fba/seasons/' || v_season
           || '/segments/0/leaguedefaults/1?view=kona_player_info',
    headers := jsonb_build_object('X-Fantasy-Filter',
      '{"players":{"limit":1000,"filterStatsForTopScoringPeriodIds":{"value":2,"additionalValue":["10'
      || v_season || '","00' || v_season || '"]},"sortPercOwned":{"sortPriority":1,"sortAsc":false}}}'),
    timeout_milliseconds := 30000);
  insert into public.nba_espn_requests (request_id, kind, slate_date, season_id)
  values (v_req, 'projections', v_today, v_season);
  v_n := v_n + 1;

  -- box scores: final ESPN games of the last 3 days with no stats yet, at most 12 a tick,
  -- each asked at most once an hour (a game whose summary keeps failing is not hammered).
  for g in
    select ng.id, ng.external_game_id, ng.game_date
      from public.nba_games ng
     where ng.status = 'final'
       and ng.external_game_id ~ '^4[0-9]{8}$'
       and ng.game_date between v_today - 3 and v_today
       and not exists (select 1 from public.nba_player_game_stats s where s.game_id = ng.id)
       and not exists (select 1 from public.nba_espn_requests r
                        where r.kind = 'boxscore' and r.game_id = ng.id
                          and r.dispatched_at > now() - interval '55 minutes')
     order by ng.game_date, ng.tipoff_at
     limit 12
  loop
    v_req := net.http_get(
      url := 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/summary?event='
             || g.external_game_id,
      timeout_milliseconds := 20000);
    insert into public.nba_espn_requests (request_id, kind, slate_date, season_id, game_id)
    values (v_req, 'boxscore', g.game_date, v_season, g.id);
    v_box := v_box + 1;
  end loop;

  return jsonb_build_object('dispatched', v_n + v_box, 'boxscores', v_box,
                            'season', v_season, 'today', v_today);
end
$function$;
-- anon-exec: unchanged (nba_espn_dispatch) — CREATE OR REPLACE of an existing fn, same signature; ACL preserved, verified anon=false.

-- Each player's most recent rankable projection, as of a date (the run planner's stand-in for a
-- future night that has no projection row yet). 14-day window: an older row is a player who has
-- not been on a slate for two weeks, and is better left out than planned on stale numbers.
create or replace function public.get_fb_latest_projections(p_player_ids uuid[], p_as_of date)
 returns table(nba_player_id uuid, game_date date, injury_status text,
               proj_points numeric, proj_rebounds numeric, proj_assists numeric, proj_steals numeric,
               proj_blocks numeric, proj_turnovers numeric, proj_threes numeric, proj_three_attempts numeric,
               proj_fgm numeric, proj_fga numeric, proj_ftm numeric, proj_fta numeric)
 language sql
 stable
 set search_path to 'pg_catalog', 'public'
as $function$
  select distinct on (p.nba_player_id)
         p.nba_player_id, p.game_date, p.injury_status,
         p.proj_points, p.proj_rebounds, p.proj_assists, p.proj_steals, p.proj_blocks, p.proj_turnovers,
         p.proj_threes, p.proj_three_attempts, p.proj_fgm, p.proj_fga, p.proj_ftm, p.proj_fta
    from public.nba_player_projections p
   where p.nba_player_id = any (p_player_ids)
     and p.proj_fp_dk is not null
     and p.game_date between p_as_of - 14 and p_as_of + 1
   order by p.nba_player_id, p.game_date desc, p.last_synced_at desc nulls last
$function$;
-- anon-exec: revoked (get_fb_latest_projections) — new reader for the signed-in tonight route (service role only); verified anon=false after apply.
revoke execute on function public.get_fb_latest_projections(uuid[], date) from public, anon, authenticated;
grant execute on function public.get_fb_latest_projections(uuid[], date) to service_role;

-- Per player: the set names and badge titles across ONE wallet's Top Shot Moments, so a Pro night's
-- rule text can be checked before Top Shot shows that night's cards. Name resolution mirrors
-- get_fb_eligible_players_v3 (direct name, then alias).
create or replace function public.get_fb_player_moment_traits(p_wallet_addr text)
 returns table(nba_player_id uuid, set_names text[], badges text[])
 language sql
 stable
 set search_path to 'pg_catalog', 'public'
as $function$
  with wm as materialized (
    select wmc.player_name, wmc.set_name,
           coalesce(be.play_tags, '[]'::jsonb) || coalesce(be.set_play_tags, '[]'::jsonb) as tags
      from wallet_moments_cache wmc
      left join badge_editions be
        on be.collection_id = wmc.collection_id and be.external_id = wmc.edition_key
     where wmc.wallet_address = p_wallet_addr
       and wmc.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
       and wmc.player_name is not null
  ),
  names as materialized (
    select n.player_name, coalesce(np_direct.id, np_alias.id) as pid
      from (select distinct player_name from wm) n
      left join nba_players np_direct on np_direct.full_name_normalized = normalize_player_name(n.player_name)
      left join nba_player_aliases npa on npa.alias_normalized = normalize_player_name(n.player_name)
      left join nba_players np_alias on np_alias.id = npa.nba_player_id
  ),
  resolved as materialized (
    select nm.pid, wm.set_name, wm.tags
      from wm join names nm on nm.player_name = wm.player_name
     where nm.pid is not null
  ),
  sets as (
    select pid, array_agg(distinct set_name order by set_name) as set_names
      from resolved where set_name is not null group by pid
  ),
  badges as (
    select r.pid, array_agg(distinct t->>'title' order by t->>'title') as badges
      from resolved r cross join lateral jsonb_array_elements(r.tags) t
     where jsonb_typeof(r.tags) = 'array' and t->>'title' is not null
     group by r.pid
  )
  select p.pid, coalesce(s.set_names, '{}'), coalesce(b.badges, '{}')
    from (select distinct pid from resolved) p
    left join sets s on s.pid = p.pid
    left join badges b on b.pid = p.pid
$function$;
-- anon-exec: revoked (get_fb_player_moment_traits) — new reader of one wallet's Moments for the signed-in tonight route (service role only); verified anon=false after apply.
revoke execute on function public.get_fb_player_moment_traits(text) from public, anon, authenticated;
grant execute on function public.get_fb_player_moment_traits(text) to service_role;
