-- 2026-12-12 (Top Shot roadmap; Trevor: "Keep going"): Big Nights — every NBA player's box-score line from a game
-- night beside his Top Shot market: how many Moments (editions) he has, the cheapest live ask, and how many of his
-- Moments sold in the 7 days before tip-off vs the 24 hours after. A collector's "who went off last night, what do
-- his Moments cost, did the market move" board — the Top Shot analogue of the UFC Fight Card (12-11).
-- Sources: nba_player_game_stats + nba_games (ESPN box scores, pg_net lane — facts, not projections; projections are
-- NOT published), editions/badge_editions (asks), sales (buy-backs excluded).
-- Name join: normalize_player_name(editions.player_name) = nba_players.full_name_normalized or an alias — the same
-- join Fast Break uses (get_fb_eligible_players_v3).
-- anon-exec: revoked (refresh_topshot_nba_nights) — SECDEF writer; postgres / service_role / cron_heavy only.
-- Schedule: 20261212154333 (pg_cron 1016 'rpc-topshot-nba-nights', hourly at :14).
-- Revert: SELECT cron.unschedule('rpc-topshot-nba-nights'); DROP VIEW public.v_insights_topshot_nba_nights;
--         DROP FUNCTION public.refresh_topshot_nba_nights(integer); DROP TABLE public.topshot_nba_nights;

CREATE TABLE public.topshot_nba_nights (
  game_date         date        NOT NULL,
  nba_player_id     uuid        NOT NULL,
  game_id           uuid        NOT NULL,
  player_name       text        NOT NULL,
  topshot_name      text,
  team_abbr         text,
  opp_abbr          text,
  is_home           boolean,
  team_score        integer,
  opp_score         integer,
  game_final        boolean     NOT NULL DEFAULT false,
  tipoff_at         timestamptz,
  starter           boolean,
  minutes           numeric,
  pts               numeric,
  reb               numeric,
  ast               numeric,
  stl               numeric,
  blk               numeric,
  fg3m              numeric,
  fp_dk             numeric,
  editions          integer     NOT NULL DEFAULT 0,
  listed_editions   integer     NOT NULL DEFAULT 0,
  floor_ask         numeric(12,2),
  floor_external_id text,
  sales_before_7d   integer,
  sales_after_24h   integer,
  after_complete    boolean     NOT NULL DEFAULT false,
  computed_at       timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (game_date, nba_player_id)
);
ALTER TABLE public.topshot_nba_nights ENABLE ROW LEVEL SECURITY;
CREATE POLICY topshot_nba_nights_anon_read ON public.topshot_nba_nights FOR SELECT TO anon, authenticated USING (true);
REVOKE ALL ON public.topshot_nba_nights FROM anon, authenticated;
GRANT SELECT ON public.topshot_nba_nights TO anon, authenticated;
GRANT ALL ON public.topshot_nba_nights TO service_role;

-- Writer: recomputes every game night in the last p_days (ET dates) whose games have box scores; the 24 h after-window
-- is open until tip-off + 24 h, so recent nights are refreshed until it closes (after_complete). Write first, then
-- delete only that night's rows it did not write (a player removed from a corrected box score). Keeps 45 days.
CREATE FUNCTION public.refresh_topshot_nba_nights(p_days integer DEFAULT 3)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_t0 timestamptz := clock_timestamp();
  v_stamp timestamptz := clock_timestamp();
  v_written int := 0; v_deleted int := 0; v_pruned int := 0; v_nights int := 0;
