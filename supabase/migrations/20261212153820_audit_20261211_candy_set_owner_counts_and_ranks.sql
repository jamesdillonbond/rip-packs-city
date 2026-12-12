-- audit_20261211_candy_set_owner_counts_and_ranks
--
-- Trevor, 2026-12-11 7:26 PM PT: "Do it all." Panini parity (20261212014955, the same evening): the Sets tab and the
-- concierge say where a collector stands in each set — players held and rank among every holder. Candy's
-- refresh_candy_set_completers() already computed every holder's player count per set and threw it away after
-- ranking the top 10. This keeps it.
--
-- OBJECTS
--   · candy_set_owner_counts (set_id, owner, owned, computed_at) — one row per (ranked set, holder), the same
--     population as candy_set_completers (sets of >= 5 players, <= 10 % player-less editions; Candy's own wallets
--     and the ME escrow excluded). ~23k rows on 12-11. Owner is the base58 key VERBATIM (case-sensitive).
--   · refresh_candy_set_completers() — same output for candy_set_completers; now writes the owner counts first
--     (upsert, then delete rows this run did not write), and builds the board from them, so the two can never
--     disagree. Base re-read on prosrc immediately before writing (md5 6c832f7e…, matches 20261212020044).
--   · get_candy_set_ranks(p_wallet text) — per ranked set the wallet holds: players, players held, rank
--     (1 + holders with more players), holders, counted_at. Exact wallet match, never folded. service_role only.
--
-- Rollback (restores the 20261212020044 function body first):
--   re-run the CREATE OR REPLACE FUNCTION block of 20261212020044;
--   DROP FUNCTION public.get_candy_set_ranks(text); DROP TABLE public.candy_set_owner_counts;

CREATE TABLE public.candy_set_owner_counts (
  set_id uuid NOT NULL,
  owner text NOT NULL,
  owned integer NOT NULL,
  computed_at timestamptz NOT NULL,
  PRIMARY KEY (set_id, owner)
);
CREATE INDEX candy_set_owner_counts_owner_idx ON public.candy_set_owner_counts (owner);
CREATE INDEX candy_set_owner_counts_set_owned_idx ON public.candy_set_owner_counts (set_id, owned);
ALTER TABLE public.candy_set_owner_counts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.candy_set_owner_counts FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.candy_set_owner_counts TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.candy_set_owner_counts TO cron_heavy;
COMMENT ON TABLE public.candy_set_owner_counts IS
  'Candy players held per (ranked set, census holder) (2026-12-11). Written by refresh_candy_set_completers() before it builds candy_set_completers from it. Read by get_candy_set_ranks(). Owner is the base58 key verbatim.';

CREATE OR REPLACE FUNCTION public.refresh_candy_set_completers()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_run timestamptz := clock_timestamp();
  v_n integer;
BEGIN
  -- 1. Every holder's players per ranked set (write first).
  WITH eds AS MATERIALIZED (
    SELECT e.external_id::text AS ek, e.set_id, e.player_id
    FROM public.editions e
    WHERE e.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'::uuid
      AND e.set_id IS NOT NULL
  ), eligible AS MATERIALIZED (
    SELECT d.set_id
    FROM eds d
    GROUP BY d.set_id
    HAVING count(DISTINCT d.player_id) >= 5
       AND count(*) FILTER (WHERE d.player_id IS NULL) <= 0.10 * count(*)
  ), ex AS MATERIALIZED (
    SELECT h.wallet_address FROM public.candy_house_wallets h WHERE h.wallet_address IS NOT NULL
    UNION
    SELECT x.wallet_address FROM public.candy_holder_board_exclusions x
  )
  INSERT INTO public.candy_set_owner_counts (set_id, owner, owned, computed_at)
  SELECT d.set_id, w.wallet_address, count(DISTINCT d.player_id)::int, v_run
  FROM eds d
  JOIN eligible g ON g.set_id = d.set_id
  JOIN public.wallet_moments_cache w
    ON w.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'::uuid
   AND w.edition_key = d.ek
  WHERE d.player_id IS NOT NULL
    AND w.wallet_address NOT IN (SELECT ex.wallet_address FROM ex)
  GROUP BY w.wallet_address, d.set_id
  ON CONFLICT (set_id, owner) DO UPDATE
    SET owned = EXCLUDED.owned, computed_at = EXCLUDED.computed_at;

  DELETE FROM public.candy_set_owner_counts WHERE computed_at < v_run;

  -- 2. The board, from those counts.
  WITH eligible AS MATERIALIZED (
    SELECT e.set_id, count(DISTINCT e.player_id)::int AS players
    FROM public.editions e
    WHERE e.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'::uuid
      AND e.set_id IS NOT NULL
    GROUP BY e.set_id
    HAVING count(DISTINCT e.player_id) >= 5
       AND count(*) FILTER (WHERE e.player_id IS NULL) <= 0.10 * count(*)
  ), ranked AS (
    SELECT c.set_id, c.owner, c.owned,
           row_number() OVER (PARTITION BY c.set_id ORDER BY c.owned DESC, c.owner) AS rk
    FROM public.candy_set_owner_counts c
    WHERE c.computed_at = v_run
  )
  INSERT INTO public.candy_set_completers (set_id, set_name, players, completers, one_away, holders, leaders, computed_at)
  SELECT g.set_id, s.name, g.players,
         count(r.*) FILTER (WHERE r.owned >= g.players)::int,
         count(r.*) FILTER (WHERE r.owned = g.players - 1)::int,
         count(r.*)::int,
         COALESCE(jsonb_agg(jsonb_build_object('owner', r.owner, 'owned', r.owned) ORDER BY r.rk)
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

CREATE FUNCTION public.get_candy_set_ranks(p_wallet text)
RETURNS TABLE(set_id uuid, set_name text, players integer, owned_players integer, rank integer, holders integer, counted_at timestamptz)
LANGUAGE sql
STABLE
SET search_path TO 'public'
AS $function$
  SELECT m.set_id,
         sc.set_name,
         sc.players,
         m.owned,
         (1 + (SELECT count(*) FROM candy_set_owner_counts o WHERE o.set_id = m.set_id AND o.owned > m.owned))::int,
         sc.holders,
         m.computed_at
    FROM candy_set_owner_counts m
    JOIN candy_set_completers sc ON sc.set_id = m.set_id
   WHERE m.owner = p_wallet
$function$;

-- anon-exec: revoked (get_candy_set_ranks) — over tables with no anon policy; service_role only (routes + concierge read it).
REVOKE EXECUTE ON FUNCTION public.get_candy_set_ranks(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_candy_set_ranks(text) TO service_role;
COMMENT ON FUNCTION public.get_candy_set_ranks(text) IS
  'Candy: per ranked set a wallet holds — players held and rank among census holders (2026-12-11). Exact base58 match. Read by /api/candy-set-progress and the concierge.';
