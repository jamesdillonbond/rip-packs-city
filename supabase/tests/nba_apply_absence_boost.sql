-- DB invariant: an OUT regular's projected stats handed to his teammates (2026-12-05).
--
-- Rules pinned here:
--   (a) a regular ESPN marks OUT (3+ games, 15+ min a game this season) hands 15 % (60 % until 2027-01-01) of his own projected
--       stats to the teammates projected to play: points by share of projected minutes, rebounds and
--       assists by share of those stats;
--   (b) counted once: a teammate whose season average already holds games the player missed gets only the
--       share of his projection that assumed the player plays — (3 + n * shared) / (3 + n); shared counts the
--       teammate's games, so a game the player sat with NO box-score row at all (production: an inactive
--       player has none) is not shared (2027-01-01 — the old fixture gave him a did_play=false row, a shape
--       production never has, and the inner join passed);
--   (c) idempotent: a second call changes nothing; proj_fp_dk is recomputed from the new stats;
--   (d) the player back to ACTIVE restores every teammate to the plain projection and drops the tag;
--   (e) a bench player (under 15 min) hands nothing; a row a better source ranks (proj_fp_dk null) and the
--       other team are never touched.
--
-- The function DDL below is VERBATIM from
-- supabase/migrations/20270102065141_audit_20270101_nba_absence_boost_counts_games_he_sat_out.sql;
-- __tests__/db-invariants-drift-guard.test.ts fails CI on drift.
--
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE TABLE public.nba_players (id uuid PRIMARY KEY, full_name text, current_team_abbr text);
CREATE TABLE public.nba_games (id uuid PRIMARY KEY, game_date date, home_team_abbr text, away_team_abbr text);
CREATE TABLE public.nba_player_game_stats (
  game_id uuid, espn_athlete_id text, nba_player_id uuid, game_date date, team_abbr text,
  did_play boolean, minutes numeric, PRIMARY KEY (game_id, espn_athlete_id));
CREATE TABLE public.nba_player_projections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), nba_player_id uuid, game_id uuid, game_date date,
  proj_points numeric, proj_rebounds numeric, proj_assists numeric, proj_threes numeric,
  proj_three_attempts numeric, proj_fgm numeric, proj_fga numeric, proj_ftm numeric, proj_fta numeric,
  proj_steals numeric, proj_blocks numeric, proj_turnovers numeric, proj_minutes numeric,
  proj_fp_dk numeric, injury_status text, source text, projection_method text, absence_boost jsonb);

CREATE FUNCTION public.nba_dk_fp(p_pts numeric, p_fg3m numeric, p_reb numeric, p_ast numeric,
  p_stl numeric, p_blk numeric, p_tov numeric) RETURNS numeric LANGUAGE sql IMMUTABLE AS $$
  select round(p_pts + 0.5 * p_fg3m + 1.25 * p_reb + 1.5 * p_ast + 2 * p_stl + 2 * p_blk - 0.5 * p_tov, 2)
$$;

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

-- players: X (the regular), Y1 (shared all his games with X), Y2 (half of his with X out), B (bench, 10 min),
-- D (ranked by a better source), W (other team)
INSERT INTO nba_players VALUES
  ('00000000-0000-0000-0000-00000000000a', 'X Regular', 'AAA'),
  ('00000000-0000-0000-0000-0000000000b1', 'Y One', 'AAA'),
  ('00000000-0000-0000-0000-0000000000b2', 'Y Two', 'AAA'),
  ('00000000-0000-0000-0000-0000000000bb', 'B Bench', 'AAA'),
  ('00000000-0000-0000-0000-0000000000dd', 'D Ranked Elsewhere', 'AAA'),
  ('00000000-0000-0000-0000-0000000000ee', 'W Other Team', 'BBB');
INSERT INTO nba_games
  SELECT ('00000000-0000-0000-0000-0000000001' || lpad(i::text, 2, '0'))::uuid, date '2026-11-01' + i, 'AAA', 'BBB'
    FROM generate_series(1, 10) i;
