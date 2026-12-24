-- 2026-12-24 (NFL All Day roadmap): "Your players" on /insights/allday-big-weeks — which NFL players a wallet holds All Day
-- Moments of, keyed by ESPN id so the board can mark and filter the week's lines. One jsonb value, so PostgREST's
-- 1,000-row clamp cannot cut a big collector's roster short. `moments` counts EVERY All Day Moment indexed for the wallet;
-- `player_moments` only those whose player has an ESPN id, so the surface can say what the match leaves out
-- (team Moments, players the league feed does not know) instead of implying the roster is everything.
-- moments = 0 means RPC has indexed none for this wallet, NOT that it holds none (the route reads wallet_backfill_state).
-- anon-exec: revoked (get_allday_wallet_nfl_roster) — service_role only; the public route calls it server-side.
-- (The two "solana-lower" markers below were added to this file after the apply; the live body is the same without the comment.)
-- Revert: DROP FUNCTION public.get_allday_wallet_nfl_roster(text);
CREATE FUNCTION public.get_allday_wallet_nfl_roster(p_wallet text)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
-- solana-lower: flow-only (NFL All Day is a Flow collection; the route passes only a normalized 0x address)
AS $$
  WITH h AS MATERIALIZED (
    SELECT w.edition_key, count(*) AS n, sum(w.fmv_usd) AS fmv
      FROM public.wallet_moments_cache w
     WHERE w.wallet_address = lower(p_wallet)
       AND w.collection_id = 'dee28451-5d62-409e-a1ad-a83f763ac070'
     GROUP BY w.edition_key
  ), p AS (
    SELECT pi.espn_id, sum(h.n)::int AS moments, count(*)::int AS editions, round(sum(h.fmv), 2) AS fmv_usd
      FROM h
      JOIN public.editions e ON e.external_id = h.edition_key AND e.collection_id = 'dee28451-5d62-409e-a1ad-a83f763ac070'
      JOIN public.player_identities pi ON pi.player_id = e.player_id
                                      AND pi.collection_id = 'dee28451-5d62-409e-a1ad-a83f763ac070'
                                      AND pi.espn_id IS NOT NULL
     GROUP BY pi.espn_id
  )
  -- solana-lower: flow-only (NFL All Day is a Flow collection)
  SELECT jsonb_build_object(
    'wallet', lower(p_wallet),
    'moments', coalesce((SELECT sum(n) FROM h), 0),
    'player_moments', coalesce((SELECT sum(moments) FROM p), 0),
    'players', coalesce((SELECT jsonb_agg(jsonb_build_object('espn_id', p.espn_id, 'moments', p.moments, 'editions', p.editions, 'fmv_usd', p.fmv_usd)
                                          ORDER BY p.moments DESC, p.espn_id) FROM p), '[]'::jsonb));
$$;
REVOKE EXECUTE ON FUNCTION public.get_allday_wallet_nfl_roster(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_allday_wallet_nfl_roster(text) TO service_role;
