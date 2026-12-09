-- audit_20261209_candy_edition_top_owners_counts_index_only
-- anon-exec: get_candy_edition_top_owners — pre-existing hardened ACL (postgres, service_role; anon/authenticated revoked in 20261026233730); CREATE OR REPLACE preserves it, this migration changes only the function body.
SET LOCAL lock_timeout = '5s';
--
-- WHY (measured 2026-12-09 ~11:15 AM–12:00 PM PT, Claude Code cloud): get_candy_edition_top_owners was the most
-- frequent visitor-facing "[entity-section] … degrading to empty" in Vercel (3 in 24 h, latest 10:54 AM PT 12-09;
-- the Candy edition page hides the Top Owners section when the read fails). pg_stat_statements: 251,958 calls,
-- mean 54 ms, max 7,910 ms (the 8 s statement_timeout) — the failures are the cold tail on big editions.
-- The old body needs serial_number for every card, so the planner reads idx_wmc_coll_ek_serial_cover and
-- heap-fetches wallet_address for EVERY card of the edition, including the cards it then throws away (treasury /
-- excluded wallets). EXPLAIN (ANALYZE, BUFFERS), same session:
--   c:2022-leadoff-icons:sealed-item (60,622 cards, all in one excluded wallet, answer = 0 rows):
--       old  shared hit 6,384 read 28,662  (35.0k buffers, 41 s under today's IO)
--       new  shared hit 2,304 read 10,807  (13.1k buffers; Index Only Scan idx_wmc_candy_ek_wallet, 17.7k heap fetches)
--   c:dc-fandome-2021-collection:diana-of-themyscira-wonder-core (1,415 cards, 1,184 holders):
--       old  3,519 buffers     new  271 buffers
--
-- WHAT: count per wallet index-only from idx_wmc_candy_ek_wallet (edition_key INCLUDE wallet_address); take the
-- p_limit-th count as the cut; read the low serial only for wallets at or above the cut (idx_wmc_candy_holder_cover
-- per wallet). Same row shape, same ORDER BY, same totals. If more than 200 wallets tie at the cut, a one-time
-- filter switches to the old single pass (its branch reads "never executed" otherwise), so no shape is dearer
-- than before except by the index-only count.
-- Equivalence, same session, EXCEPT ALL in both directions against the live function: Diana core (10 rows, tie at
-- the cut: 11 candidates), 2022 C-is-for-Community (10 rows) on the usual path AND with the fallback forced
-- (threshold 0): 0 differing rows each way. Sealed item: 0 rows both.
--
-- VERIFY: pg_stat_statements for the PostgREST get_candy_edition_top_owners call — shared blocks per call should
-- fall from ~116 (hit 68 + read 48) over the next production calls; Vercel "[entity-section] candy edition top
-- owners … degrading to empty" should stop recurring. Falsifier: blocks/call unchanged → the planner did not take
-- the index-only path in production → revert.
--
-- REVERT: re-apply the body from 20261026233730_audit_20261026_candy_edition_offers_and_top_owners.sql.

CREATE OR REPLACE FUNCTION public.get_candy_edition_top_owners(p_edition_id uuid, p_limit integer DEFAULT 10)
 RETURNS TABLE(owner_address text, moment_count integer, low_serial integer, total_holders integer, total_moments integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '8s'
AS $function$
  WITH ed AS MATERIALIZED (
    SELECT external_id FROM public.editions
    WHERE id = p_edition_id AND collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'::uuid
  ),
  ex AS MATERIALIZED (
    SELECT wallet_address FROM public.candy_treasury_wallet
    UNION
    SELECT wallet_address FROM public.candy_holder_board_exclusions
  ),
  -- Per-wallet counts read index-only from idx_wmc_candy_ek_wallet (no serial needed).
  c AS MATERIALIZED (
    SELECT w.wallet_address, count(*)::int AS n
    FROM public.wallet_moments_cache w
    WHERE w.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'::uuid
      AND w.edition_key = (SELECT external_id FROM ed)
      AND w.wallet_address NOT IN (SELECT wallet_address FROM ex)
    GROUP BY w.wallet_address
  ),
  tot AS (
    SELECT count(*)::int AS holders, COALESCE(sum(n), 0)::int AS moments FROM c
  ),
  -- The count of the p_limit-th wallet; every wallet at or above it can make the cut.
  cut AS (
    SELECT n FROM c ORDER BY n DESC
    OFFSET greatest(1, least(COALESCE(p_limit, 10), 25)) - 1 LIMIT 1
  ),
  cand AS MATERIALIZED (
    SELECT c.wallet_address, c.n FROM c WHERE c.n >= COALESCE((SELECT n FROM cut), 0)
  ),
  big AS MATERIALIZED (
    SELECT (SELECT count(*) FROM cand) > 200 AS is_big
  ),
  ranked AS (
    -- Usual path: the low serial is read only for the candidate wallets.
    SELECT cand.wallet_address, cand.n,
           (SELECT min(w2.serial_number)
              FROM public.wallet_moments_cache w2
             WHERE w2.wallet_address = cand.wallet_address
               AND w2.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'::uuid
               AND w2.edition_key = (SELECT external_id FROM ed))::int AS low_serial
    FROM cand
    WHERE NOT (SELECT is_big FROM big)
    UNION ALL
    -- Fallback when more than 200 wallets tie at the cut: one pass over the edition
    -- (the pre-2026-12-09 plan), so this shape is never dearer than it was.
    SELECT w.wallet_address, count(*)::int, min(w.serial_number)::int
    FROM public.wallet_moments_cache w
    WHERE (SELECT is_big FROM big)
      AND w.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'::uuid
      AND w.edition_key = (SELECT external_id FROM ed)
      AND w.wallet_address NOT IN (SELECT wallet_address FROM ex)
    GROUP BY w.wallet_address
  )
  SELECT r.wallet_address AS owner_address, r.n AS moment_count, r.low_serial,
         t.holders AS total_holders, t.moments AS total_moments
  FROM ranked r CROSS JOIN tot t
  ORDER BY r.n DESC, r.low_serial ASC NULLS LAST, r.wallet_address
  LIMIT greatest(1, least(COALESCE(p_limit, 10), 25));
$function$;