BEGIN
  SELECT count(DISTINCT s.game_date) INTO v_nights
    FROM public.nba_player_game_stats s
   WHERE s.game_date >= (now() AT TIME ZONE 'America/New_York')::date - greatest(p_days, 0);

  WITH st AS (
    SELECT s.*, g.tipoff_at, g.status, g.home_team_abbr, g.away_team_abbr, g.home_score, g.away_score
      FROM public.nba_player_game_stats s
      JOIN public.nba_games g ON g.id = s.game_id
     WHERE s.game_date >= (now() AT TIME ZONE 'America/New_York')::date - greatest(p_days, 0)
       AND s.did_play
       AND s.nba_player_id IS NOT NULL
  ), keys AS (
    SELECT DISTINCT st.nba_player_id, np.full_name_normalized AS nk
      FROM (SELECT DISTINCT nba_player_id FROM st) st JOIN public.nba_players np ON np.id = st.nba_player_id
    UNION
    SELECT DISTINCT a.nba_player_id, a.alias_normalized
      FROM public.nba_player_aliases a WHERE a.nba_player_id IN (SELECT nba_player_id FROM st)
  ), ed AS MATERIALIZED (
    SELECT public.normalize_player_name(e.player_name) AS nk, e.id, e.external_id::text AS ext, e.player_name
      FROM public.editions e
     WHERE e.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
       AND e.external_id ~ '^[0-9]+:[0-9]+(::[0-9]+)?$'
  ), pe AS MATERIALIZED (
    SELECT DISTINCT k.nba_player_id, ed.id, ed.ext, ed.player_name
      FROM keys k JOIN ed ON ed.nk = k.nk
  ), market AS (
    SELECT pe.nba_player_id,
           count(*)::int AS editions,
           count(*) FILTER (WHERE be.low_ask > 0)::int AS listed_editions,
           min(be.low_ask) FILTER (WHERE be.low_ask > 0) AS floor_ask,
           (array_agg(pe.ext ORDER BY be.low_ask ASC NULLS LAST, pe.ext) FILTER (WHERE be.low_ask > 0))[1] AS floor_ext,
           mode() WITHIN GROUP (ORDER BY pe.player_name) AS topshot_name
      FROM pe
      LEFT JOIN public.badge_editions be
        ON be.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd' AND be.external_id = pe.ext
     GROUP BY pe.nba_player_id
  ), flow AS (
    SELECT st.game_date, st.nba_player_id,
           sum(x.b)::int AS sales_before_7d, sum(x.a)::int AS sales_after_24h
      FROM st
      JOIN pe ON pe.nba_player_id = st.nba_player_id
      CROSS JOIN LATERAL (
        SELECT count(*) FILTER (WHERE s.sold_at <  st.tipoff_at) AS b,
               count(*) FILTER (WHERE s.sold_at >= st.tipoff_at) AS a
          FROM public.sales s
         WHERE s.edition_id = pe.id
           AND s.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
           AND s.sold_at >= st.tipoff_at - interval '7 days'
           AND s.sold_at <  st.tipoff_at + interval '24 hours'
           AND s.price_usd > 0
           AND NOT EXISTS (SELECT 1 FROM public.buyback_wallets bw
                            WHERE bw.collection_id = s.collection_id AND bw.wallet_address = s.buyer_address)
      ) x
     WHERE st.tipoff_at IS NOT NULL
     GROUP BY st.game_date, st.nba_player_id
  ), ins AS (
    INSERT INTO public.topshot_nba_nights AS t
      (game_date, nba_player_id, game_id, player_name, topshot_name, team_abbr, opp_abbr, is_home, team_score, opp_score,
       game_final, tipoff_at, starter, minutes, pts, reb, ast, stl, blk, fg3m, fp_dk,
       editions, listed_editions, floor_ask, floor_external_id, sales_before_7d, sales_after_24h, after_complete, computed_at)
    SELECT st.game_date, st.nba_player_id, st.game_id, st.player_name, m.topshot_name, st.team_abbr,
           CASE WHEN st.team_abbr = st.home_team_abbr THEN st.away_team_abbr ELSE st.home_team_abbr END,
           st.team_abbr = st.home_team_abbr,
           CASE WHEN st.team_abbr = st.home_team_abbr THEN st.home_score ELSE st.away_score END,
           CASE WHEN st.team_abbr = st.home_team_abbr THEN st.away_score ELSE st.home_score END,
           st.status = 'final', st.tipoff_at, st.starter, st.minutes, st.pts, st.reb, st.ast, st.stl, st.blk, st.fg3m, st.fp_dk,
           coalesce(m.editions, 0), coalesce(m.listed_editions, 0), m.floor_ask, m.floor_ext,
           -- a player with no Top Shot Moment has no sales to count: NULL, never a measured 0
           CASE WHEN coalesce(m.editions, 0) > 0 THEN coalesce(f.sales_before_7d, 0) END,
           CASE WHEN coalesce(m.editions, 0) > 0 THEN coalesce(f.sales_after_24h, 0) END,
           st.tipoff_at IS NOT NULL AND now() >= st.tipoff_at + interval '24 hours',
           v_stamp
      FROM st
      LEFT JOIN market m ON m.nba_player_id = st.nba_player_id
      LEFT JOIN flow f ON f.game_date = st.game_date AND f.nba_player_id = st.nba_player_id
    ON CONFLICT (game_date, nba_player_id) DO UPDATE SET
      game_id = EXCLUDED.game_id, player_name = EXCLUDED.player_name, topshot_name = EXCLUDED.topshot_name,
      team_abbr = EXCLUDED.team_abbr, opp_abbr = EXCLUDED.opp_abbr, is_home = EXCLUDED.is_home,
      team_score = EXCLUDED.team_score, opp_score = EXCLUDED.opp_score, game_final = EXCLUDED.game_final,
      tipoff_at = EXCLUDED.tipoff_at, starter = EXCLUDED.starter, minutes = EXCLUDED.minutes, pts = EXCLUDED.pts,
      reb = EXCLUDED.reb, ast = EXCLUDED.ast, stl = EXCLUDED.stl, blk = EXCLUDED.blk, fg3m = EXCLUDED.fg3m,
      fp_dk = EXCLUDED.fp_dk, editions = EXCLUDED.editions, listed_editions = EXCLUDED.listed_editions,
      floor_ask = EXCLUDED.floor_ask, floor_external_id = EXCLUDED.floor_external_id,
      sales_before_7d = EXCLUDED.sales_before_7d, sales_after_24h = EXCLUDED.sales_after_24h,
      after_complete = EXCLUDED.after_complete, computed_at = EXCLUDED.computed_at
    RETURNING 1
  )
  SELECT count(*) INTO v_written FROM ins;

  -- only nights this run recomputed, only rows it did not write
  DELETE FROM public.topshot_nba_nights t
   WHERE t.game_date >= (now() AT TIME ZONE 'America/New_York')::date - greatest(p_days, 0)
     AND t.computed_at < v_stamp;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;

  DELETE FROM public.topshot_nba_nights t WHERE t.game_date < (now() AT TIME ZONE 'America/New_York')::date - 45;
  GET DIAGNOSTICS v_pruned = ROW_COUNT;

  RETURN jsonb_build_object('ok', true, 'nights', v_nights, 'written', v_written, 'deleted', v_deleted,
                            'pruned', v_pruned, 'seconds', round(extract(epoch FROM clock_timestamp() - v_t0)::numeric, 1));
END;
$$;
REVOKE EXECUTE ON FUNCTION public.refresh_topshot_nba_nights(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_topshot_nba_nights(integer) TO postgres, service_role, cron_heavy;

-- Public read. Every column is a fact (box score, counts, asks); no projection and no FMV confidence.
CREATE VIEW public.v_insights_topshot_nba_nights WITH (security_invoker = on) AS
SELECT n.game_date, n.nba_player_id, n.player_name, n.topshot_name, n.team_abbr, n.opp_abbr, n.is_home,
       n.team_score, n.opp_score, n.game_final, n.tipoff_at, n.starter, n.minutes,
       n.pts, n.reb, n.ast, n.stl, n.blk, n.fg3m, n.fp_dk,
       n.editions, n.listed_editions, n.floor_ask, n.floor_external_id,
       n.sales_before_7d, n.sales_after_24h, n.after_complete, n.computed_at
  FROM public.topshot_nba_nights n;
GRANT SELECT ON public.v_insights_topshot_nba_nights TO anon, authenticated, service_role;
