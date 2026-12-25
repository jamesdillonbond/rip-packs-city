-- 2026-12-24 (NFL All Day, Trevor "Keep going", 5:54 PM PT): who is still in the NFL playoff race, and who won each round.
-- RPC had box scores from Oct 1 but no records, seeds or postseason results, so no page could say which teams are alive.
-- Facts only, from ESPN's public standings and scoreboard: the same host and pg_net pattern as the espn-game-logs lane.
-- One function: read the answers that came back, then ask again when the last ask is over an hour old. A bad answer raises
-- inside its own block, is recorded on the request row, and leaves the last good rows in place.
-- anon-exec: revoked (sync_nfl_season_feed) — SECDEF writer; postgres / service_role / cron_heavy only.
-- (Applied as CREATE FUNCTION; the file says CREATE OR REPLACE so the drift guard can read the body.)
-- Revert: SELECT cron.unschedule('rpc-nfl-season-feed'); DROP FUNCTION public.sync_nfl_season_feed(integer[]);
--         DROP TABLE public.nfl_season_feed_requests, public.nfl_postseason_games, public.nfl_team_standings;

CREATE TABLE public.nfl_team_standings (
  season      integer     NOT NULL,
  team_abbr   text        NOT NULL,              -- ESPN's code (WSH, not WAS)
  team_name   text        NOT NULL,
  conference  text        NOT NULL CHECK (conference IN ('AFC', 'NFC')),
  wins        integer     NOT NULL,
  losses      integer     NOT NULL,
  ties        integer     NOT NULL DEFAULT 0,
  seed        integer,                           -- place in the conference; 1-7 make the playoffs
  clincher    text,                              -- ESPN: 'e' = eliminated; any other letter = a playoff place is clinched
  read_at     timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (season, team_abbr)
);
CREATE TABLE public.nfl_postseason_games (
  event_id    text        PRIMARY KEY,
  season      integer     NOT NULL,
  round       smallint    NOT NULL CHECK (round BETWEEN 1 AND 4),  -- 1 Wild Card, 2 Divisional, 3 Conference Championship, 4 Super Bowl
  starts_at   timestamptz,
  home_abbr   text        NOT NULL,
  away_abbr   text        NOT NULL,
  home_score  integer,
  away_score  integer,
  winner_abbr text,                              -- NULL until the game is final
  completed   boolean     NOT NULL DEFAULT false,
  read_at     timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX nfl_postseason_games_season_idx ON public.nfl_postseason_games (season, round);
CREATE TABLE public.nfl_season_feed_requests (
  request_id    bigint      PRIMARY KEY,
  kind          text        NOT NULL CHECK (kind IN ('standings', 'postseason')),
  season        integer     NOT NULL,
  round         smallint,
  dispatched_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  drained_at    timestamptz,
  outcome       jsonb
);
CREATE INDEX nfl_season_feed_requests_pending_idx ON public.nfl_season_feed_requests (dispatched_at) WHERE drained_at IS NULL;

ALTER TABLE public.nfl_team_standings       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.nfl_postseason_games     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.nfl_season_feed_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.nfl_team_standings, public.nfl_postseason_games, public.nfl_season_feed_requests FROM anon, authenticated;
GRANT ALL ON public.nfl_team_standings, public.nfl_postseason_games, public.nfl_season_feed_requests TO service_role;

-- p_history: seasons whose postseason to ask for now, beside the normal work (a one-time backfill; NULL on the schedule).
CREATE OR REPLACE FUNCTION public.sync_nfl_season_feed(p_history integer[] DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  c_base   constant text := 'https://site.api.espn.com/apis/';
  v_pt     date := (now() AT TIME ZONE 'America/Los_Angeles')::date;
  -- the season is named by the year it kicks off: Feb 2027 is still the 2026 season
  v_season int := extract(year FROM (v_pt - interval '7 months'))::int;
  v_month  int := extract(month FROM v_pt)::int;
  q        record;
  v_body   jsonb;
  v_n      int;
  v_read   int := 0; v_written int := 0; v_errs int := 0; v_asked int := 0;
  v_error  text;
  v_yr     int; v_rd int;
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtext('sync_nfl_season_feed')::bigint) THEN
    RETURN jsonb_build_object('ok', true, 'skipped', 'concurrent', 'read', 0, 'written', 0);
  END IF;

  FOR q IN
    SELECT a.request_id, a.kind, a.season, a.round, r.status_code, r.content, r.error_msg, r.timed_out
      FROM public.nfl_season_feed_requests a
      LEFT JOIN net._http_response r ON r.id = a.request_id
     WHERE a.drained_at IS NULL
       AND (r.id IS NOT NULL OR a.dispatched_at < now() - interval '10 minutes')
     ORDER BY a.dispatched_at, a.request_id
     LIMIT 60
  LOOP
    v_read := v_read + 1;
    BEGIN
      IF q.status_code IS DISTINCT FROM 200 OR coalesce(q.timed_out, false) THEN
        RAISE EXCEPTION 'espn % % %: % %', q.kind, q.season, coalesce(q.round::text, '-'),
          coalesce(q.status_code::text, 'no-response'), left(coalesce(q.error_msg, ''), 120);
      END IF;
      v_body := q.content::jsonb;

      IF q.kind = 'standings' THEN
        WITH e AS (
          SELECT c->>'abbreviation' AS conf, x->'team' AS team,
                 (SELECT jsonb_object_agg(s->>'name', coalesce(s->>'displayValue', s->>'value'))
                    FROM jsonb_array_elements(x->'stats') s) AS st
            FROM jsonb_array_elements(v_body->'children') c, jsonb_array_elements(c->'standings'->'entries') x
        ), up AS (
          INSERT INTO public.nfl_team_standings AS t
            (season, team_abbr, team_name, conference, wins, losses, ties, seed, clincher, read_at)
          SELECT q.season, e.team->>'abbreviation', e.team->>'displayName', e.conf,
                 (e.st->>'wins')::int, (e.st->>'losses')::int, coalesce((e.st->>'ties')::int, 0),
                 (e.st->>'playoffSeed')::int, nullif(btrim(e.st->>'clincher'), ''), clock_timestamp()
            FROM e
          ON CONFLICT (season, team_abbr) DO UPDATE SET
            team_name = EXCLUDED.team_name, conference = EXCLUDED.conference, wins = EXCLUDED.wins, losses = EXCLUDED.losses,
            ties = EXCLUDED.ties, seed = EXCLUDED.seed, clincher = EXCLUDED.clincher, read_at = EXCLUDED.read_at
          RETURNING 1
        )
        SELECT count(*) INTO v_n FROM up;
        -- a partial table would show a team as missing from the league: all 32 or none
        IF v_n <> 32 THEN RAISE EXCEPTION 'espn standings % carried % teams, not 32', q.season, v_n; END IF;

      ELSE
        IF jsonb_typeof(v_body->'events') IS DISTINCT FROM 'array' THEN
          RAISE EXCEPTION 'espn scoreboard % round % without events[]', q.season, q.round;
        END IF;
        WITH g AS (
          SELECT ev->>'id' AS id, (ev->>'date')::timestamptz AS starts_at,
                 coalesce((ev->'status'->'type'->>'completed')::boolean, false) AS done,
                 (SELECT c FROM jsonb_array_elements(ev->'competitions'->0->'competitors') c WHERE c->>'homeAway' = 'home') AS h,
                 (SELECT c FROM jsonb_array_elements(ev->'competitions'->0->'competitors') c WHERE c->>'homeAway' = 'away') AS a
            FROM jsonb_array_elements(v_body->'events') ev
           WHERE (ev->'season'->>'type')::int = 3 AND (ev->'season'->>'year')::int = q.season
        ), up AS (
          INSERT INTO public.nfl_postseason_games AS t
            (event_id, season, round, starts_at, home_abbr, away_abbr, home_score, away_score, winner_abbr, completed, read_at)
          SELECT g.id, q.season, q.round, g.starts_at, g.h->'team'->>'abbreviation', g.a->'team'->>'abbreviation',
                 CASE WHEN g.done THEN (g.h->>'score')::int END, CASE WHEN g.done THEN (g.a->>'score')::int END,
                 CASE WHEN g.done AND (g.h->>'winner')::boolean THEN g.h->'team'->>'abbreviation'
                      WHEN g.done AND (g.a->>'winner')::boolean THEN g.a->'team'->>'abbreviation' END,
                 g.done, clock_timestamp()
            FROM g
           -- a later round lists "TBD" until the round before it ends; the Pro Bowl is AFC against NFC
           WHERE coalesce(g.h->'team'->>'abbreviation', 'TBD') NOT IN ('TBD', 'AFC', 'NFC')
             AND coalesce(g.a->'team'->>'abbreviation', 'TBD') NOT IN ('TBD', 'AFC', 'NFC')
          ON CONFLICT (event_id) DO UPDATE SET
            starts_at = EXCLUDED.starts_at, home_abbr = EXCLUDED.home_abbr, away_abbr = EXCLUDED.away_abbr,
            home_score = EXCLUDED.home_score, away_score = EXCLUDED.away_score, winner_abbr = EXCLUDED.winner_abbr,
            completed = EXCLUDED.completed, read_at = EXCLUDED.read_at
          RETURNING 1
        )
        SELECT count(*) INTO v_n FROM up;
      END IF;

      v_written := v_written + v_n;
      UPDATE public.nfl_season_feed_requests SET drained_at = clock_timestamp(), outcome = jsonb_build_object('ok', true, 'rows', v_n)
       WHERE request_id = q.request_id;
    EXCEPTION WHEN OTHERS THEN
      v_errs := v_errs + 1; v_error := left(SQLERRM, 300);
      UPDATE public.nfl_season_feed_requests SET drained_at = clock_timestamp(), outcome = jsonb_build_object('ok', false, 'error', v_error)
       WHERE request_id = q.request_id;
    END;
  END LOOP;

  -- Ask again: September to mid-February only, and never while the last ask is under an hour old.
  IF (v_month >= 9 OR v_month = 1 OR (v_month = 2 AND v_pt <= make_date(extract(year FROM v_pt)::int, 2, 20)))
     AND NOT EXISTS (SELECT 1 FROM public.nfl_season_feed_requests r WHERE r.season = v_season AND r.dispatched_at > now() - interval '60 minutes') THEN
    INSERT INTO public.nfl_season_feed_requests (request_id, kind, season)
    VALUES (net.http_get(url := c_base || 'v2/sports/football/nfl/standings?season=' || v_season || '&seasontype=2&level=2',
                         timeout_milliseconds := 20000), 'standings', v_season);
    v_asked := v_asked + 1;
    IF v_month IN (1, 2) THEN
      FOREACH v_rd IN ARRAY ARRAY[1, 2, 3, 4] LOOP
        INSERT INTO public.nfl_season_feed_requests (request_id, kind, season, round)
        -- ESPN's postseason week 4 is the Pro Bowl; the Super Bowl is week 5
        VALUES (net.http_get(url := c_base || 'site/v2/sports/football/nfl/scoreboard?dates=' || v_season || '&seasontype=3&week='
                                    || CASE v_rd WHEN 4 THEN 5 ELSE v_rd END, timeout_milliseconds := 20000), 'postseason', v_season, v_rd);
        v_asked := v_asked + 1;
      END LOOP;
    END IF;
  END IF;

  FOREACH v_yr IN ARRAY coalesce(p_history, ARRAY[]::integer[]) LOOP
    FOREACH v_rd IN ARRAY ARRAY[1, 2, 3, 4] LOOP
      INSERT INTO public.nfl_season_feed_requests (request_id, kind, season, round)
      VALUES (net.http_get(url := c_base || 'site/v2/sports/football/nfl/scoreboard?dates=' || v_yr || '&seasontype=3&week='
                                  || CASE v_rd WHEN 4 THEN 5 ELSE v_rd END, timeout_milliseconds := 20000), 'postseason', v_yr, v_rd);
      v_asked := v_asked + 1;
    END LOOP;
  END LOOP;

  DELETE FROM public.nfl_season_feed_requests WHERE dispatched_at < now() - interval '30 days';
  RETURN jsonb_build_object('ok', v_errs = 0, 'read', v_read, 'written', v_written, 'errors', v_errs, 'error', v_error, 'asked', v_asked, 'season', v_season);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.sync_nfl_season_feed(integer[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_nfl_season_feed(integer[]) TO postgres, service_role, cron_heavy;
