-- audit_20261205_nba_out_player_stat_handoff
--
-- Trevor 2026-12-05 ("yes, do #1 … dig deeper into how that exact injured player's role and impact should
-- impact the other players' stats. Don't count that twice"). Shipped after that night's Fast Break lock.
--
-- WHAT. New nba_apply_absence_boost(p_dates): when ESPN marks a regular OUT (3+ games, 15+ min a game this
-- season), 60 % of HIS projected stats go to the teammates projected to play — points, threes, shot attempts,
-- free throws, steals and turnovers by share of projected minutes; rebounds, assists and blocks by share of
-- those stats. Counted once: each teammate's share is scaled by (3 + n * shared) / (3 + n), the part of his
-- projection that assumed the player plays (ESPN's static preseason number, weight 3, fully; the season-to-date
-- form only for games they actually shared). A better-ranked source (DraftKings) is injury-aware and is never
-- touched; only the ranked ESPN row changes. The applied hand-off is stored in the new
-- nba_player_projections.absence_boost (jsonb, with the ids of who is out) and the method gains '+out-adj-v1',
-- so every run backs it out before re-applying (idempotent) and anyone can see why a number moved.
-- nba_espn_drain(): its upsert resets absence_boost (a rewritten row is plain again) and it calls the hand-off
-- after each projections response; a failed hand-off keeps the plain projections and fails the run visibly
-- ('absence_boost: …' in error, ok=false).
--
-- WHY. Walk-forward backtest on our box scores, tuned on Nov 1-17, judged on Nov 18 - Dec 4 (327 player-games
-- with a regular teammate out): DK-FP error 7.74 -> 7.52 and under-projection -2.65 -> -0.95 for them. The
-- double-count correction helped in both halves. Per-pair "how Y did when X sat" history helped on the first
-- half and HURT on the second (7.60 vs 7.54) — too few games per pair — so it is not used. Game totals and
-- spreads did not help either (project doc claude/fast-break-projection-sources-backtest-2026-12-05.md).
--
-- HOW (drain). md5-asserted splice of the LIVE body (prosrc md5 e04a385dc84dd249669fa7d65521c146, read
-- 2026-12-05 ~1:30 PM PT; the committed 20261128050912 copy does not match live — 20261128154406 spliced it),
-- each target asserted to occur exactly as often as expected; the pre-splice body is archived.
--
-- REVERT: restore flowty_archive.audit_20261205_nba_espn_drain_body.prosrc as the drain body (same header),
--   then drop function public.nba_apply_absence_boost(date[]); the column can stay (null = no hand-off) —
--   rows already adjusted heal on the next drain tick, which rewrites them plain.

SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public.nba_apply_absence_boost(p_dates date[])
returns jsonb
language plpgsql
set search_path to 'pg_catalog', 'public'
as $function$
-- 2026-12-05. When ESPN marks a regular OUT, hand 60 % of his own projected stats to the teammates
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
           -- 0.6 = the hand-off rate; the fraction = the share of the teammate's projection that assumed
           -- the player plays (ESPN's 3-game weight fully, the form part for the games they shared)
           0.6 * (3 + y.n * coalesce(h.f_in, 1)) / (3 + y.n) as k,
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
          join public.nba_player_game_stats xs on xs.game_id = ys.game_id and xs.nba_player_id = x.pid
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
-- anon-exec: revoked (nba_apply_absence_boost) — new writer; postgres (the drain's pg_cron role) and service_role only.
revoke execute on function public.nba_apply_absence_boost(date[]) from public, anon, authenticated;
grant execute on function public.nba_apply_absence_boost(date[]) to postgres, service_role;

CREATE TABLE IF NOT EXISTS flowty_archive.audit_20261205_nba_espn_drain_body (
  fn text PRIMARY KEY, prosrc text NOT NULL, md5 text NOT NULL, archived_at timestamptz NOT NULL DEFAULT now());
REVOKE ALL ON flowty_archive.audit_20261205_nba_espn_drain_body FROM PUBLIC, anon, authenticated;

-- anon-exec: unchanged (nba_espn_drain) — CREATE OR REPLACE, same signature; EXECUTE is postgres + service_role only (verified has_function_privilege anon=false 2026-12-05) and is preserved.
DO $do$
DECLARE
  v_src text;
  v_new text;
  v_n   int;

  t1 text := '  v_box_missing int := 0;';
  r1 text := '  v_box_missing int := 0;'
          || E'\n' || '  v_abs       jsonb;   -- 2026-12-05: what nba_apply_absence_boost did this tick'
          || E'\n' || '  v_abs_err   text;';

  t2 text := 'game_date = excluded.game_date, last_synced_at = now();';
  r2 text := 'game_date = excluded.game_date, last_synced_at = now(),'
          || E'\n' || '                 absence_boost = null;   -- 2026-12-05: a rewritten row is plain; the hand-off is re-applied below';

  t3 text := '          select count(*) into v_unseen from gone;' || E'\n' || '        end if;';
  r3 text := '          select count(*) into v_unseen from gone;' || E'\n' || '        end if;'
          || E'\n' || '        -- 2026-12-05: an OUT regular''s projected stats go to his teammates (counted once; see the function).'
          || E'\n' || '        -- A failure keeps the plain projections and fails the run visibly (v_abs_err below).'
          || E'\n' || '        begin'
          || E'\n' || '          v_abs := public.nba_apply_absence_boost(array[v_today, v_today + 1]);'
          || E'\n' || '        exception when others then'
          || E'\n' || '          get stacked diagnostics v_abs_err = message_text;'
          || E'\n' || '        end;';

  t4 text := '  v_ok := v_errs = 0;';
  r4 text := '  v_ok := v_errs = 0;'
          || E'\n' || '  if v_abs_err is not null then'
          || E'\n' || '    v_ok := false;'
          || E'\n' || '    v_error := coalesce(v_error || '' | '', '''') || ''absence_boost: '' || left(v_abs_err, 160);'
          || E'\n' || '  end if;';

  t5 text := '''boxscore_not_found'', v_box_missing,';
  r5 text := '''boxscore_not_found'', v_box_missing, ''absence_boost'', v_abs,';
BEGIN
  SELECT prosrc INTO v_src FROM pg_proc WHERE oid = 'public.nba_espn_drain()'::regprocedure;
  IF md5(v_src) IS DISTINCT FROM 'e04a385dc84dd249669fa7d65521c146' THEN
    RAISE EXCEPTION 'nba_espn_drain changed (md5 %) — re-read the live body before applying', md5(v_src);
  END IF;

  INSERT INTO flowty_archive.audit_20261205_nba_espn_drain_body (fn, prosrc, md5)
  VALUES ('nba_espn_drain()', v_src, md5(v_src)) ON CONFLICT (fn) DO NOTHING;

  v_new := v_src;
  v_n := (length(v_new) - length(replace(v_new, t1, ''))) / length(t1);
  IF v_n <> 1 THEN RAISE EXCEPTION 't1 occurs % times', v_n; END IF;
  v_new := replace(v_new, t1, r1);
  v_n := (length(v_new) - length(replace(v_new, t2, ''))) / length(t2);
  IF v_n <> 1 THEN RAISE EXCEPTION 't2 occurs % times', v_n; END IF;
  v_new := replace(v_new, t2, r2);
  v_n := (length(v_new) - length(replace(v_new, t3, ''))) / length(t3);
  IF v_n <> 1 THEN RAISE EXCEPTION 't3 occurs % times', v_n; END IF;
  v_new := replace(v_new, t3, r3);
  v_n := (length(v_new) - length(replace(v_new, t4, ''))) / length(t4);
  IF v_n <> 1 THEN RAISE EXCEPTION 't4 occurs % times', v_n; END IF;
  v_new := replace(v_new, t4, r4);
  v_n := (length(v_new) - length(replace(v_new, t5, ''))) / length(t5);
  IF v_n <> 2 THEN RAISE EXCEPTION 't5 occurs % times', v_n; END IF;
  v_new := replace(v_new, t5, r5);

  EXECUTE format(
    'CREATE OR REPLACE FUNCTION public.nba_espn_drain() RETURNS jsonb LANGUAGE plpgsql SET search_path TO %L, %L AS %L',
    'pg_catalog', 'public', v_new);

  RAISE NOTICE 'nba_espn_drain spliced: % -> %', md5(v_src), md5(v_new);
END
$do$;

-- Lock-taking DDL last (ACCESS EXCLUSIVE on a small table, bounded by lock_timeout above).
ALTER TABLE public.nba_player_projections ADD COLUMN IF NOT EXISTS absence_boost jsonb;
COMMENT ON COLUMN public.nba_player_projections.absence_boost IS
  'Stats added because a teammate ESPN marked OUT is sitting (nba_apply_absence_boost, 2026-12-05): per-stat amounts plus "out" = their nba_player_ids. NULL = plain projection.';
