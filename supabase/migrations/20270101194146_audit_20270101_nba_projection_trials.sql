-- Shadow trial of new NBA points / threes projections (2027-01-01 .. 2027-01-08 PT). Trevor approved 2027-01-01.
-- Writes ONLY to nba_projection_trials. Nothing that sets lineups reads it; nba_player_projections is only read.
-- Rows are refreshed until tip-off and then left alone, so every score is a true pre-game projection.
-- REVERT: select cron.unschedule('rpc-nba-projection-trial');
--         drop view public.nba_projection_trial_scores;
--         drop function public.nba_projection_trial_refresh();
--         drop table public.nba_projection_trials;
set local lock_timeout = '3s';

create table public.nba_projection_trials (
  game_id uuid not null references public.nba_games(id) on delete cascade,
  nba_player_id uuid not null references public.nba_players(id) on delete cascade,
  game_date date not null,
  tipoff_at timestamptz not null,
  injury_status text,
  games_played integer not null,
  cur_pts numeric,            -- RPC's current projection
  cur_fg3m numeric,
  avg_pts numeric,            -- season-to-date average
  rate_pts numeric,           -- season points per minute x last-5-games minutes
  trial_pts numeric,          -- 0.9686 x mean(cur_pts, avg_pts, rate_pts)
  trial_fg3m numeric,         -- season-to-date average
  trial_fg3m_boosted numeric, -- the same plus the current absence boost
  opp_pts_allowed numeric,    -- for the later opponent test
  opp_fg3m_allowed numeric,
  computed_at timestamptz not null default now(),
  primary key (game_id, nba_player_id)
);
alter table public.nba_projection_trials enable row level security;
revoke all on public.nba_projection_trials from public, anon, authenticated;
grant all on public.nba_projection_trials to service_role;
comment on table public.nba_projection_trials is 'Shadow trial of NBA points/threes projections, 2027-01-01..08. Not read by any lineup code. Score with nba_projection_trial_scores.';

create function public.nba_projection_trial_refresh()
returns integer
language sql
set search_path to 'pg_catalog', 'public'
as $function$
  with proj as materialized (
    select p.nba_player_id as pid, p.game_id, g.game_date, g.tipoff_at, p.injury_status,
           p.proj_points as cur_pts, p.proj_threes as cur_fg3m,
           coalesce((p.absence_boost->>'threes')::numeric, 0) as boost3,
           case when pl.current_team_abbr = g.home_team_abbr then g.away_team_abbr
                when pl.current_team_abbr = g.away_team_abbr then g.home_team_abbr end as opp
      from public.nba_player_projections p
      join public.nba_games g on g.id = p.game_id
      join public.nba_players pl on pl.id = p.nba_player_id
     where p.source = 'espn' and p.proj_fp_dk is not null and p.proj_points is not null
       and g.game_date = (now() at time zone 'America/Los_Angeles')::date
       and g.game_date between date '2027-01-01' and date '2027-01-08'
       and g.tipoff_at > now()
  ),
  form as (
    select pr.pid, pr.game_id, f.*
      from proj pr
      cross join lateral (
        select count(*)::int as n, avg(s.pts) as avg_pts, avg(s.fg3m) as avg_fg3m,
               sum(s.pts) / nullif(sum(s.minutes), 0) * avg(s.minutes) filter (where s.rn <= 5) as rate_pts
          from (select b.pts, b.fg3m, b.minutes, row_number() over (order by b.game_date desc) as rn
                  from public.nba_player_game_stats b
                 where b.nba_player_id = pr.pid and b.did_play
                   and b.game_date >= date '2026-10-15' and b.game_date < pr.game_date) s) f
  ),
  tm as materialized (
    select game_id, team_abbr, sum(pts) as pts, sum(fg3m) as fg3m
      from public.nba_player_game_stats
     where did_play and game_date >= date '2026-10-15'
       and game_date < (now() at time zone 'America/Los_Angeles')::date
       and exists (select 1 from proj)
     group by 1, 2
  ),
  allowed as (
    select a.team_abbr as opp, avg(b.pts) as pts, avg(b.fg3m) as fg3m
      from tm a join tm b on b.game_id = a.game_id and b.team_abbr <> a.team_abbr
     group by 1
  ),
  ins as (
    insert into public.nba_projection_trials as t
      (game_id, nba_player_id, game_date, tipoff_at, injury_status, games_played, cur_pts, cur_fg3m, avg_pts,
       rate_pts, trial_pts, trial_fg3m, trial_fg3m_boosted, opp_pts_allowed, opp_fg3m_allowed, computed_at)
    select pr.game_id, pr.pid, pr.game_date, pr.tipoff_at, pr.injury_status, f.n, pr.cur_pts, pr.cur_fg3m,
           round(f.avg_pts, 2), round(f.rate_pts, 2),
           -- fewer than 5 games: no stable average yet, so only the scale is applied
           round(0.9686 * case when f.n >= 5 and f.rate_pts is not null
                               then (pr.cur_pts + f.avg_pts + f.rate_pts) / 3 else pr.cur_pts end, 2),
           round(case when f.n >= 5 then f.avg_fg3m else pr.cur_fg3m end, 2),
           round(case when f.n >= 5 then f.avg_fg3m + pr.boost3 else pr.cur_fg3m end, 2),
           round(al.pts, 1), round(al.fg3m, 1), now()
      from proj pr
      join form f on f.pid = pr.pid and f.game_id = pr.game_id
      left join allowed al on al.opp = pr.opp
    on conflict (game_id, nba_player_id) do update set
      tipoff_at = excluded.tipoff_at, injury_status = excluded.injury_status, games_played = excluded.games_played,
      cur_pts = excluded.cur_pts, cur_fg3m = excluded.cur_fg3m, avg_pts = excluded.avg_pts, rate_pts = excluded.rate_pts,
      trial_pts = excluded.trial_pts, trial_fg3m = excluded.trial_fg3m, trial_fg3m_boosted = excluded.trial_fg3m_boosted,
      opp_pts_allowed = excluded.opp_pts_allowed, opp_fg3m_allowed = excluded.opp_fg3m_allowed, computed_at = excluded.computed_at
    returning 1
  )
  select count(*)::int from ins
$function$;
revoke execute on function public.nba_projection_trial_refresh() from public, anon, authenticated;
grant execute on function public.nba_projection_trial_refresh() to postgres, service_role;

create view public.nba_projection_trial_scores with (security_invoker = on) as
select t.*, pl.full_name, s.minutes as act_minutes, s.pts as act_pts, s.fg3m as act_fg3m
  from public.nba_projection_trials t
  join public.nba_players pl on pl.id = t.nba_player_id
  join public.nba_player_game_stats s on s.game_id = t.game_id and s.nba_player_id = t.nba_player_id and s.did_play;
revoke all on public.nba_projection_trial_scores from public, anon, authenticated;
grant select on public.nba_projection_trial_scores to service_role;