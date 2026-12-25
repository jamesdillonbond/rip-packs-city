-- DB invariants: public.record_allday_playoff_run, public.refresh_allday_playoff_race and
-- public.v_insights_allday_playoff_race — the "Road to the Super Bowl" board (/insights/allday-playoff-race). Added 2026-12-24.
--
-- Claims:
--   1. A finished season is measured only over editions that sold in the 14 days BEFORE the Wild Card round: an edition first
--      sold afterwards is in no count (counting it made every champion look like a sales winner).
--   2. The price ratio needs 2+ sales on each side; buy-backs are never sales; a franchise's old name is that franchise.
--   3. A season that is not complete, or whose 14 days after are not over, records nothing.
--   4. The refresh writes one row for each of the 32 franchises, WSH under ESPN's code, and records a finished season once.
--   5. Status: eliminated or beaten = out; a clinched place or a postseason game = in; undecided = hunt until all six Wild
--      Card pairings are known, then out; the Super Bowl winner = champion.
--
-- The DDL below is VERBATIM from the committed migration (supabase/migrations/20261225040954_audit_20261224_allday_playoff_race.sql).
-- __tests__/db-invariants-drift-guard.test.ts fails CI on drift.
--
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;
CREATE TABLE public.editions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), collection_id uuid, external_id text, team_name text);
CREATE TABLE public.sales (edition_id uuid, collection_id uuid, price_usd numeric, buyer_address text, sold_at timestamptz);
CREATE TABLE public.buyback_wallets (collection_id uuid, wallet_address text);
CREATE TABLE public.allday_edition_floor_ask (edition_id uuid, floor_ask numeric);
CREATE FUNCTION public.league_team_abbr(p_league text) RETURNS TABLE(team_name text, abbr text) LANGUAGE sql STABLE AS $f$
  SELECT CASE i WHEN 1 THEN 'Los Angeles Rams' WHEN 2 THEN 'Washington Commanders' ELSE 'Team ' || i END,
         CASE i WHEN 1 THEN 'LAR' WHEN 2 THEN 'WAS' ELSE 'T' || i END FROM generate_series(1, 32) i
  UNION ALL SELECT 'St. Louis Rams', 'LAR'
$f$;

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

CREATE TABLE public.allday_team_market (
  team_abbr         text        PRIMARY KEY,     -- ESPN's code (WSH), so it joins nfl_team_standings
  editions          integer     NOT NULL,
  listed_editions   integer     NOT NULL,
  floor_ask         numeric,                     -- NULL = nothing listed
  floor_external_id text,
  sales_14d         integer     NOT NULL,
  sales_prev_14d    integer     NOT NULL,
  volume_14d        numeric     NOT NULL,
  computed_at       timestamptz NOT NULL
);
CREATE TABLE public.allday_playoff_runs (
  season          integer     NOT NULL,
  grp             text        NOT NULL CHECK (grp IN ('champion', 'runner_up', 'playoff', 'missed')),
  teams           text[]      NOT NULL,
  super_bowl      date        NOT NULL,
  editions        integer     NOT NULL,          -- sold at least once in the 14 days before the Wild Card round
  sales_before    integer     NOT NULL,
  sales_after     integer     NOT NULL,
  priced_editions integer     NOT NULL,          -- 2+ sales on each side
  price_ratio     numeric,                       -- median over priced editions of (median sale after / median sale before)
  computed_at     timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (season, grp)
);

CREATE OR REPLACE FUNCTION public.record_allday_playoff_run(p_season integer)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  c_ad  constant uuid := 'dee28451-5d62-409e-a1ad-a83f763ac070';
  c_tz  constant text := 'America/Los_Angeles';
  v_wc  date; v_sb date; v_champ text; v_runner text; v_teams text[]; v_games int; v_n int;
