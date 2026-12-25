-- 2026-12-24 (NFL All Day, Trevor "Yes do it all", 8:05 PM PT): the market half of the "Road to the Super Bowl" board
-- (/insights/allday-playoff-race). The NFL half is 20261225040651 (sync_nfl_season_feed).
--   allday_team_market   one row per franchise: its Moments, the cheapest live ask, and sales in the last 14 days beside the
--                        14 before. A franchise's old names count (St. Louis Rams = LAR), as on the team pages.
--   allday_playoff_runs  one frozen row per finished season and group (champion, runner_up, playoff, missed): what Moments
--                        that ALREADY traded in the 14 days before the Wild Card round did in the 14 days after the Super Bowl.
--                        New editions are left out on purpose: counting them in "after" measures the minting.
--   v_insights_allday_playoff_race   the board's read: record, seed, still alive or out, next game, and the market.
-- anon-exec: revoked (refresh_allday_playoff_race, record_allday_playoff_run) — SECDEF writers; postgres / service_role / cron_heavy only.
-- (Applied as CREATE FUNCTION; the file says CREATE OR REPLACE so the drift guard can read the body.)
-- Revert: DROP VIEW public.v_insights_allday_playoff_race; DROP FUNCTION public.refresh_allday_playoff_race(), public.record_allday_playoff_run(integer);
--         DROP TABLE public.allday_team_market, public.allday_playoff_runs;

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
ALTER TABLE public.allday_team_market  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.allday_playoff_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.allday_team_market, public.allday_playoff_runs FROM anon, authenticated;
GRANT ALL ON public.allday_team_market, public.allday_playoff_runs TO service_role;

-- One finished postseason, from its own results. Refuses a season that is not over, or whose 14 days after are not over.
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

-- The franchises' market now, and at most one finished season that has no row yet (so 2026 records itself on Mar 1).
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
REVOKE EXECUTE ON FUNCTION public.record_allday_playoff_run(integer), public.refresh_allday_playoff_race() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_allday_playoff_run(integer), public.refresh_allday_playoff_race() TO postgres, service_role, cron_heavy;

-- status: champion | in (a place is clinched, or still winning in January) | hunt (not decided) | out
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
REVOKE ALL ON public.v_insights_allday_playoff_race FROM anon, authenticated;
GRANT SELECT ON public.v_insights_allday_playoff_race TO service_role;