INSERT INTO nba_games VALUES ('00000000-0000-0000-0000-000000000999', date '2026-12-05', 'AAA', 'BBB');
-- X plays games 1-5 (30 min) and sits 6-10; Y1 plays only 1-5; Y2 plays 1-10; B plays 1-10 at 10 min
INSERT INTO nba_player_game_stats
  SELECT g.id, p.k || i, p.id, g.game_date, 'AAA', p.plays, case when p.plays then p.mins end
    FROM generate_series(1, 10) i
    JOIN nba_games g ON g.id = ('00000000-0000-0000-0000-0000000001' || lpad(i::text, 2, '0'))::uuid
    CROSS JOIN LATERAL (VALUES
      ('x', '00000000-0000-0000-0000-00000000000a'::uuid, i <= 5, 30),
      ('y1', '00000000-0000-0000-0000-0000000000b1'::uuid, i <= 5, 30),
      ('y2', '00000000-0000-0000-0000-0000000000b2'::uuid, true, 10),
      ('b', '00000000-0000-0000-0000-0000000000bb'::uuid, true, 10)) p(k, id, plays, mins)
   WHERE p.k <> 'y1' OR i <= 5;

INSERT INTO nba_player_projections (nba_player_id, game_id, game_date, proj_points, proj_rebounds, proj_assists,
  proj_threes, proj_steals, proj_blocks, proj_turnovers, proj_minutes, proj_fp_dk, injury_status, source, projection_method) VALUES
  ('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-000000000999', '2026-12-05', 20, 8, 4, 0, 0, 0, 0, 30, 36, 'OUT', 'espn', 'espn-season-projection-v1+form-k3'),
  ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-000000000999', '2026-12-05', 15, 6, 3, 0, 0, 0, 0, 30, 27, 'ACTIVE', 'espn', 'espn-season-projection-v1+form-k3'),
  ('00000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-000000000999', '2026-12-05', 5, 2, 1, 0, 0, 0, 0, 10, 9, 'ACTIVE', 'espn', 'espn-season-projection-v1+form-k3'),
  ('00000000-0000-0000-0000-0000000000dd', '00000000-0000-0000-0000-000000000999', '2026-12-05', 9, 3, 2, 0, 0, 0, 0, 20, NULL, 'ACTIVE', 'espn', 'espn-season-projection-v1'),
  ('00000000-0000-0000-0000-0000000000ee', '00000000-0000-0000-0000-000000000999', '2026-12-05', 12, 4, 2, 0, 0, 0, 0, 30, 20, 'ACTIVE', 'espn', 'espn-season-projection-v1');

CREATE TEMP VIEW pj AS
  SELECT pl.full_name, p.* FROM nba_player_projections p JOIN nba_players pl ON pl.id = p.nba_player_id;

-- (a) + (b)
SELECT _assert_eq((nba_apply_absence_boost(array[date '2026-12-05'])->>'boosted'), '2', 'a: the two receivers are boosted');
-- Y1 shared every game with X: 15 + 20 * 0.15 * (30/40) = 17.25; rebounds by rebound share 6/8: 6 + 8 * 0.15 * 0.75 = 6.9
SELECT _assert_eq((SELECT proj_points::text FROM pj WHERE full_name = 'Y One'), '17.25', 'a: points by minutes share');
SELECT _assert_eq((SELECT proj_rebounds::text FROM pj WHERE full_name = 'Y One'), '6.90', 'a: rebounds by rebound share');
SELECT _assert_eq((SELECT proj_assists::text FROM pj WHERE full_name = 'Y One'), '3.45', 'a: assists by assist share');
-- Y2 shared 5 of 10 games: k = 0.15 * (3 + 10 * 0.5) / 13; 5 + 20 * k * 0.25 = 5.46
SELECT _assert_eq((SELECT proj_points::text FROM pj WHERE full_name = 'Y Two'), '5.46', 'b: counted once — games he already played without X');
SELECT _assert_eq((SELECT projection_method FROM pj WHERE full_name = 'Y One'), 'espn-season-projection-v1+form-k3+out-adj-v1', 'a: tagged');
SELECT _assert_eq((SELECT absence_boost->'out'->>0 FROM pj WHERE full_name = 'Y One'), '00000000-0000-0000-0000-00000000000a', 'a: names who is out');
SELECT _assert_eq((SELECT proj_fp_dk::text FROM pj WHERE full_name = 'Y One'), (SELECT nba_dk_fp(17.25, 0, 6.9, 3.45, 0, 0, 0)::text), 'c: fantasy points recomputed');