BEGIN
  SELECT count(*) FILTER (WHERE completed), min((starts_at AT TIME ZONE c_tz)::date),
         max((starts_at AT TIME ZONE c_tz)::date) FILTER (WHERE round = 4),
         max(winner_abbr) FILTER (WHERE round = 4),
         max(CASE WHEN winner_abbr = home_abbr THEN away_abbr ELSE home_abbr END) FILTER (WHERE round = 4)
    INTO v_games, v_wc, v_sb, v_champ, v_runner
    FROM public.nfl_postseason_games WHERE season = p_season;
  SELECT array_agg(DISTINCT t ORDER BY t) INTO v_teams
    FROM public.nfl_postseason_games g, unnest(ARRAY[g.home_abbr, g.away_abbr]) t WHERE g.season = p_season;
  IF v_games IS DISTINCT FROM 13 OR cardinality(v_teams) IS DISTINCT FROM 14 OR v_champ IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'season', p_season, 'error', 'postseason incomplete', 'games', v_games);
  END IF;
  IF now() < ((v_sb + 15)::timestamp AT TIME ZONE c_tz) THEN
    RETURN jsonb_build_object('ok', false, 'season', p_season, 'error', 'the 14 days after are not over');
  END IF;

  WITH ab AS MATERIALIZED (
    SELECT l.team_name, CASE l.abbr WHEN 'WAS' THEN 'WSH' ELSE l.abbr END AS abbr FROM public.league_team_abbr('nfl') l
  ), ed AS MATERIALIZED (
    SELECT e.id, ab.abbr,
           CASE WHEN ab.abbr = v_champ THEN 'champion' WHEN ab.abbr = v_runner THEN 'runner_up'
                WHEN ab.abbr = ANY (v_teams) THEN 'playoff' ELSE 'missed' END AS grp
      FROM public.editions e JOIN ab ON ab.team_name = e.team_name
     WHERE e.collection_id = c_ad
  ), s AS MATERIALIZED (
    SELECT x.edition_id, x.price_usd, x.sold_at < (v_wc::timestamp AT TIME ZONE c_tz) AS before
      FROM public.sales x
     WHERE x.collection_id = c_ad AND x.price_usd > 0
       AND ((x.sold_at >= ((v_wc - 14)::timestamp AT TIME ZONE c_tz) AND x.sold_at < (v_wc::timestamp AT TIME ZONE c_tz))
         OR (x.sold_at >= ((v_sb + 1)::timestamp AT TIME ZONE c_tz) AND x.sold_at < ((v_sb + 15)::timestamp AT TIME ZONE c_tz)))
       AND NOT EXISTS (SELECT 1 FROM public.buyback_wallets bw
                        WHERE bw.collection_id = x.collection_id AND bw.wallet_address = x.buyer_address)
  ), p AS (
    SELECT ed.grp, ed.id,
           count(*) FILTER (WHERE s.before) AS nb, count(*) FILTER (WHERE NOT s.before) AS na,
           percentile_cont(0.5) WITHIN GROUP (ORDER BY s.price_usd) FILTER (WHERE s.before)     AS pb,
           percentile_cont(0.5) WITHIN GROUP (ORDER BY s.price_usd) FILTER (WHERE NOT s.before) AS pa
      FROM s JOIN ed ON ed.id = s.edition_id
     GROUP BY 1, 2
    HAVING count(*) FILTER (WHERE s.before) > 0
  )
  INSERT INTO public.allday_playoff_runs AS t
    (season, grp, teams, super_bowl, editions, sales_before, sales_after, priced_editions, price_ratio)
  SELECT p_season, p.grp,
         CASE p.grp WHEN 'champion' THEN ARRAY[v_champ] WHEN 'runner_up' THEN ARRAY[v_runner]
                    WHEN 'playoff' THEN array_remove(array_remove(v_teams, v_champ), v_runner)
                    ELSE (SELECT array_agg(DISTINCT ed.abbr ORDER BY ed.abbr) FROM ed WHERE ed.grp = 'missed') END,
         v_sb, count(*)::int, sum(p.nb)::int, sum(p.na)::int,
         count(*) FILTER (WHERE p.nb >= 2 AND p.na >= 2)::int,
         round((percentile_cont(0.5) WITHIN GROUP (ORDER BY p.pa / p.pb) FILTER (WHERE p.nb >= 2 AND p.na >= 2))::numeric, 3)
    FROM p GROUP BY p.grp
  ON CONFLICT (season, grp) DO UPDATE SET
    teams = EXCLUDED.teams, super_bowl = EXCLUDED.super_bowl, editions = EXCLUDED.editions, sales_before = EXCLUDED.sales_before,
    sales_after = EXCLUDED.sales_after, priced_editions = EXCLUDED.priced_editions, price_ratio = EXCLUDED.price_ratio,
    computed_at = clock_timestamp();
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN jsonb_build_object('ok', v_n = 4, 'season', p_season, 'groups', v_n, 'champion', v_champ);
END;
$$;

