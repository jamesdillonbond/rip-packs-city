-- 2026-12-12: the Big Nights board's date list — one row per game night held in topshot_nba_nights (≤ 46 rows), so
-- the board can offer every night without paging player rows past PostgREST's 1000-row clamp.
-- Revert: DROP VIEW public.v_insights_topshot_nba_night_dates;
CREATE VIEW public.v_insights_topshot_nba_night_dates WITH (security_invoker = on) AS
SELECT n.game_date,
       count(*)::int AS players,
       count(DISTINCT n.game_id)::int AS games,
       bool_and(n.game_final) AS all_final,
       bool_and(n.after_complete) AS after_complete,
       max(n.computed_at) AS computed_at
  FROM public.topshot_nba_nights n
 GROUP BY n.game_date;
GRANT SELECT ON public.v_insights_topshot_nba_night_dates TO anon, authenticated, service_role;
