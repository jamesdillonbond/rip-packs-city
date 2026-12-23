-- audit_20261222_wallet_summary_reads_purchases_as_one_list
--
-- /api/wallet-summary (the Collection tab's tiles) timed out at 20 s five times on 2026-12-22, 3:38-4:49 PM PT, all for
-- one 16,000-moment wallet. 66,000 of its 89,000 blocks, and 6.4 of 7.0 s, were one moment_acquisitions lookup per
-- moment. The wallet's purchases are now one read by (wallet, collection). Function blocks: 89,267 -> 27,182 (that
-- wallet), 157,317 -> 115,438, 221,072 -> 59,461, All Day 49,181 -> 34,730. No new index.
-- Proven before applying: old = new in one statement on 24 of 24 wallet / collection pairs.
-- Applied as replace() on the live prosrc, md5 asserted before and after; this file is the literal body.
-- anon-exec: unchanged (get_wallet_summary) — CREATE OR REPLACE of an existing fn; ACL preserved (public Collection tab).
-- Revert: re-apply get_wallet_summary from 20261209192831.

SET LOCAL lock_timeout = '3s';

DO $assert$ BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.get_wallet_summary(text,uuid)'::regprocedure)
     NOT IN ('ce84bef1edcd8a940e747488ac8f9bab', '67545294073565b7171d12ab15622cbf') THEN
    RAISE EXCEPTION 'get_wallet_summary drifted -- re-read the live body before replacing';
  END IF;
END $assert$;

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
    -- 2026-12-22: the wallet's purchases are read as ONE list, not looked up once per moment (66,000 of 89,000 blocks
    -- and nearly all of the wait on a 16,000-moment wallet; the rows sit together on disk by wallet).
    LEFT JOIN (
      SELECT DISTINCT ON (ma2.nft_id) ma2.nft_id, ma2.buy_price, ma2.acquisition_method
      FROM moment_acquisitions ma2
      -- 2026-11-10: a moment_id is unique only WITHIN a collection (#142/#223) — scope the cost basis
      WHERE ma2.wallet = $1 AND ma2.collection_id = $2
      ORDER BY ma2.nft_id, ma2.created_at DESC
    ) ma ON ma.nft_id = wmc.moment_id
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