CREATE OR REPLACE FUNCTION public.refresh_allday_playoff_race()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  c_ad     constant uuid := 'dee28451-5d62-409e-a1ad-a83f763ac070';
  v_t0     timestamptz := clock_timestamp();
  v_n      int;
  v_season int;
  v_run    jsonb;
BEGIN
  WITH ab AS MATERIALIZED (
    SELECT l.team_name, CASE l.abbr WHEN 'WAS' THEN 'WSH' ELSE l.abbr END AS abbr FROM public.league_team_abbr('nfl') l
  ), ed AS MATERIALIZED (
    SELECT e.id, e.external_id::text AS ext, ab.abbr
      FROM public.editions e JOIN ab ON ab.team_name = e.team_name WHERE e.collection_id = c_ad
  ), fa AS MATERIALIZED (
    -- MATERIALIZED: as a join partner the view re-sorts the whole book once per edition
    SELECT f.edition_id, f.floor_ask FROM public.allday_edition_floor_ask f WHERE f.floor_ask > 0
  ), book AS (
    SELECT ed.abbr, count(*)::int AS editions, count(fa.floor_ask)::int AS listed, min(fa.floor_ask) AS floor_ask,
           (array_agg(ed.ext ORDER BY fa.floor_ask, ed.ext) FILTER (WHERE fa.floor_ask > 0))[1] AS floor_ext
      FROM ed LEFT JOIN fa ON fa.edition_id = ed.id GROUP BY ed.abbr
  ), s AS MATERIALIZED (
    SELECT x.edition_id, x.price_usd, x.sold_at >= v_t0 - interval '14 days' AS recent
      FROM public.sales x
     WHERE x.collection_id = c_ad AND x.price_usd > 0
       AND x.sold_at >= v_t0 - interval '28 days' AND x.sold_at < v_t0
       AND NOT EXISTS (SELECT 1 FROM public.buyback_wallets bw
                        WHERE bw.collection_id = x.collection_id AND bw.wallet_address = x.buyer_address)
  ), sold AS (
    SELECT ed.abbr, count(*) FILTER (WHERE s.recent)::int AS n, count(*) FILTER (WHERE NOT s.recent)::int AS prev,
           coalesce(sum(s.price_usd) FILTER (WHERE s.recent), 0) AS vol
      FROM s JOIN ed ON ed.id = s.edition_id GROUP BY ed.abbr
  )
  INSERT INTO public.allday_team_market AS t
    (team_abbr, editions, listed_editions, floor_ask, floor_external_id, sales_14d, sales_prev_14d, volume_14d, computed_at)
  SELECT b.abbr, b.editions, b.listed, b.floor_ask, b.floor_ext, coalesce(sold.n, 0), coalesce(sold.prev, 0), round(coalesce(sold.vol, 0), 2), v_t0
    FROM book b LEFT JOIN sold ON sold.abbr = b.abbr
  ON CONFLICT (team_abbr) DO UPDATE SET
    editions = EXCLUDED.editions, listed_editions = EXCLUDED.listed_editions, floor_ask = EXCLUDED.floor_ask,
    floor_external_id = EXCLUDED.floor_external_id, sales_14d = EXCLUDED.sales_14d, sales_prev_14d = EXCLUDED.sales_prev_14d,
    volume_14d = EXCLUDED.volume_14d, computed_at = EXCLUDED.computed_at;
  GET DIAGNOSTICS v_n = ROW_COUNT;

  SELECT g.season INTO v_season FROM public.nfl_postseason_games g
   WHERE g.round = 4 AND g.completed AND g.starts_at < v_t0 - interval '16 days'
     AND NOT EXISTS (SELECT 1 FROM public.allday_playoff_runs r WHERE r.season = g.season)
   ORDER BY g.season DESC LIMIT 1;
  IF v_season IS NOT NULL THEN v_run := public.record_allday_playoff_run(v_season); END IF;

  RETURN jsonb_build_object('ok', v_n = 32 AND coalesce((v_run->>'ok')::boolean, true), 'written', v_n, 'run', v_run,
                            'seconds', round(extract(epoch FROM clock_timestamp() - v_t0)::numeric, 1));
