-- DB invariant: public.sync_nfl_season_feed — records, seeds and postseason results from ESPN for
-- /insights/allday-playoff-race. Added 2026-12-24.
--
-- Claims:
--   1. A standings answer with all 32 teams is written, with ESPN's own clincher letter; 'e' survives as eliminated.
--   2. An answer with any other number of teams writes NOTHING (a partial table reads as "team missing").
--   3. A failed answer is recorded on its request row, makes the run ok=false, and leaves the last good rows.
--   4. A postseason game has a winner and scores only when it is final; TBD pairings and the Pro Bowl are never stored.
--   5. It asks again only when the last ask for the season is over an hour old.
--
-- The function DDL below is VERBATIM from the committed migration (supabase/migrations/20261225040651_audit_20261224_nfl_season_feed.sql).
-- __tests__/db-invariants-drift-guard.test.ts fails CI on drift.
--
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;
CREATE SCHEMA IF NOT EXISTS net;
CREATE TABLE net._http_response (id bigint, status_code int, content text, error_msg text, timed_out boolean);
CREATE SEQUENCE net.test_seq START 9000;
CREATE FUNCTION net.http_get(url text, timeout_milliseconds int DEFAULT 5000) RETURNS bigint LANGUAGE sql AS $f$ SELECT nextval('net.test_seq') $f$;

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

CREATE FUNCTION pg_temp.standings(p_n int) RETURNS text LANGUAGE sql AS $f$
  SELECT jsonb_build_object('children', jsonb_agg(jsonb_build_object('abbreviation', conf, 'standings', jsonb_build_object('entries', ents))))::text
    FROM (SELECT CASE WHEN i <= 16 THEN 'AFC' ELSE 'NFC' END AS conf,
                 jsonb_agg(jsonb_build_object('team', jsonb_build_object('abbreviation', 'T' || i, 'displayName', 'Team ' || i),
                   'stats', jsonb_build_array(jsonb_build_object('name', 'wins', 'displayValue', '9'), jsonb_build_object('name', 'losses', 'displayValue', '5'),
                     jsonb_build_object('name', 'ties', 'displayValue', '1'), jsonb_build_object('name', 'playoffSeed', 'displayValue', ((i - 1) % 16 + 1)::text),
                     jsonb_build_object('name', 'clincher', 'displayValue', CASE i WHEN 1 THEN 'z' WHEN 16 THEN 'e' END)))) AS ents
            FROM generate_series(1, p_n) i GROUP BY 1) x
$f$;
CREATE FUNCTION pg_temp.game(p_id text, p_type int, p_done boolean, h text, hs text, hw text, a text, as_ text, aw text) RETURNS jsonb LANGUAGE sql AS $f$
  SELECT jsonb_build_object('id', p_id, 'date', '2026-01-10T18:00Z', 'season', jsonb_build_object('type', p_type, 'year', 2025),
    'status', jsonb_build_object('type', jsonb_build_object('completed', p_done)),
    'competitions', jsonb_build_array(jsonb_build_object('competitors', jsonb_build_array(
      jsonb_build_object('homeAway', 'home', 'score', hs, 'winner', hw::boolean, 'team', jsonb_build_object('abbreviation', h)),
      jsonb_build_object('homeAway', 'away', 'score', as_, 'winner', aw::boolean, 'team', jsonb_build_object('abbreviation', a))))))
$f$;

-- 1 + 4. a good standings answer and a postseason slate
INSERT INTO public.nfl_season_feed_requests (request_id, kind, season, round) VALUES (1, 'standings', 2025, NULL), (2, 'postseason', 2025, 1);
INSERT INTO net._http_response VALUES (1, 200, pg_temp.standings(32), NULL, false),
  (2, 200, jsonb_build_object('events', jsonb_build_array(
     pg_temp.game('g1', 3, true,  'NE', '16', 'true',  'LAC', '3', 'false'),
     pg_temp.game('g2', 3, false, 'SEA', '0', NULL,    'SF',  '0', NULL),
     pg_temp.game('g3', 3, false, 'TBD', '0', NULL,    'DEN', '0', NULL),
     pg_temp.game('g4', 3, true,  'NFC', '76', 'true', 'AFC', '63', 'false'),
     pg_temp.game('g5', 2, true,  'KC', '20', 'true',  'LV',  '10', 'false'))::jsonb)::text, NULL, false);
SELECT _assert_eq((public.sync_nfl_season_feed()->>'ok'), 'true', 'two good answers: ok');
SELECT _assert_eq((SELECT count(*)::text FROM public.nfl_team_standings WHERE season = 2025), '32', 'all 32 teams written');
SELECT _assert_eq((SELECT string_agg(team_abbr || ':' || clincher, ',' ORDER BY team_abbr) FROM public.nfl_team_standings WHERE clincher IS NOT NULL), 'T1:z,T16:e', 'the clincher letter is kept, and no letter stays NULL');
SELECT _assert_eq((SELECT string_agg(event_id, ',' ORDER BY event_id) FROM public.nfl_postseason_games), 'g1,g2', 'no TBD pairing, no Pro Bowl, no regular-season game');
SELECT _assert_eq((SELECT winner_abbr || home_score || '-' || away_score FROM public.nfl_postseason_games WHERE event_id = 'g1'), 'NE16-3', 'a final has its winner and scores');
SELECT _assert((SELECT winner_abbr IS NULL AND home_score IS NULL FROM public.nfl_postseason_games WHERE event_id = 'g2'), 'an unplayed game has no winner and no 0-0 score');

-- 2 + 3. a partial table and a failed answer
UPDATE public.nfl_team_standings SET wins = 7;
INSERT INTO public.nfl_season_feed_requests (request_id, kind, season, round) VALUES (3, 'standings', 2025, NULL), (4, 'postseason', 2025, 2);
INSERT INTO net._http_response VALUES (3, 200, pg_temp.standings(31), NULL, false), (4, 500, 'oops', NULL, false);
SELECT _assert_eq((SELECT (r->>'ok') || ':' || (r->>'errors') FROM (SELECT public.sync_nfl_season_feed() AS r) x), 'false:2', 'both bad answers fail the run');
SELECT _assert_eq((SELECT min(wins)::text || max(wins)::text FROM public.nfl_team_standings), '77', 'a 31-team answer overwrote nothing');
SELECT _assert_eq((SELECT count(*)::text FROM public.nfl_season_feed_requests WHERE request_id IN (3, 4) AND outcome->>'ok' = 'false'), '2', 'each failure is recorded on its request');

-- 5. asking: a history ask is always sent; the season's own ask never twice in an hour
DELETE FROM public.nfl_season_feed_requests;
SELECT _assert((public.sync_nfl_season_feed(ARRAY[2022, 2023])->>'asked')::int >= 8, 'the history ask is sent');
SELECT _assert_eq((SELECT string_agg(season || '/' || round, ',' ORDER BY season, round) FROM public.nfl_season_feed_requests WHERE season IN (2022, 2023)), '2022/1,2022/2,2022/3,2022/4,2023/1,2023/2,2023/3,2023/4', 'four rounds for each history season');
SELECT _assert_eq((public.sync_nfl_season_feed()->>'asked'), '0', 'a second run inside the hour asks for nothing');

SELECT '✓ sync_nfl_season_feed: all assertions passed' AS result;
ROLLBACK;