-- (c) idempotent
SELECT nba_apply_absence_boost(array[date '2026-12-05']);
SELECT _assert_eq((SELECT proj_points::text FROM pj WHERE full_name = 'Y One'), '17.25', 'c: a second call changes nothing');
SELECT _assert_eq((SELECT proj_points::text FROM pj WHERE full_name = 'Y Two'), '5.46', 'c: a second call changes nothing (Y2)');

-- (b) production shape (2027-01-01): an inactive player has NO box-score row for the games he sits. Drop X's
-- did_play=false rows: Y2 still shared only 5 of his 10 games, so nothing changes. The inner join of 12-05 saw
-- only X's 5 rows, read "shared 5 of 5" and gave Y2 5 + 20 * 0.15 * 0.25 = 5.75.
DELETE FROM nba_player_game_stats WHERE nba_player_id = '00000000-0000-0000-0000-00000000000a' AND NOT did_play;
SELECT nba_apply_absence_boost(array[date '2026-12-05']);
SELECT _assert_eq((SELECT proj_points::text FROM pj WHERE full_name = 'Y Two'), '5.46', 'b: a game he sat with no box-score row is not a shared game');
SELECT _assert_eq((SELECT proj_points::text FROM pj WHERE full_name = 'Y One'), '17.25', 'b: no box-score row changes nothing for a teammate who only played with him');

-- (e) untouched rows
SELECT _assert_eq((SELECT proj_points::text FROM pj WHERE full_name = 'D Ranked Elsewhere'), '9', 'e: a row a better source ranks is untouched');
SELECT _assert((SELECT absence_boost IS NULL FROM pj WHERE full_name = 'W Other Team'), 'e: the other team is untouched');
SELECT _assert((SELECT absence_boost IS NULL FROM pj WHERE full_name = 'X Regular'), 'e: the OUT player himself gets nothing');

-- (d) back to ACTIVE: everything restored
UPDATE nba_player_projections SET injury_status = 'ACTIVE' WHERE nba_player_id = '00000000-0000-0000-0000-00000000000a';
SELECT _assert_eq((nba_apply_absence_boost(array[date '2026-12-05'])->>'restored'), '2', 'd: both restored');
SELECT _assert_eq((SELECT proj_points::text FROM pj WHERE full_name = 'Y One'), '15.00', 'd: back to the plain projection');
SELECT _assert_eq((SELECT proj_rebounds::text FROM pj WHERE full_name = 'Y Two'), '2.00', 'd: back to the plain projection (Y2)');
SELECT _assert_eq((SELECT projection_method FROM pj WHERE full_name = 'Y One'), 'espn-season-projection-v1+form-k3', 'd: tag dropped');
SELECT _assert((SELECT absence_boost IS NULL FROM pj WHERE full_name = 'Y One'), 'd: hand-off cleared');

-- (e) a bench player OUT hands nothing
UPDATE nba_player_projections SET injury_status = 'OUT' WHERE nba_player_id = '00000000-0000-0000-0000-0000000000bb';
INSERT INTO nba_player_projections (nba_player_id, game_id, game_date, proj_points, proj_rebounds, proj_assists, proj_minutes, proj_fp_dk, injury_status, source, projection_method)
VALUES ('00000000-0000-0000-0000-0000000000bb', '00000000-0000-0000-0000-000000000999', '2026-12-05', 3, 1, 1, 10, 5, 'OUT', 'espn', 'espn-season-projection-v1');
SELECT _assert_eq((nba_apply_absence_boost(array[date '2026-12-05'])->>'out_players'), '0', 'e: under 15 minutes is not a regular');

ROLLBACK;