END;
$$;

CREATE VIEW public.v_insights_allday_playoff_race WITH (security_invoker = on) AS
WITH cur AS (
  SELECT max(season) AS season FROM public.nfl_team_standings
), g AS (
  SELECT x.*, t.abbr, CASE WHEN t.abbr = x.home_abbr THEN x.away_abbr ELSE x.home_abbr END AS opp
    FROM public.nfl_postseason_games x JOIN cur ON cur.season = x.season
   CROSS JOIN LATERAL unnest(ARRAY[x.home_abbr, x.away_abbr]) AS t(abbr)
), po AS (
  SELECT g.abbr, max(g.round) FILTER (WHERE g.completed AND g.winner_abbr <> g.abbr) AS lost_round,
         max(g.round) FILTER (WHERE g.winner_abbr = g.abbr) AS won_round,
         min(g.starts_at) FILTER (WHERE NOT g.completed) AS next_at,
         (array_agg(g.opp ORDER BY g.starts_at) FILTER (WHERE NOT g.completed))[1] AS next_opp,
         (array_agg(g.round ORDER BY g.starts_at) FILTER (WHERE NOT g.completed))[1] AS next_round
    FROM g GROUP BY g.abbr
), field AS (
  -- all six Wild Card pairings known = the field is set, so a team without a clinched place is out
  SELECT count(*) = 6 AS is_set FROM public.nfl_postseason_games x JOIN cur ON cur.season = x.season WHERE x.round = 1
)
SELECT s.season, s.team_abbr, s.team_name,
       trim(both '-' from regexp_replace(lower(s.team_name), '[^a-z0-9]+', '-', 'g')) AS team_slug,
       s.conference, s.wins, s.losses, s.ties, s.seed,
       CASE WHEN po.won_round = 4 THEN 'champion'
            WHEN po.lost_round IS NOT NULL OR s.clincher = 'e' THEN 'out'
            WHEN s.clincher IS NOT NULL OR po.abbr IS NOT NULL THEN 'in'
            WHEN field.is_set THEN 'out'
            ELSE 'hunt' END AS status,
       po.lost_round, po.won_round, po.next_at, po.next_opp, po.next_round,
       m.editions, m.listed_editions, m.floor_ask, m.floor_external_id, m.sales_14d, m.sales_prev_14d, m.volume_14d,
       s.read_at AS standings_at, m.computed_at AS market_at
  FROM public.nfl_team_standings s
  JOIN cur ON cur.season = s.season
  CROSS JOIN field
  LEFT JOIN po ON po.abbr = s.team_abbr
  LEFT JOIN public.allday_team_market m ON m.team_abbr = s.team_abbr;

-- One edition a team, plus the Rams' St. Louis years.
INSERT INTO public.editions (collection_id, external_id, team_name)
SELECT 'dee28451-5d62-409e-a1ad-a83f763ac070', 'e' || row_number() OVER (), team_name FROM public.league_team_abbr('nfl');
-- 2025: LAR beat T3 in the Super Bowl on Feb 8, 2026; Wild Card from Jan 10. 14 teams: LAR, WSH, T3..T14.
INSERT INTO public.nfl_postseason_games (event_id, season, round, starts_at, home_abbr, away_abbr, winner_abbr, completed)
SELECT 'a' || i, 2025, CASE WHEN i <= 6 THEN 1 WHEN i <= 10 THEN 2 WHEN i <= 12 THEN 3 ELSE 4 END,
       CASE WHEN i <= 6 THEN timestamptz '2026-01-10 21:30+00' WHEN i <= 10 THEN timestamptz '2026-01-17 21:30+00'
            WHEN i <= 12 THEN timestamptz '2026-01-25 20:00+00' ELSE timestamptz '2026-02-08 23:30+00' END,
       h, a, h, true
  FROM (VALUES (1,'LAR','T4'),(2,'WSH','T5'),(3,'T3','T6'),(4,'T7','T8'),(5,'T9','T10'),(6,'T11','T12'),
               (7,'LAR','WSH'),(8,'T3','T7'),(9,'T13','T9'),(10,'T14','T11'),(11,'LAR','T13'),(12,'T3','T14'),(13,'LAR','T3')) v(i,h,a);

