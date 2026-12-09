-- 2026-12-09 (Claude Code, web session, ~11:28 AM PT; Trevor: "work autonomously … fix any issues you encounter").
--
-- /api/wallet-summary (the Collection tab's headline numbers) costs 68,264 buffers per call on average across
-- 5,292 calls (pg_stat_statements), mean 1.3 s, max 28.7 s; Vercel shows 9 RPC_READ_TIMEOUTs at 20 s, the
-- latest at 4:05 AM PT 12-09. The cause is the same class as get_wallet_squeeze_exposure this morning
-- (20261209192019): the function is LANGUAGE sql, is NOT inlined (it returns a scalar json from a CTE), so its
-- statement is planned once with GENERIC parameters. The planner then cannot see that a wallet holds 16k
-- moments, and builds the per-moment probe plan. Measured on 0xbd94cade097e50ac / Top Shot (16,059 moments):
--   function call (generic plan)   209,142 buffers (14,178 read), 7.3 s
--   same query, literal values      83,870 buffers (121 read), 0.68 s   (hash joins to editions + edition_fmv_current)
--
-- Fix: plpgsql with EXECUTE … USING, so every call is planned against its own wallet and collection. The query
-- text is the LIVE body byte-for-byte (base md5(prosrc) cc08e0e8f3a1a07b6510bf7df4efb4bc, the 11-17 splice
-- 20261117215147's read-back), with p_wallet → $1, p_collection_id → $2 (1 and 2 occurrences) and the final ';'
-- dropped. Header carried: STABLE, SECURITY INVOKER, search_path public, pg_temp, same signature and default;
-- CREATE OR REPLACE keeps the ACL (anon/authenticated EXECUTE — the public Collection tab reads it).
-- anon-exec: unchanged (get_wallet_summary) — CREATE OR REPLACE of an existing fn; ACL preserved.
--
-- Equivalence: md5(output::text) on 7 wallet/collection pairs before vs after (whale TS + All Day, 0x5813…
-- TS/All Day/Pinnacle, 0x10725d… TS, an empty wallet) — see the read-back below.
--
-- Read back after apply (20261209192831, 11:28 AM PT): md5(prosrc) ce84bef1edcd8a940e747488ac8f9bab = this file's body;
-- ACL unchanged ({=X,postgres,anon,authenticated,service_role}); all 7 output hashes IDENTICAL before/after.
-- Cost: 0xbd94cade097e50ac TS 209,142 → 86,459 buffers (7.3 s → ~0.3 s warm); 0x10725d006b1a680e TS 8,406 → 5,865.
--
-- Revert: re-apply the body from 20261117215147's read-back (live LANGUAGE sql body, md5 cc08e0e8…):
-- the query below with $1 → p_wallet, $2 → p_collection_id, as LANGUAGE sql STABLE.
CREATE OR REPLACE FUNCTION public.get_wallet_summary(p_wallet text, p_collection_id uuid DEFAULT '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid)
 RETURNS json
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_out json;
BEGIN
  EXECUTE $q$
  WITH moment_data AS (
    SELECT
      wmc.moment_id,
      wmc.is_locked,
      (wmc.lock_checked_at IS NOT NULL) AS lock_known,
      -- 2026-09-25: fall back to the cache's own FMV like get_wallet_total_fmv
      -- does — Pinnacle resolves 0 rows through edition_fmv_current.
      COALESCE(lf.fmv_usd, wmc.fmv_usd) AS fmv_usd,
      -- 2026-11-10: a price the engine WITHDREW (a current row whose price is NULL) is kept at
      -- the last cached value above and labelled STALE, so it leaves the headline for the
      -- stale line. A moment that never had a price (cached NULL) is not made stale.
      CASE WHEN lf.edition_id IS NOT NULL AND lf.fmv_usd IS NULL AND wmc.fmv_usd IS NOT NULL
           THEN 'STALE'::fmv_confidence
           ELSE COALESCE(lf.confidence, wmc.fmv_confidence) END AS confidence,
      ma.buy_price,
      ma.acquisition_method
    FROM wallet_moments_cache wmc
    LEFT JOIN editions e ON e.external_id = wmc.edition_key AND e.collection_id = $2
    -- 2026-09-06: latest-per-edition lives in edition_fmv_current (202K buffers → index probes)
    LEFT JOIN edition_fmv_current lf ON lf.edition_id = e.id
    LEFT JOIN LATERAL (
      SELECT ma2.buy_price, ma2.acquisition_method
      FROM moment_acquisitions ma2
      WHERE ma2.nft_id = wmc.moment_id AND ma2.wallet = wmc.wallet_address
        -- 2026-11-10: a moment_id is unique only WITHIN a collection (#142/#223) — scope the cost basis
        AND ma2.collection_id = wmc.collection_id
      ORDER BY ma2.created_at DESC LIMIT 1
    ) ma ON true
    WHERE wmc.wallet_address = $1 AND wmc.collection_id = $2
  )
  SELECT json_build_object(
    'total_moments', (SELECT COUNT(*) FROM moment_data),
    'wallet_fmv', (SELECT ROUND(COALESCE(SUM(fmv_usd), 0)::numeric, 2) FROM moment_data),
    'unlocked_fmv', (SELECT ROUND(COALESCE(SUM(CASE WHEN lock_known AND NOT is_locked THEN fmv_usd ELSE 0 END), 0)::numeric, 2) FROM moment_data),
    'locked_fmv', (SELECT ROUND(COALESCE(SUM(CASE WHEN is_locked THEN fmv_usd ELSE 0 END), 0)::numeric, 2) FROM moment_data),
    -- 2026-09-06: the stale split, so the Collection tab can headline total − stale like every other surface
    'stale_fmv', (SELECT ROUND(COALESCE(SUM(CASE WHEN confidence = 'STALE' THEN fmv_usd ELSE 0 END), 0)::numeric, 2) FROM moment_data),
    'stale_count', (SELECT COUNT(*) FROM moment_data WHERE confidence = 'STALE'),
    'stale_locked_fmv', (SELECT ROUND(COALESCE(SUM(CASE WHEN confidence = 'STALE' AND is_locked THEN fmv_usd ELSE 0 END), 0)::numeric, 2) FROM moment_data),
    'stale_unlocked_fmv', (SELECT ROUND(COALESCE(SUM(CASE WHEN confidence = 'STALE' AND lock_known AND NOT is_locked THEN fmv_usd ELSE 0 END), 0)::numeric, 2) FROM moment_data),
    'locked_count', (SELECT COUNT(*) FROM moment_data WHERE is_locked),
    'unlocked_count', (SELECT COUNT(*) FROM moment_data WHERE lock_known AND NOT is_locked),
    'lock_unknown_fmv', (SELECT ROUND(COALESCE(SUM(CASE WHEN NOT lock_known THEN fmv_usd ELSE 0 END), 0)::numeric, 2) FROM moment_data),
    'lock_unknown_count', (SELECT COUNT(*) FROM moment_data WHERE NOT lock_known),
    'cost_basis', (SELECT ROUND(COALESCE(SUM(buy_price), 0)::numeric, 2) FROM moment_data WHERE buy_price IS NOT NULL AND fmv_usd IS NOT NULL AND confidence IS DISTINCT FROM 'STALE'),
    'current_fmv', (SELECT ROUND(COALESCE(SUM(fmv_usd), 0)::numeric, 2) FROM moment_data WHERE buy_price IS NOT NULL AND fmv_usd IS NOT NULL AND confidence IS DISTINCT FROM 'STALE'),
    'pnl', (SELECT ROUND(
      COALESCE(SUM(fmv_usd), 0) - COALESCE(SUM(buy_price), 0), 2
    )::numeric FROM moment_data WHERE buy_price IS NOT NULL AND fmv_usd IS NOT NULL AND confidence IS DISTINCT FROM 'STALE'),
    'moments_with_cost', (SELECT COUNT(*) FROM moment_data WHERE buy_price IS NOT NULL AND fmv_usd IS NOT NULL AND confidence IS DISTINCT FROM 'STALE'),
    'stale_with_cost_count', (SELECT COUNT(*) FROM moment_data WHERE confidence = 'STALE' AND buy_price IS NOT NULL AND fmv_usd IS NOT NULL),
    'acquisition_breakdown', (
      SELECT json_agg(json_build_object(
        'method', acquisition_method, 'count', cnt, 'total_spent', spent
      ) ORDER BY cnt DESC)
      FROM (
        SELECT acquisition_method, COUNT(*) AS cnt, 
          ROUND(SUM(COALESCE(buy_price, 0))::numeric, 2) AS spent
        FROM moment_data
        WHERE acquisition_method IS NOT NULL
        GROUP BY acquisition_method
      ) sub
    )
  )$q$ INTO v_out USING p_wallet, p_collection_id;
  RETURN v_out;
END;
$function$;
