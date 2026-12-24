-- 2026-12-24 (NFL All Day roadmap; Trevor: "continuing to build out features … feature parity for NFL All Day"): Big Weeks —
-- every NFL player's box-score line from a game week beside his NFL All Day market: how many Moments (editions) he has, the
-- cheapest live ask, and how many of his Moments sold in the 7 days before kickoff vs the 48 hours after. The NFL twin of
-- Top Shot's Big Nights (20261212154254), keyed on the game WEEK (Tuesday–Monday) because the NFL plays by the week.
-- Sources: player_game_stats + espn_game_events (ESPN box scores, the espn-game-logs pg_net lane — facts, no projections),
-- player_identities (espn_id -> players.id: the PERSON, never a name match), editions, allday_edition_floor_ask (verified asks),
-- sales minus registry buy-backs.
-- Two tables on purpose: the week rows freeze when their window closes, but an ASK must always be today's. A floor stored
-- beside an October line would be an October price; the view joins the one current market row per player instead.
-- anon-exec: revoked (refresh_allday_nfl_weeks) — SECDEF writer; postgres / service_role / cron_heavy only. Tables and views:
-- service_role only (the page and /api/public/insights/allday-big-weeks read them server-side).
-- Schedule: the _cron migration beside this one (pg_cron 'rpc-allday-nfl-weeks', hourly at :33).
-- Revert: SELECT cron.unschedule('rpc-allday-nfl-weeks'); DROP VIEW public.v_insights_allday_nfl_week_dates;
--         DROP VIEW public.v_insights_allday_nfl_weeks; DROP FUNCTION public.refresh_allday_nfl_weeks(integer);
--         DROP TABLE public.allday_nfl_weeks; DROP TABLE public.allday_nfl_player_market;