CREATE FUNCTION pg_temp.sell(p_team text, p_price numeric, p_at timestamptz, p_n int, p_buyer text DEFAULT 'b') RETURNS void LANGUAGE sql AS $f$
  INSERT INTO public.sales SELECT e.id, e.collection_id, p_price, p_buyer, p_at FROM public.editions e, generate_series(1, p_n) WHERE e.team_name = p_team
$f$;
INSERT INTO public.buyback_wallets VALUES ('dee28451-5d62-409e-a1ad-a83f763ac070', 'dapper');
SELECT pg_temp.sell('Los Angeles Rams', 10, '2026-01-05', 2), pg_temp.sell('Los Angeles Rams', 12, '2026-02-12', 3),
       pg_temp.sell('Los Angeles Rams', 99, '2026-02-12', 5, 'dapper'),
       pg_temp.sell('St. Louis Rams', 5, '2026-02-12', 40),                                   -- first sold AFTER: in no count
       pg_temp.sell('Los Angeles Rams', 50, '2026-01-20', 9),                                 -- during the run: neither side
       pg_temp.sell('Team 3', 10, '2026-01-05', 2), pg_temp.sell('Team 3', 8, '2026-02-12', 1),
       pg_temp.sell('Washington Commanders', 10, '2026-01-05', 1), pg_temp.sell('Team 4', 10, '2026-01-05', 2), pg_temp.sell('Team 4', 9, '2026-02-12', 2),
       pg_temp.sell('Team 20', 10, '2026-01-05', 4), pg_temp.sell('Team 20', 10, '2026-02-12', 2);

-- 3. an unfinished season
SELECT _assert_eq((public.record_allday_playoff_run(2026)->>'ok'), 'false', 'a season with no games records nothing');
UPDATE public.nfl_postseason_games SET completed = false WHERE event_id = 'a13';
SELECT _assert_eq((public.record_allday_playoff_run(2025)->>'error'), 'postseason incomplete', 'the Super Bowl is not final: nothing recorded');
UPDATE public.nfl_postseason_games SET completed = true WHERE event_id = 'a13';
SELECT _assert_eq((SELECT count(*)::text FROM public.allday_playoff_runs), '0', 'and no row was left behind');

-- 1 + 2 + 4. the refresh writes 32 franchises and records the finished season once
INSERT INTO public.allday_edition_floor_ask SELECT id, 3 FROM public.editions WHERE team_name = 'Los Angeles Rams';
INSERT INTO public.allday_edition_floor_ask SELECT id, 1 FROM public.editions WHERE team_name = 'St. Louis Rams';
SELECT pg_temp.sell('Washington Commanders', 4, now() - interval '2 days', 3), pg_temp.sell('Washington Commanders', 4, now() - interval '20 days', 1),
       pg_temp.sell('Washington Commanders', 4, now() - interval '2 days', 7, 'dapper');
