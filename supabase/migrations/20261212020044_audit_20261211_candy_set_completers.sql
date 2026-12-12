-- audit_20261211_candy_set_completers
--
-- Trevor, 2026-12-11 5:45 PM PT: "Keep going" (Candy roadmap: features other collections have that Candy lacks).
-- Panini got "Closest to Completing" on its set pages today (20261212002349); Top Shot has /insights/set-completers.
-- Candy has the best data of any collection for it — a full on-chain census of every holder (wallet_moments_cache,
-- daily) — and nothing reads it per set.
--
-- WHAT IS COUNTED
--   · A Candy SET is a `sets` row; a SLOT is one PLAYER in it (editions.player_id), the house rule used by
--     /api/candy-set-progress (a Rainbow or Gold printing of a player fills the same slot as the standard one).
--   · Ranked only when the set has ≥ 5 players and ≤ 10 % of its editions lack a player_id (DC comics and the
--     Play of the Day / Plays of the Week sets, whose editions mostly carry no player, are left out: a slot count
--     there would be invented). Measured 12-11: 48 MLB sets qualify.
--   · Holders: every census wallet except Candy's own (candy_house_wallets: sealed-pack treasury, unsold stock,
--     both ICON-buyback wallets) and candy_holder_board_exclusions (Magic Eden's escrow; the census credits a
--     listed card to its seller). Counts are EXACT for what the census has read (it is a full walk, not a sample),
--     as of its last lap (~8 h).
--
-- OBJECTS
--   · candy_set_completers — one row per ranked set: players, completers, one_away, holders, leaders (top 10
--     {owner, owned}), computed_at. Rewritten each run: write first, then delete what this run did not write.
--   · refresh_candy_set_completers() — the rebuild. SECURITY DEFINER, no exception handler (a killed run writes
--     nothing and the stamp ages). Measured 12-11 ~6:10 PM PT during the evening IO spell: the per-set join read
--     ~183k buffers in 94 s cold, so it runs as cron_heavy (600 s), daily at 3:23 AM PT (minute 23 of hour 11 UTC
--     carried no other daily job).
--   · pg_cron rpc-candy-set-completers '23 11 * * *', ONE statement, role cron_heavy.
--
-- Read by lib/candy/set-completers.ts → the "Closest to Completing" section on Candy set pages.
--
-- Rollback:
--   SET LOCAL ROLE cron_heavy; SELECT cron.unschedule('rpc-candy-set-completers'); RESET ROLE;
--   DROP FUNCTION public.refresh_candy_set_completers(); DROP TABLE public.candy_set_completers;

CREATE TABLE public.candy_set_completers (
  set_id uuid PRIMARY KEY,
  set_name text NOT NULL,
  players integer NOT NULL,
  completers integer NOT NULL,
  one_away integer NOT NULL,
  holders integer NOT NULL,
  leaders jsonb NOT NULL DEFAULT '[]'::jsonb,
  computed_at timestamptz NOT NULL
);
CREATE INDEX candy_set_completers_set_name_idx ON public.candy_set_completers (set_name);
ALTER TABLE public.candy_set_completers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.candy_set_completers FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.candy_set_completers TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.candy_set_completers TO cron_heavy;
COMMENT ON TABLE public.candy_set_completers IS
  'Candy "Closest to Completing" per set (2026-12-11): a slot is one player (editions.player_id); sets with >= 5 players and <= 10 % player-less editions; holders from the census minus Candy''s own wallets and the ME escrow. Rebuilt daily by refresh_candy_set_completers() (pg_cron rpc-candy-set-completers, cron_heavy). Read by lib/candy/set-completers.ts.';

CREATE FUNCTION public.refresh_candy_set_completers()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_run timestamptz := clock_timestamp();
  v_n integer;
