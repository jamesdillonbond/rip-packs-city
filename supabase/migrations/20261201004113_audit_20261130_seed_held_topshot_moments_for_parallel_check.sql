-- audit_20261130_seed_held_topshot_moments_for_parallel_check
-- anon-exec: none — new SECURITY DEFINER fn, EXECUTE granted to service_role only (as its siblings).
--
-- 2026-11-30 (PT). Held Top Shot Moments that are really PARALLELS sit in wallet_moments_cache on the
-- STANDARD edition key forever when nothing ever queues them for the on-chain subedition check.
--
-- Measured 11-30 (PT ~5 PM), 1 % TABLESAMPLE of cached Top Shot rows on a canonical base key: 6,728
-- sit on a Standard edition that HAS parallels; 5,545 are on-chain-verified Standard, 24 queued, 12
-- resolved parallels awaiting the daily split — and 1,147 (17 %) are ABSENT from
-- topshot_moment_subeditions, i.e. never checked. Of 100 of those read on chain
-- (TopShot.getMomentsSubedition, sealed block), 35 are parallels (::1..::4, ::7) — 2023-24 Base Set
-- (90:*, ids 37M–41.7M) and a few 2024-25 (124:*). Scaled: ~115k never-checked held Moments,
-- ~40k of them parallels shown with the Standard edition's circulation and price in binders.
--
-- Why they were never queued: the drain's seeds cover sales collisions (1), existing ::N keys (1b),
-- the NEWEST TWO series (1c: series >= max-1, floor 7) and knot occupants (1d). An older-series
-- parallel sitting quietly in a wallet matches none of them. This seeds exactly that population —
-- HELD (wmc) Moments, any series, on a Standard key whose edition has parallels, absent from the
-- queue — and nothing else, so it does not flood the queue with unheld history.
--
-- Cost: index-only on idx_editions_parallel_by_collection → idx_wmc_coll_ek_serial_cover →
-- topshot_moment_subeditions_pkey; 5,000 candidates in 0.79 s (EXPLAIN ANALYZE 11-30). The resolver
-- clears 20,000/day (measured 11-23..11-30); called at 8,000/tick by the daily drain beside
-- seed_recent's 15,000, the backlog drains in ~2 weeks, then each tick finds only new arrivals.
-- Already-resolved and already-queued Moments are excluded by the NOT EXISTS, so a re-run is free.
--
-- Revert: DROP FUNCTION public.seed_topshot_held_base_subedition_targets(integer); and remove step
-- 1e from /api/admin/drain-conflated-subeditions. Rows it queued are ordinary queue rows; the
-- resolver writes the on-chain truth into them, so they need no undo.

CREATE OR REPLACE FUNCTION public.seed_topshot_held_base_subedition_targets(p_limit integer DEFAULT 8000)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '120s'
AS $function$
DECLARE
  v_ts uuid := '95f28a17-224a-4025-96ad-adf8a4c63bfd';
  n integer := 0;
BEGIN
  INSERT INTO topshot_moment_subeditions (nft_id, base_external_id, subedition_id)
  SELECT wm.moment_id, wm.edition_key, NULL::smallint
  FROM (
    SELECT DISTINCT split_part(e.external_id, '::', 1) AS base
    FROM editions e
    WHERE e.collection_id = v_ts AND e.external_id LIKE '%::%'
  ) pb
  JOIN wallet_moments_cache wm
    ON wm.collection_id = v_ts AND wm.edition_key = pb.base
  WHERE pb.base ~ '^[0-9]+:[0-9]+$'
    AND wm.moment_id ~ '^[0-9]+$'
    AND NOT EXISTS (SELECT 1 FROM topshot_moment_subeditions t WHERE t.nft_id = wm.moment_id)
  LIMIT greatest(1, p_limit)
  ON CONFLICT (nft_id) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END
$function$;

REVOKE ALL ON FUNCTION public.seed_topshot_held_base_subedition_targets(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.seed_topshot_held_base_subedition_targets(integer) TO service_role;
