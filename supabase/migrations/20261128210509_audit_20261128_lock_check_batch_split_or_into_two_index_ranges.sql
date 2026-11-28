-- anon-exec: unchanged (get_lock_check_batch) — CREATE OR REPLACE of an existing fn, identical signature and RETURNS TABLE; ACL preserved (postgres + service_role EXECUTE only), re-verified after apply.
-- audit_20261128_lock_check_batch_split_or_into_two_index_ranges
--
-- WHAT. get_lock_check_batch's two "never checked OR checked before the cutoff" reads each become TWO index ranges
-- (`lock_checked_at IS NULL` / `lock_checked_at < cutoff`) merged in index order, instead of one range with the OR as a
-- Filter. The `hot` user tier, the ranking and the output are untouched. SET plan_cache_mode is DROPPED (see CORRECTION).
--
-- WHY. With the OR as a Filter the index-only scan on idx_wmc_lock_wallet_coll_cover walked every recently-checked row
-- of each hot wallet before its LIMIT could stop it (812 read and discarded per wallet), and each one was a heap fetch:
-- the hot wallets' rows are rewritten constantly (by this very lane), so the visibility map cannot hold them — vacuum is
-- not the lever. Measured 2026-11-28 ~1:00 PM PT, through a FUNCTION CALL (a pg_temp copy with the same SET clauses —
-- the production harness, not an inlined body):
--     nba_top_shot,    1000, 7   live: 211,241 buffers, 41.8 s   split: 108,444 buffers, 22.4 s
--     disney_pinnacle, 1000, 7   live:  68,003 buffers, 11.0 s   split:   4,271 buffers, 32 ms   (0 rows both)
-- ~279k -> ~113k buffers per tick. Output: Top Shot 1000 vs 1000 rows, EXCEPT empty in BOTH directions (no NULL-tie
-- rows in the batch, so the comparison is exact). Equivalence by construction: up to p_limit NULLs + up to p_limit
-- oldest, merged and cut at p_limit, IS `ORDER BY lock_checked_at ASC NULLS FIRST LIMIT p_limit` over the OR.
-- ⚠ Both branches must ORDER BY lock_checked_at ASC NULLS FIRST (the index order). A default `ASC` (NULLS LAST) made
-- the planner sort each wallet's whole range: 518k buffers, 2.5x WORSE than the OR — almost certainly why the 11-28
-- morning attempt at this split "measured WORSE" and was set aside.
--
-- CORRECTION to 20261128170903 (plan_cache_mode = force_custom_plan): INERT. This is PostgreSQL 17, where a
-- LANGUAGE sql function body is not planned through the plan cache (that arrives in PG 18), so plan_cache_mode cannot
-- reach it. Production pg_stat_statements never moved (10:05–12:05 PT window: ~112k blocks/call, = pre-fix), and the
-- live Pinnacle call still cost 68k buffers. Dropped here rather than left as a setting that claims an effect.
--
-- REVERT: re-apply the CREATE OR REPLACE from 20260929235000 (body md5 7f0dfdc593561f25b4c25c4c57bc0350).

SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.get_lock_check_batch(text,integer,integer)'::regprocedure)
       IS DISTINCT FROM '7f0dfdc593561f25b4c25c4c57bc0350' THEN
    RAISE EXCEPTION 'get_lock_check_batch body changed since 20260929235000 — re-measure before applying';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.get_lock_check_batch(p_collection_slug text DEFAULT NULL::text, p_limit integer DEFAULT 50, p_max_age_days integer DEFAULT 7)
 RETURNS TABLE(out_wallet_address text, out_moment_id text, out_collection_id uuid, out_collection_slug text, out_edition_key text, out_is_priority boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET statement_timeout TO '120s'
AS $function$
  WITH saved AS (
    SELECT saved_wallets.wallet_addr AS addr FROM saved_wallets WHERE saved_wallets.wallet_addr IS NOT NULL
  ),
  hot AS (
    -- User tier = SAVED wallets and their ACTIVE Hybrid Custody counterparts, never
    -- every linked address: linked_accounts holds any chain account with a link
    -- (1,319 rows after the 2026-09-29 child-side backfill), and putting all of
    -- them in the user tier handed a whole Top Shot batch to one trader wallet.
    SELECT u.addr, bool_or(u.is_user_wallet) AS is_user_wallet
    FROM (
      SELECT seeded_wallets.wallet_address AS addr, false AS is_user_wallet FROM seeded_wallets
      UNION ALL
      SELECT saved.addr, true FROM saved
      UNION ALL
      SELECT l.parent_addr, true FROM linked_accounts l JOIN saved ON saved.addr = l.child_addr WHERE l.active
      UNION ALL
      SELECT l.child_addr, true FROM linked_accounts l JOIN saved ON saved.addr = l.parent_addr WHERE l.active
    ) u
    WHERE u.addr IS NOT NULL
    GROUP BY u.addr
  ),
  cand AS (
    -- 2026-11-28: each "never checked OR checked before the cutoff" read is TWO index ranges merged in
    -- index order (lock_checked_at NULLS FIRST), not one range with an OR filter. With the OR as a Filter
    -- the scan walked every recently-checked row of a wallet before its LIMIT could stop it (812 read and
    -- discarded per hot wallet). Same rows: up to p_limit NULLs then up to p_limit oldest, merged and cut
    -- at p_limit, is exactly `ORDER BY lock_checked_at ASC NULLS FIRST LIMIT p_limit` over the OR.
    -- ⚠ Both branches must ORDER BY lock_checked_at ASC NULLS FIRST to match the index, or the planner
    -- sorts the whole range instead of stopping at the LIMIT (measured: 2.5x WORSE than the OR).
    SELECT c.id AS cid, c.slug AS cslug,
           x.wallet_address, x.moment_id, x.edition_key, x.lock_checked_at, x.forced_priority,
           x.is_user_wallet
    FROM collections c
    CROSS JOIN LATERAL (
      ( SELECT b.wallet_address, b.moment_id, b.edition_key, b.lock_checked_at,
               false AS forced_priority, false AS is_user_wallet
        FROM (
          ( SELECT w.wallet_address, w.moment_id, w.edition_key, w.lock_checked_at
            FROM wallet_moments_cache w
            WHERE w.collection_id = c.id AND w.lock_checked_at IS NULL
            ORDER BY w.lock_checked_at ASC NULLS FIRST
            LIMIT p_limit )
          UNION ALL
          ( SELECT w.wallet_address, w.moment_id, w.edition_key, w.lock_checked_at
            FROM wallet_moments_cache w
            WHERE w.collection_id = c.id
              AND w.lock_checked_at < NOW() - (p_max_age_days || ' days')::interval
            ORDER BY w.lock_checked_at ASC NULLS FIRST
            LIMIT p_limit )
        ) b
        ORDER BY b.lock_checked_at ASC NULLS FIRST
        LIMIT p_limit )
      UNION ALL
      ( SELECT w2.wallet_address, w2.moment_id, w2.edition_key, w2.lock_checked_at,
               true AS forced_priority, w2.is_user_wallet
        FROM hot h
        CROSS JOIN LATERAL (
          SELECT z.wallet_address, z.moment_id, z.edition_key, z.lock_checked_at,
                 h.is_user_wallet
          FROM (
            ( SELECT w.wallet_address, w.moment_id, w.edition_key, w.lock_checked_at
              FROM wallet_moments_cache w
              WHERE w.wallet_address = h.addr
                AND w.collection_id = c.id
                AND w.lock_checked_at IS NULL
              ORDER BY w.lock_checked_at ASC NULLS FIRST
              LIMIT p_limit )
            UNION ALL
            ( SELECT w.wallet_address, w.moment_id, w.edition_key, w.lock_checked_at
              FROM wallet_moments_cache w
              WHERE w.wallet_address = h.addr
                AND w.collection_id = c.id
                AND w.lock_checked_at < NOW() - (p_max_age_days || ' days')::interval
              ORDER BY w.lock_checked_at ASC NULLS FIRST
              LIMIT p_limit )
          ) z
          ORDER BY z.lock_checked_at ASC NULLS FIRST
          LIMIT p_limit
        ) w2
        ORDER BY w2.is_user_wallet DESC, w2.lock_checked_at ASC NULLS FIRST
        LIMIT p_limit )
    ) x
    WHERE (p_collection_slug IS NULL OR c.slug = p_collection_slug)
  ),
  dedup AS (
    SELECT cand.wallet_address, cand.moment_id, cand.cid, cand.cslug, cand.edition_key,
           bool_or(cand.forced_priority) AS is_priority,
           bool_or(cand.is_user_wallet) AS is_user_wallet,
           min(cand.lock_checked_at) AS lock_checked_at
    FROM cand
    GROUP BY cand.wallet_address, cand.moment_id, cand.cid, cand.cslug, cand.edition_key
  ),
  ranked AS (
    SELECT dedup.wallet_address, dedup.moment_id, dedup.cid, dedup.cslug, dedup.edition_key, dedup.is_priority,
      ROW_NUMBER() OVER (
        PARTITION BY dedup.cid
        ORDER BY dedup.is_priority DESC, dedup.is_user_wallet DESC, dedup.lock_checked_at ASC NULLS FIRST
      ) AS rn
    FROM dedup
  )
  SELECT ranked.wallet_address, ranked.moment_id, ranked.cid, ranked.cslug, ranked.edition_key, ranked.is_priority
  FROM ranked
  ORDER BY ranked.rn, ranked.cid
  LIMIT p_limit;
$function$;