BEGIN
  WITH eds AS MATERIALIZED (
    SELECT e.external_id::text AS ek, e.set_id, e.player_id
    FROM public.editions e
    WHERE e.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'::uuid
      AND e.set_id IS NOT NULL
  ), eligible AS MATERIALIZED (
    SELECT d.set_id, count(DISTINCT d.player_id)::int AS players
    FROM eds d
    GROUP BY d.set_id
    HAVING count(DISTINCT d.player_id) >= 5
       AND count(*) FILTER (WHERE d.player_id IS NULL) <= 0.10 * count(*)
  ), ex AS MATERIALIZED (
    SELECT h.wallet_address FROM public.candy_house_wallets h WHERE h.wallet_address IS NOT NULL
    UNION
    SELECT x.wallet_address FROM public.candy_holder_board_exclusions x
  ), held AS MATERIALIZED (
    SELECT w.wallet_address, d.set_id, count(DISTINCT d.player_id)::int AS owned
    FROM eds d
    JOIN eligible g ON g.set_id = d.set_id
    JOIN public.wallet_moments_cache w
      ON w.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'::uuid
     AND w.edition_key = d.ek
    WHERE d.player_id IS NOT NULL
      AND w.wallet_address NOT IN (SELECT ex.wallet_address FROM ex)
    GROUP BY w.wallet_address, d.set_id
  ), ranked AS (
    SELECT h.*, row_number() OVER (PARTITION BY h.set_id ORDER BY h.owned DESC, h.wallet_address) AS rk
    FROM held h
  )
  INSERT INTO public.candy_set_completers (set_id, set_name, players, completers, one_away, holders, leaders, computed_at)
  SELECT g.set_id, s.name, g.players,
         count(r.*) FILTER (WHERE r.owned >= g.players)::int,
         count(r.*) FILTER (WHERE r.owned = g.players - 1)::int,
         count(r.*)::int,
         COALESCE(jsonb_agg(jsonb_build_object('owner', r.wallet_address, 'owned', r.owned) ORDER BY r.rk)
                  FILTER (WHERE r.rk <= 10), '[]'::jsonb),
         v_run
  FROM eligible g
  JOIN public.sets s ON s.id = g.set_id
  LEFT JOIN ranked r ON r.set_id = g.set_id
  GROUP BY g.set_id, s.name, g.players
  ON CONFLICT (set_id) DO UPDATE
    SET set_name = EXCLUDED.set_name, players = EXCLUDED.players, completers = EXCLUDED.completers,
        one_away = EXCLUDED.one_away, holders = EXCLUDED.holders, leaders = EXCLUDED.leaders,
        computed_at = EXCLUDED.computed_at;

  -- Write first, then retire only what this run did not write (R123 ordering).
  DELETE FROM public.candy_set_completers WHERE computed_at < v_run;

  SELECT count(*)::int INTO v_n FROM public.candy_set_completers;
  RETURN v_n;
END;
$fn$;

REVOKE ALL ON FUNCTION public.refresh_candy_set_completers() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_candy_set_completers() TO service_role, cron_heavy;
COMMENT ON FUNCTION public.refresh_candy_set_completers() IS
  'Rebuilds candy_set_completers from the Candy census (2026-12-11). Caller: pg_cron rpc-candy-set-completers (23 11 * * *, cron_heavy).';

SET LOCAL ROLE cron_heavy;
SELECT cron.schedule('rpc-candy-set-completers', '23 11 * * *', $$SELECT public.refresh_candy_set_completers()$$);
RESET ROLE;

DO $mig$
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-candy-set-completers'
        AND username = 'cron_heavy' AND schedule = '23 11 * * *' AND active
        AND command = 'SELECT public.refresh_candy_set_completers()') <> 1 THEN
    RAISE EXCEPTION 'post-condition: the cron_heavy job did not land exactly once';
  END IF;
  IF has_function_privilege('anon', 'public.refresh_candy_set_completers()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.refresh_candy_set_completers()', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon/authenticated EXECUTE on refresh_candy_set_completers';
  END IF;
END
$mig$;
