-- anon-exec: unchanged (get_lock_check_batch) — CREATE OR REPLACE of an existing fn, identical signature and RETURNS TABLE; ACL preserved (postgres + service_role EXECUTE only), re-verified after apply.
-- audit_20261219_lock_check_batch_gate_seeded_hot_arm_on_user_shortfall
--
-- WHAT. get_lock_check_batch's hot leg (the forced-priority rows) is split into a USER arm and a SEEDED arm. The seeded
-- arm sits behind a one-time filter, `(SELECT count(*) FROM hot_user) < p_limit`, so it is never planned into work when
-- the user tier alone fills p_limit. The `hot` user tier, the general leg, the ranking and the output are untouched.
--
-- WHY. The old hot leg probed EVERY hot wallet (~132 user + ~236 seeded) and then sorted `is_user_wallet DESC,
-- lock_checked_at ASC NULLS FIRST LIMIT p_limit`, so whenever the user tier had >= p_limit due rows no seeded row could
-- reach the output — yet every seeded wallet was still scanned. Top Shot is in that state every run (12-19: 13,504 due
-- user-wallet rows vs p_limit 1000). The /api/cron/lock-check-batch Top Shot call failed 10 times in 30 h at ~120-130 s,
-- six of them outside the 4 PM / 10 PM PT storage-stall windows (12:38, 3:08, 4:38, 5:08, 6:08, 6:38 AM PT 12-19).
-- pg_stat_statements across the 7:38 AM PT run: 115.8 s, ~123k blocks per call (the 11-28 split had measured 108k).
--
-- MEASURED 2026-12-19 ~7:50 AM PT, through a FUNCTION CALL (a pg_temp copy with the same SET clauses — the production
-- harness, not an inlined body):
--     nba_top_shot, 1000, 7   live: ~123k blocks, ~116 s (pgss, 7:38 AM run)   gated: 10,317 buffers, 12.9 s (5.9k cold reads)
-- Output equivalence, (NULL, 200, 7) — all collections, with the seeded arm OPEN for All Day (user tier short):
--     live vs live (no-change control): EXCEPT empty both directions
--     live vs gated: 199 / 200 identical; the one swap is two seeded All Day rows both at lock_checked_at NULL — a tie
--     the ORDER BY leaves unspecified, broken differently by the different plan shape. Not a behaviour change.
-- Pinnacle at (disney_pinnacle, 1000, 7) returned 0 rows from both (nothing due), so it is NOT a control.
-- Equivalence by construction: the user arm is the old leg's sort restricted to user rows, which all sort ahead of every
-- seeded row; the seeded arm runs exactly when the old leg could have reached a seeded row (user arm < p_limit).
--
-- REVERT: re-apply the CREATE OR REPLACE from 20261128210509 (body md5 ef819bdb3f46d10b6aa0ffd05a788590).

SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.get_lock_check_batch(text,integer,integer)'::regprocedure)
       IS DISTINCT FROM 'ef819bdb3f46d10b6aa0ffd05a788590' THEN
    RAISE EXCEPTION 'get_lock_check_batch body changed since 20261128210509 — re-measure before applying';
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
      -- 2026-12-19: the hot leg is ordered user wallets first and cut at p_limit, so when the user
      -- tier alone fills p_limit no seeded-wallet row can reach the output. Top Shot hit that every run
      -- (13.5k due user-wallet rows vs p_limit 1000) and still probed all ~236 seeded wallets: ~123k
      -- buffers and ~116 s per call, 10 timeouts in 30 h. The seeded arm now sits behind a one-time
      -- filter on the user arm's count. Same rows: the user arm is the old leg's first p_limit rows,
      -- and the seeded arm runs exactly when the old leg would have reached seeded rows.
      ( WITH hot_user AS (
          SELECT w2.wallet_address, w2.moment_id, w2.edition_key, w2.lock_checked_at, w2.is_user_wallet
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
          WHERE h.is_user_wallet
          ORDER BY w2.lock_checked_at ASC NULLS FIRST
          LIMIT p_limit
        )
        SELECT hl.wallet_address, hl.moment_id, hl.edition_key, hl.lock_checked_at,
               true AS forced_priority, hl.is_user_wallet
        FROM (
          SELECT hu.wallet_address, hu.moment_id, hu.edition_key, hu.lock_checked_at, hu.is_user_wallet
          FROM hot_user hu
          UNION ALL
          ( SELECT w2.wallet_address, w2.moment_id, w2.edition_key, w2.lock_checked_at, w2.is_user_wallet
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
            WHERE NOT h.is_user_wallet
              AND (SELECT count(*) FROM hot_user) < p_limit
            ORDER BY w2.lock_checked_at ASC NULLS FIRST
            LIMIT p_limit )
        ) hl
        ORDER BY hl.is_user_wallet DESC, hl.lock_checked_at ASC NULLS FIRST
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

DO $$
DECLARE
  v_src text;
BEGIN
  SELECT prosrc INTO v_src FROM pg_proc WHERE oid = 'public.get_lock_check_batch(text,integer,integer)'::regprocedure;
  IF position('(SELECT count(*) FROM hot_user) < p_limit' IN v_src) = 0 THEN
    RAISE EXCEPTION 'post-check: seeded-arm gate missing from get_lock_check_batch';
  END IF;
  IF has_function_privilege('anon', 'public.get_lock_check_batch(text,integer,integer)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.get_lock_check_batch(text,integer,integer)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.get_lock_check_batch(text,integer,integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'post-check: get_lock_check_batch ACL drifted';
  END IF;
END $$;