SELECT _assert_eq((SELECT (r->>'ok') || ':' || (r->>'written') || ':' || (r->'run'->>'season') FROM (SELECT public.refresh_allday_playoff_race() AS r) x), 'true:32:2025', '32 franchises, and 2025 recorded');
SELECT _assert_eq((SELECT editions || ':' || listed_editions || ':' || floor_ask FROM public.allday_team_market WHERE team_abbr = 'LAR'), '2:2:1', 'St. Louis counts for the Rams');
SELECT _assert_eq((SELECT sales_14d || ':' || sales_prev_14d || ':' || volume_14d FROM public.allday_team_market WHERE team_abbr = 'WSH'), '3:1:12.00', 'Washington under ESPN''s code; buy-backs are not sales');
SELECT _assert_eq((SELECT sales_14d::text || coalesce(floor_ask::text, ' none') FROM public.allday_team_market WHERE team_abbr = 'T30'), '0 none', 'no sale is 0, no ask is NULL');
SELECT _assert_eq((SELECT editions || ':' || sales_before || ':' || sales_after || ':' || priced_editions || ':' || price_ratio FROM public.allday_playoff_runs WHERE grp = 'champion'), '1:2:3:1:1.200',
  'the champion: only the edition that already traded, no buy-back, none of the sales during the run');
SELECT _assert((SELECT priced_editions = 0 AND price_ratio IS NULL AND sales_after = 1 FROM public.allday_playoff_runs WHERE grp = 'runner_up'), 'one sale after is not a price');
SELECT _assert_eq((SELECT cardinality(teams) || ':' || editions || ':' || price_ratio FROM public.allday_playoff_runs WHERE grp = 'playoff'), '12:2:0.900', 'the other twelve');
SELECT _assert_eq((SELECT cardinality(teams) || ':' || sales_before || ':' || sales_after FROM public.allday_playoff_runs WHERE grp = 'missed'), '18:4:2', 'the eighteen that missed');
SELECT _assert((public.refresh_allday_playoff_race()->'run') = 'null'::jsonb, 'a recorded season is not recorded again');

-- 5. status
INSERT INTO public.nfl_team_standings (season, team_abbr, team_name, conference, wins, losses, seed, clincher)
VALUES (2026, 'LAR', 'Los Angeles Rams', 'NFC', 12, 4, 1, 'z'), (2026, 'WSH', 'Washington Commanders', 'NFC', 8, 8, 8, NULL), (2026, 'T3', 'Team 3', 'AFC', 3, 13, 16, 'e');
SELECT _assert_eq((SELECT string_agg(team_abbr || '=' || status, ',' ORDER BY team_abbr) FROM public.v_insights_allday_playoff_race), 'LAR=in,T3=out,WSH=hunt', 'the season''s last weeks; last season''s games do not count');
SELECT _assert_eq((SELECT team_slug || ':' || sales_14d FROM public.v_insights_allday_playoff_race WHERE team_abbr = 'WSH'), 'washington-commanders:3', 'the market joins on ESPN''s code');
INSERT INTO public.nfl_postseason_games (event_id, season, round, starts_at, home_abbr, away_abbr) SELECT 'b' || i, 2026, 1, timestamptz '2027-01-16 21:30+00', 'X' || i, 'Y' || i FROM generate_series(1, 6) i;
SELECT _assert_eq((SELECT status FROM public.v_insights_allday_playoff_race WHERE team_abbr = 'WSH'), 'out', 'the field is set without them');
INSERT INTO public.nfl_postseason_games (event_id, season, round, starts_at, home_abbr, away_abbr) VALUES ('b7', 2026, 2, '2027-01-23 21:30+00', 'LAR', 'T9');
SELECT _assert_eq((SELECT status || ':' || next_opp || ':' || next_round FROM public.v_insights_allday_playoff_race WHERE team_abbr = 'LAR'), 'in:T9:2', 'the next game');
UPDATE public.nfl_postseason_games SET completed = true, winner_abbr = 'T9' WHERE event_id = 'b7';
SELECT _assert_eq((SELECT status || ':' || lost_round FROM public.v_insights_allday_playoff_race WHERE team_abbr = 'LAR'), 'out:2', 'beaten in the Divisional round');
UPDATE public.nfl_postseason_games SET winner_abbr = 'LAR', round = 4 WHERE event_id = 'b7';
SELECT _assert_eq((SELECT status FROM public.v_insights_allday_playoff_race WHERE team_abbr = 'LAR'), 'champion', 'the Super Bowl winner');

SELECT '✓ allday_playoff_race: all assertions passed' AS result;
ROLLBACK;
