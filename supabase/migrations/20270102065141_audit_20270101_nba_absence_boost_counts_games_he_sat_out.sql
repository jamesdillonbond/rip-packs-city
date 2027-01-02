-- audit_20270101_nba_absence_boost_counts_games_he_sat_out
--
-- Trevor 2027-01-01 ("Figure it out"), after the Fast Break sync showed RPC's Classic whole-slate lineup
-- clearing 0 of 4 nights it had given a 66 % chance, and his own lineups short of RPC's projection on
-- 9 of 11 stat lines.
--
-- WHAT. nba_apply_absence_boost (20261206030000) hands an OUT regular's projected stats to his teammates,
-- scaled by the share of each teammate's games the two actually shared. That share joined the OUT player's
-- own box-score rows, and an inactive player has NO row for the games he sits, so every missed game dropped
-- out of the count and a long absence read as "shared every game": Anthony Edwards (out since Oct 26) has 3
-- rows in Minnesota's 34 games, so his teammates got the full 60 % every night. Live Dec 7 - Jan 1 the
-- hand-off touched 76 % of projected player-games (the backtest expected 13 %) and left them at 91.5 % of
-- projected points and rebounds. The pin's fixture gave the OUT player a did_play = false row for each
-- game he sat, a shape production never has, so it passed.
--
-- FIX. (1) shared = games the teammate played in which the OUT player also played, over ALL the
-- teammate's games (LEFT JOIN). (2) rate 0.6 -> 0.15, refit on the live games with (1) in place:
--   rate   Dec 7-19 pts MAE / pts actual:proj   Dec 20 - Jan 1
--   0      4.330 / 1.015                          4.452 / 1.043
--   0.15   4.328 / 0.994                          4.442 / 1.018
--   0.6    4.394 / 0.937                          4.499 / 0.948   (today's rate, with (1))
--   today  (0.6, inner join)  all games 4.526 / 0.915
-- Rebounds and assists are best at 0 by under 0.01 of MAE; 0.15 costs them at most 0.004 (rebounds actual
-- 97.2 % / 101.2 % of projection at 0.15, against 92.2 % / 95.0 % at 0.6).
-- The replay reproduced the stored hand-off to 0.02 points on average (positive control).
--
-- Only this function changes; nba_espn_drain is untouched and keeps calling it, and every call backs out the
-- stored hand-off before re-applying, so upcoming rows heal on the next projections tick.
-- ⚠ The shadow trial nba_projection_trials (2027-01-01 .. 08) stores cur_pts = this projection: rows
-- computed after this migration read the corrected number. Split its scores at this migration's time.
--
-- REVERT: re-apply the function block of 20261206030000_audit_20261205_nba_out_player_stat_handoff.sql
--   (60 %, inner join); the next drain tick re-applies it to upcoming rows.

SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public.nba_apply_absence_boost(p_dates date[])
returns jsonb
language plpgsql
set search_path to 'pg_catalog', 'public'
as $function$
-- 2026-12-05; rate and shared-games count corrected 2027-01-01. When ESPN marks a regular OUT, hand 15 %
-- (was 60 %) of his own projected stats to the teammates
-- projected to play. Points, threes, shot attempts, free throws, steals and turnovers follow each
-- teammate's share of projected minutes; rebounds, assists and blocks follow his share of those stats
-- (they go to whoever already gets them). Counted ONCE: a teammate's season-to-date average already
-- holds the games the player missed, so the hand-off is scaled by the share of the teammate's
-- projection that assumed the player was on the floor — ESPN's preseason number (weight 3 games)
-- assumes it fully, the form part only for the games they actually shared. Only ESPN rows that are
-- the ranked row change; a better-ranked source (DraftKings) is injury-aware and never touched.
-- Idempotent: the applied hand-off is kept in absence_boost and backed out before re-applying.
-- Walk-forward backtest Nov 1 - Dec 4 (fit Nov 1-17, judged Nov 18 - Dec 4, 327 affected player-games):
-- DK-FP error 7.74 -> 7.52, under-projection -2.65 -> -0.95.
-- 2027-01-01: live Dec 7 - Jan 1 (2,876 boosted player-games) the 60 % hand-off left boosted teammates at
-- 91.5 % of their projected points (plain: 103.2 %). Cause: "shared" was counted only over games in which
-- the OUT player has a box-score row, and a player who sits inactive has none, so a long absence (Anthony
-- Edwards: 3 rows in 34 team games) read as "always shared" and his teammates got the full hand-off every
-- night. Shared is now counted over the teammate's own games (LEFT JOIN), and the rate refit on the same
-- live games: 0.15 has the lowest points error in both halves (actual 99.4 % / 101.8 % of projection).
declare
  v_result jsonb;
begin
  with
  proj as materialized (
    select p.id, p.nba_player_id as pid, p.game_id, p.game_date as d, p.injury_status,
           (p.proj_fp_dk is not null) as rankable, p.absence_boost as old,
           case when pl.current_team_abbr in (g.home_team_abbr, g.away_team_abbr) then pl.current_team_abbr end as team,
           p.proj_points         - coalesce((p.absence_boost->>'pts')::numeric, 0)            as pts,
           p.proj_threes         - coalesce((p.absence_boost->>'threes')::numeric, 0)         as threes,
           p.proj_three_attempts - coalesce((p.absence_boost->>'three_attempts')::numeric, 0) as threes_att,
           p.proj_fgm            - coalesce((p.absence_boost->>'fgm')::numeric, 0)            as fgm,
           p.proj_fga            - coalesce((p.absence_boost->>'fga')::numeric, 0)            as fga,
           p.proj_ftm            - coalesce((p.absence_boost->>'ftm')::numeric, 0)            as ftm,
           p.proj_fta            - coalesce((p.absence_boost->>'fta')::numeric, 0)            as fta,
           p.proj_rebounds       - coalesce((p.absence_boost->>'reb')::numeric, 0)            as reb,
           p.proj_assists        - coalesce((p.absence_boost->>'ast')::numeric, 0)            as ast,
           p.proj_steals         - coalesce((p.absence_boost->>'stl')::numeric, 0)            as stl,
           p.proj_blocks         - coalesce((p.absence_boost->>'blk')::numeric, 0)            as blk,
           p.proj_turnovers      - coalesce((p.absence_boost->>'tov')::numeric, 0)            as tov,
           p.proj_minutes as mins,
           make_date(extract(year from p.game_date)::int - case when extract(month from p.game_date) < 8 then 1 else 0 end, 10, 1) as season_start
      from public.nba_player_projections p
      join public.nba_players pl on pl.id = p.nba_player_id
      join public.nba_games g on g.id = p.game_id
     where p.source = 'espn' and p.game_date = any(p_dates)
  ),
  form as materialized (   -- this season's games before the projected one (the drain's n) and minutes
    select pr.id, f.n, f.avg_min
      from proj pr
      cross join lateral (
        select count(*)::numeric as n, avg(s.minutes) as avg_min
          from public.nba_player_game_stats s
         where s.nba_player_id = pr.pid and s.did_play
           and s.game_date < pr.d and s.game_date >= pr.season_start) f
  ),
  outx as materialized (   -- a REGULAR ruled out: 3+ games and 15+ minutes a game this season
    select pr.*
      from proj pr join form fo on fo.id = pr.id
     where pr.injury_status in ('OUT', 'SUSPENSION') and pr.team is not null
       and fo.n >= 3 and fo.avg_min >= 15
  ),
  recv as materialized (   -- teammates projected to play whose row is the ranked one
    select pr.*, fo.n
      from proj pr join form fo on fo.id = pr.id
     where pr.rankable and pr.team is not null
       and coalesce(pr.injury_status, '') not in ('OUT', 'SUSPENSION')
       and pr.game_id in (select game_id from outx)
  ),
  tot as (
    select game_id, team, sum(coalesce(mins, 0)) as s_min, sum(coalesce(reb, 0)) as s_reb,
           sum(coalesce(ast, 0)) as s_ast, sum(coalesce(blk, 0)) as s_blk
      from recv group by 1, 2
  ),
  pairs as (
    select y.id, x.pid as xpid,
           -- 0.15 = the hand-off rate (refit 2027-01-01); the fraction = the share of the teammate's projection that assumed
           -- the player plays (ESPN's 3-game weight fully, the form part for the games they shared)
           0.15 * (3 + y.n * coalesce(h.f_in, 1)) / (3 + y.n) as k,
           coalesce(y.mins, 0) / nullif(t.s_min, 0) as w_min,
           coalesce(y.reb, 0)  / nullif(t.s_reb, 0) as w_reb,
           coalesce(y.ast, 0)  / nullif(t.s_ast, 0) as w_ast,
           coalesce(y.blk, 0)  / nullif(t.s_blk, 0) as w_blk,
           x.pts as x_pts, x.threes as x_threes, x.threes_att as x_threes_att, x.fgm as x_fgm, x.fga as x_fga,
           x.ftm as x_ftm, x.fta as x_fta, x.reb as x_reb, x.ast as x_ast, x.stl as x_stl, x.blk as x_blk, x.tov as x_tov
      from outx x
      join recv y on y.game_id = x.game_id and y.team = x.team
      join tot t on t.game_id = y.game_id and t.team = y.team
      left join lateral (
        select count(*) filter (where xs.did_play)::numeric / nullif(count(*), 0) as f_in
          from public.nba_player_game_stats ys
          left join public.nba_player_game_stats xs on xs.game_id = ys.game_id and xs.nba_player_id = x.pid
         where ys.nba_player_id = y.pid and ys.did_play and ys.team_abbr = y.team
           and ys.game_date < y.d and ys.game_date >= y.season_start) h on true
  ),
  boost as (
    select id, jsonb_build_object(
             'pts',            round(sum(coalesce(x_pts, 0)        * k * coalesce(w_min, 0)), 2),
             'threes',         round(sum(coalesce(x_threes, 0)     * k * coalesce(w_min, 0)), 2),
             'three_attempts', round(sum(coalesce(x_threes_att, 0) * k * coalesce(w_min, 0)), 2),
             'fgm',            round(sum(coalesce(x_fgm, 0)        * k * coalesce(w_min, 0)), 2),
             'fga',            round(sum(coalesce(x_fga, 0)        * k * coalesce(w_min, 0)), 2),
             'ftm',            round(sum(coalesce(x_ftm, 0)        * k * coalesce(w_min, 0)), 2),
             'fta',            round(sum(coalesce(x_fta, 0)        * k * coalesce(w_min, 0)), 2),
             'stl',            round(sum(coalesce(x_stl, 0)        * k * coalesce(w_min, 0)), 2),
             'tov',            round(sum(coalesce(x_tov, 0)        * k * coalesce(w_min, 0)), 2),
             'reb',            round(sum(coalesce(x_reb, 0)        * k * coalesce(w_reb, 0)), 2),
             'ast',            round(sum(coalesce(x_ast, 0)        * k * coalesce(w_ast, 0)), 2),
             'blk',            round(sum(coalesce(x_blk, 0)        * k * coalesce(w_blk, 0)), 2),
             'out',            jsonb_agg(distinct xpid)) as b
      from pairs group by id
  ),
  nv as (
    select pr.id, bo.b,
           round(pr.pts        + coalesce((bo.b->>'pts')::numeric, 0), 2)            as n_pts,
           round(pr.threes     + coalesce((bo.b->>'threes')::numeric, 0), 2)         as n_threes,
           round(pr.threes_att + coalesce((bo.b->>'three_attempts')::numeric, 0), 2) as n_threes_att,
           round(pr.fgm        + coalesce((bo.b->>'fgm')::numeric, 0), 2)            as n_fgm,
           round(pr.fga        + coalesce((bo.b->>'fga')::numeric, 0), 2)            as n_fga,
           round(pr.ftm        + coalesce((bo.b->>'ftm')::numeric, 0), 2)            as n_ftm,
           round(pr.fta        + coalesce((bo.b->>'fta')::numeric, 0), 2)            as n_fta,
           round(pr.reb        + coalesce((bo.b->>'reb')::numeric, 0), 2)            as n_reb,
           round(pr.ast        + coalesce((bo.b->>'ast')::numeric, 0), 2)            as n_ast,
           round(pr.stl        + coalesce((bo.b->>'stl')::numeric, 0), 2)            as n_stl,
           round(pr.blk        + coalesce((bo.b->>'blk')::numeric, 0), 2)            as n_blk,
           round(pr.tov        + coalesce((bo.b->>'tov')::numeric, 0), 2)            as n_tov
      from proj pr left join boost bo on bo.id = pr.id
     where pr.rankable and (pr.old is not null or bo.b is not null)
  ),
  upd as (
    update public.nba_player_projections p
       set proj_points = nv.n_pts, proj_threes = nv.n_threes, proj_three_attempts = nv.n_threes_att,
           proj_fgm = nv.n_fgm, proj_fga = nv.n_fga, proj_ftm = nv.n_ftm, proj_fta = nv.n_fta,
           proj_rebounds = nv.n_reb, proj_assists = nv.n_ast, proj_steals = nv.n_stl,
           proj_blocks = nv.n_blk, proj_turnovers = nv.n_tov,
           proj_fp_dk = public.nba_dk_fp(coalesce(nv.n_pts, 0), coalesce(nv.n_threes, 0), coalesce(nv.n_reb, 0),
                                         coalesce(nv.n_ast, 0), coalesce(nv.n_stl, 0), coalesce(nv.n_blk, 0),
                                         coalesce(nv.n_tov, 0)),
           absence_boost = nv.b,
           projection_method = regexp_replace(coalesce(p.projection_method, ''), '\+out-adj-v1$', '')
                               || case when nv.b is not null then '+out-adj-v1' else '' end
      from nv
     where p.id = nv.id
    returning (nv.b is not null) as boosted
  )
  select jsonb_build_object(
           'out_players', (select count(*) from outx),
           'boosted', (select count(*) from upd where boosted),
           'restored', (select count(*) from upd where not boosted))
    into v_result;
  return v_result;
end
$function$;

-- anon-exec: unchanged (nba_apply_absence_boost) — CREATE OR REPLACE, same signature; ACL preserved (EXECUTE postgres + service_role only; has_function_privilege anon=false read 2027-01-01).