CREATE TABLE public.allday_nfl_player_market (
  espn_id           text        PRIMARY KEY,
  allday_name       text        NOT NULL,
  editions          integer     NOT NULL,
  listed_editions   integer     NOT NULL DEFAULT 0,
  floor_ask         numeric(12,2),
  floor_external_id text,
  computed_at       timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE public.allday_nfl_weeks (
  week_start      date        NOT NULL,  -- the Tuesday that opens the NFL week (Tue–Mon)
  espn_id         text        NOT NULL,
  event_id        text        NOT NULL,
  season          integer,
  season_type     integer,               -- 2 regular season, 3 postseason (ESPN)
  game_date       date        NOT NULL,
  kickoff_at      timestamptz,
  player_name     text        NOT NULL,
  position        text,
  team_abbr       text,
  opp_abbr        text,
  is_home         boolean,
  pass_yds        integer, pass_td integer, pass_int integer,
  rush_yds        integer, rush_td integer,
  receptions      integer, rec_yds integer, rec_td integer,
  return_td       integer,
  tackles         integer, sacks numeric, tfl integer, pass_def integer, def_int integer, def_td integer,
  fg_made         integer, fg_att integer, kick_pts integer,
  fp_half_ppr     numeric,
  sales_before_7d integer,
  sales_after_48h integer,
  after_complete  boolean     NOT NULL DEFAULT false,
  computed_at     timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (week_start, espn_id)
);

ALTER TABLE public.allday_nfl_player_market ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.allday_nfl_weeks         ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.allday_nfl_player_market, public.allday_nfl_weeks FROM anon, authenticated;
GRANT ALL ON public.allday_nfl_player_market, public.allday_nfl_weeks TO service_role;

-- Writer. Step 1 rewrites the one-row-per-player market (today's asks). Step 2 recomputes every player line whose game was in
-- the last p_days (the 48 h window is open until kickoff + 48 h, and ESPN corrects lines for days). Write first, then delete
-- only rows this run covered and did not write. Keeps 400 days, so a whole season stays browsable.
CREATE FUNCTION public.refresh_allday_nfl_weeks(p_days integer DEFAULT 9)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  c_ad   constant uuid := 'dee28451-5d62-409e-a1ad-a83f763ac070';
  v_t0   timestamptz := clock_timestamp();
  v_stamp timestamptz := clock_timestamp();
  v_from date := (now() AT TIME ZONE 'America/New_York')::date - greatest(p_days, 0);
  v_market int := 0; v_written int := 0; v_deleted int := 0; v_pruned int := 0; v_weeks int := 0;
BEGIN
  WITH pe AS MATERIALIZED (
    SELECT DISTINCT pi.espn_id, ed.id, ed.external_id::text AS ext, p.name::text AS pname
      FROM public.player_identities pi
      JOIN public.players  p  ON p.id = pi.player_id
      JOIN public.editions ed ON ed.collection_id = c_ad AND ed.player_id = pi.player_id
     WHERE pi.collection_id = c_ad AND pi.espn_id IS NOT NULL
  ), fa AS MATERIALIZED (
    -- MATERIALIZED: as a join partner the view re-sorts the whole book once per edition (20 s, measured 12-24)
    SELECT f.edition_id, f.floor_ask FROM public.allday_edition_floor_ask f WHERE f.floor_ask > 0
  ), m AS (
    SELECT pe.espn_id,
           mode() WITHIN GROUP (ORDER BY pe.pname) AS allday_name,
           count(DISTINCT pe.id)::int AS editions,
           count(fa.floor_ask)::int   AS listed_editions,
           min(fa.floor_ask)          AS floor_ask,
           (array_agg(pe.ext ORDER BY fa.floor_ask ASC NULLS LAST, pe.ext) FILTER (WHERE fa.floor_ask > 0))[1] AS floor_ext
      FROM pe LEFT JOIN fa ON fa.edition_id = pe.id
     GROUP BY pe.espn_id
  ), ins AS (
    INSERT INTO public.allday_nfl_player_market AS t
      (espn_id, allday_name, editions, listed_editions, floor_ask, floor_external_id, computed_at)
    SELECT m.espn_id, m.allday_name, m.editions, m.listed_editions, m.floor_ask, m.floor_ext, v_stamp FROM m
    ON CONFLICT (espn_id) DO UPDATE SET
      allday_name = EXCLUDED.allday_name, editions = EXCLUDED.editions, listed_editions = EXCLUDED.listed_editions,
      floor_ask = EXCLUDED.floor_ask, floor_external_id = EXCLUDED.floor_external_id, computed_at = EXCLUDED.computed_at
    RETURNING 1
  )
  SELECT count(*) INTO v_market FROM ins;
  -- an empty read is a failed read here (1,400+ players have Moments): keep yesterday's rows and say ok=false
  IF v_market > 0 THEN
    DELETE FROM public.allday_nfl_player_market t WHERE t.computed_at < v_stamp;
  END IF;

  WITH st AS (
    -- one row per player per week; a player traded mid-week cannot play twice, but the newest game wins if data says so
    SELECT DISTINCT ON (x.week_start, x.espn_id) x.*
      FROM (
        SELECT (e.event_date - ((extract(isodow FROM e.event_date)::int + 5) % 7)) AS week_start,
               g.espn_id, g.event_id, e.event_date, e.starts_at,
               max(g.season) AS season, max(g.season_type) AS season_type,
               max(g.team_abbr) AS team_abbr, max(g.opponent_abbr) AS opp_abbr, bool_or(g.is_home) AS is_home,
               max(espn_num(g.stats->>'passingYards'))        FILTER (WHERE g.category = 'passing')   AS pass_yds,
               max(espn_num(g.stats->>'passingTouchdowns'))   FILTER (WHERE g.category = 'passing')   AS pass_td,
               max(espn_num(g.stats->>'interceptions'))       FILTER (WHERE g.category = 'passing')   AS pass_int,
               max(espn_num(g.stats->>'rushingYards'))        FILTER (WHERE g.category = 'rushing')   AS rush_yds,
               max(espn_num(g.stats->>'rushingTouchdowns'))   FILTER (WHERE g.category = 'rushing')   AS rush_td,
               max(espn_num(g.stats->>'receptions'))          FILTER (WHERE g.category = 'receiving') AS receptions,
               max(espn_num(g.stats->>'receivingYards'))      FILTER (WHERE g.category = 'receiving') AS rec_yds,
               max(espn_num(g.stats->>'receivingTouchdowns')) FILTER (WHERE g.category = 'receiving') AS rec_td,
               sum(coalesce(espn_num(g.stats->>'kickReturnTouchdowns'), espn_num(g.stats->>'puntReturnTouchdowns')))
                 FILTER (WHERE g.category IN ('kickReturns', 'puntReturns'))                          AS return_td,
               max(espn_num(g.stats->>'totalTackles'))        FILTER (WHERE g.category = 'defensive') AS tackles,
               max(espn_num(g.stats->>'sacks'))               FILTER (WHERE g.category = 'defensive') AS sacks,
               max(espn_num(g.stats->>'tacklesForLoss'))      FILTER (WHERE g.category = 'defensive') AS tfl,
               max(espn_num(g.stats->>'passesDefended'))      FILTER (WHERE g.category = 'defensive') AS pass_def,
               -- ESPN's defensiveTouchdowns already counts interception returns: never add interceptionTouchdowns to it
               max(espn_num(g.stats->>'defensiveTouchdowns')) FILTER (WHERE g.category = 'defensive') AS def_td,
               max(espn_num(g.stats->>'interceptions'))       FILTER (WHERE g.category = 'interceptions') AS def_int,
               max(espn_num(split_part(g.stats->>'fieldGoalsMade/fieldGoalAttempts', '/', 1))) FILTER (WHERE g.category = 'kicking') AS fg_made,
               max(espn_num(split_part(g.stats->>'fieldGoalsMade/fieldGoalAttempts', '/', 2))) FILTER (WHERE g.category = 'kicking') AS fg_att,
               max(espn_num(g.stats->>'totalKickingPoints'))  FILTER (WHERE g.category = 'kicking')   AS kick_pts,
               sum(g.fantasy_points) AS fp
          FROM public.player_game_stats g
          JOIN public.espn_game_events e ON e.league = 'nfl' AND e.event_id = g.event_id
         WHERE g.league = 'nfl' AND e.completed AND NOT g.did_not_play
           AND g.season_type IN (2, 3)
           AND g.team_abbr NOT IN ('AFC', 'NFC')          -- the Pro Bowl is not a game week
           AND e.event_date >= v_from
         GROUP BY 1, 2, 3, 4, 5
      ) x
     ORDER BY x.week_start, x.espn_id, x.starts_at DESC NULLS LAST, x.event_id DESC
  ), nm AS (
    SELECT DISTINCT ON (pi.espn_id) pi.espn_id, pi.display_name, pi.position
      FROM public.player_identities pi
     WHERE pi.collection_id = c_ad AND pi.espn_id IN (SELECT espn_id FROM st)
     ORDER BY pi.espn_id, (pi.player_id IS NOT NULL) DESC, pi.last_season DESC NULLS LAST, pi.id
  ), pe AS MATERIALIZED (
    SELECT DISTINCT st.week_start, st.espn_id, st.starts_at, ed.id
      FROM st
      JOIN public.player_identities pi ON pi.collection_id = c_ad AND pi.espn_id = st.espn_id AND pi.player_id IS NOT NULL
      JOIN public.editions ed ON ed.collection_id = c_ad AND ed.player_id = pi.player_id
  ), flow AS (
    SELECT pe.week_start, pe.espn_id, sum(x.b)::int AS b, sum(x.a)::int AS a
      FROM pe
      CROSS JOIN LATERAL (
        SELECT count(*) FILTER (WHERE s.sold_at <  pe.starts_at) AS b,
               count(*) FILTER (WHERE s.sold_at >= pe.starts_at) AS a
          FROM public.sales s
         WHERE s.edition_id = pe.id
           AND s.collection_id = c_ad
           AND s.sold_at >= pe.starts_at - interval '7 days'
           AND s.sold_at <  pe.starts_at + interval '48 hours'
           AND s.price_usd > 0
           AND NOT EXISTS (SELECT 1 FROM public.buyback_wallets bw
                            WHERE bw.collection_id = s.collection_id AND bw.wallet_address = s.buyer_address)
      ) x
     WHERE pe.starts_at IS NOT NULL
     GROUP BY pe.week_start, pe.espn_id
  ), ins AS (
    INSERT INTO public.allday_nfl_weeks AS t
      (week_start, espn_id, event_id, season, season_type, game_date, kickoff_at, player_name, position, team_abbr, opp_abbr, is_home,
       pass_yds, pass_td, pass_int, rush_yds, rush_td, receptions, rec_yds, rec_td, return_td,
       tackles, sacks, tfl, pass_def, def_int, def_td, fg_made, fg_att, kick_pts, fp_half_ppr,
       sales_before_7d, sales_after_48h, after_complete, computed_at)
    SELECT st.week_start, st.espn_id, st.event_id, st.season, st.season_type, st.event_date, st.starts_at,
           coalesce(nm.display_name, ea.display_name), nm.position, st.team_abbr, st.opp_abbr, st.is_home,
           st.pass_yds, st.pass_td, st.pass_int, st.rush_yds, st.rush_td, st.receptions, st.rec_yds, st.rec_td, st.return_td,
           st.tackles, st.sacks, st.tfl, st.pass_def, st.def_int, st.def_td, st.fg_made, st.fg_att, st.kick_pts, st.fp,
           -- no row in flow = no All Day Moment (or no kickoff time): NULL, never a measured 0
           flow.b, flow.a,
           st.starts_at IS NOT NULL AND now() >= st.starts_at + interval '48 hours',
           v_stamp
      FROM st
      LEFT JOIN nm ON nm.espn_id = st.espn_id
      LEFT JOIN public.espn_athletes ea ON ea.league = 'nfl' AND ea.espn_id = st.espn_id
      LEFT JOIN flow ON flow.week_start = st.week_start AND flow.espn_id = st.espn_id
     WHERE coalesce(nm.display_name, ea.display_name) IS NOT NULL
    ON CONFLICT (week_start, espn_id) DO UPDATE SET
      event_id = EXCLUDED.event_id, season = EXCLUDED.season, season_type = EXCLUDED.season_type, game_date = EXCLUDED.game_date,
      kickoff_at = EXCLUDED.kickoff_at, player_name = EXCLUDED.player_name, position = EXCLUDED.position,
      team_abbr = EXCLUDED.team_abbr, opp_abbr = EXCLUDED.opp_abbr, is_home = EXCLUDED.is_home,
      pass_yds = EXCLUDED.pass_yds, pass_td = EXCLUDED.pass_td, pass_int = EXCLUDED.pass_int,
      rush_yds = EXCLUDED.rush_yds, rush_td = EXCLUDED.rush_td,
      receptions = EXCLUDED.receptions, rec_yds = EXCLUDED.rec_yds, rec_td = EXCLUDED.rec_td, return_td = EXCLUDED.return_td,
      tackles = EXCLUDED.tackles, sacks = EXCLUDED.sacks, tfl = EXCLUDED.tfl, pass_def = EXCLUDED.pass_def,
      def_int = EXCLUDED.def_int, def_td = EXCLUDED.def_td,
      fg_made = EXCLUDED.fg_made, fg_att = EXCLUDED.fg_att, kick_pts = EXCLUDED.kick_pts, fp_half_ppr = EXCLUDED.fp_half_ppr,
      sales_before_7d = EXCLUDED.sales_before_7d, sales_after_48h = EXCLUDED.sales_after_48h,
      after_complete = EXCLUDED.after_complete, computed_at = EXCLUDED.computed_at
    RETURNING week_start
  )
  SELECT count(*), count(DISTINCT week_start) INTO v_written, v_weeks FROM ins;

  -- only games this run covered, only rows it did not write (a player removed from a corrected box score)
  IF v_written > 0 THEN
    DELETE FROM public.allday_nfl_weeks t WHERE t.game_date >= v_from AND t.computed_at < v_stamp;
    GET DIAGNOSTICS v_deleted = ROW_COUNT;
  END IF;
  DELETE FROM public.allday_nfl_weeks t WHERE t.game_date < (now() AT TIME ZONE 'America/New_York')::date - 400;
  GET DIAGNOSTICS v_pruned = ROW_COUNT;

  RETURN jsonb_build_object('ok', v_market > 0, 'market_players', v_market, 'weeks', v_weeks, 'written', v_written,
                            'deleted', v_deleted, 'pruned', v_pruned,
                            'seconds', round(extract(epoch FROM clock_timestamp() - v_t0)::numeric, 1));
END;
$$;
REVOKE EXECUTE ON FUNCTION public.refresh_allday_nfl_weeks(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_allday_nfl_weeks(integer) TO postgres, service_role, cron_heavy;

-- The board's read: a week's lines beside TODAY's market. Facts only — no projection, no FMV, no confidence.
CREATE VIEW public.v_insights_allday_nfl_weeks WITH (security_invoker = on) AS
SELECT w.week_start, w.espn_id, w.season, w.season_type, w.game_date, w.kickoff_at, w.player_name, m.allday_name, w.position,
       w.team_abbr, w.opp_abbr, w.is_home,
       w.pass_yds, w.pass_td, w.pass_int, w.rush_yds, w.rush_td, w.receptions, w.rec_yds, w.rec_td, w.return_td,
       w.tackles, w.sacks, w.tfl, w.pass_def, w.def_int, w.def_td, w.fg_made, w.fg_att, w.kick_pts, w.fp_half_ppr,
       coalesce(w.sacks, 0) + coalesce(w.def_int, 0) + coalesce(w.def_td, 0) AS def_big_plays,
       coalesce(m.editions, 0) AS editions, coalesce(m.listed_editions, 0) AS listed_editions,
       m.floor_ask, m.floor_external_id, m.computed_at AS market_at,
       w.sales_before_7d, w.sales_after_48h, w.after_complete, w.computed_at
  FROM public.allday_nfl_weeks w
  LEFT JOIN public.allday_nfl_player_market m ON m.espn_id = w.espn_id;

CREATE VIEW public.v_insights_allday_nfl_week_dates WITH (security_invoker = on) AS
SELECT w.week_start, max(w.season) AS season, max(w.season_type) AS season_type,
       min(w.game_date) AS first_game, max(w.game_date) AS last_game,
       count(*)::int AS players, count(DISTINCT w.event_id)::int AS games,
       bool_and(w.after_complete) AS after_complete, max(w.computed_at) AS computed_at
  FROM public.allday_nfl_weeks w
 GROUP BY w.week_start;
REVOKE ALL ON public.v_insights_allday_nfl_weeks, public.v_insights_allday_nfl_week_dates FROM anon, authenticated;
GRANT SELECT ON public.v_insights_allday_nfl_weeks, public.v_insights_allday_nfl_week_dates TO service_role;
