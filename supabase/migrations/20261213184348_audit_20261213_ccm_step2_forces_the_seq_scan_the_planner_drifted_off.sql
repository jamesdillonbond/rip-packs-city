-- 2026-12-13 · rpc-ccm-step2 (jobid 4) was killed at 303 s at 2:35 AM PT 12-13,
-- and cross_collection_ts_set_overlap_mat went 30 h stale (limit 26 h).
--
-- The run-before durations were 10, 60, 40, 41, 114, 107, 64 s, then the 303 s kill.
--
-- MEASURED at a quiet hour (12-13 ~10:40 AM PT), buffers not seconds:
--
--   as shipped (enable_nestloop = off only):
--       Parallel Index Only Scan on idx_wmc_wallet_coll_ek_fmv_tier, Index Cond on
--       collection_id ONLY (a NON-leading column: the index leads on wallet_address),
--       so it walks the whole index, then Merge Join to the 546 cohort wallets.
--       Heap Fetches 1,341,164. Buffers 3,380,664 hit + 133,891 read.
--       Execution Time 109,278 ms, already over a third of the 300 s budget WITH NO
--       CONTENTION.
--   this change (also enable_indexonlyscan/indexscan/bitmapscan = off):
--       Parallel Seq Scan on wallet_moments_cache, Hash Join to the cohort.
--       Buffers 15,488 hit + 286,714 read = 302,202 (11.6x fewer).
--       Execution Time 22,411 ms, mostly COLD reads.
--   (rejected) per-wallet LATERAL into the covering index:
--       1,569,374 buffers, 616,890 heap fetches. Fewer physical reads, but 5x the
--       buffers of the seq scan, and its cost rides on the visibility map below.
--
-- 🚨 WHY THE 08-25 FIX STOPPED HOLDING. That fix turned off nested loops and
-- assumed the planner's remaining choice was the one sequential pass (122,524
-- buffers / 28 s COLD on 08-25). Since then a covering index
-- (wallet_address, collection_id, edition_key) exists, and after an autovacuum
-- (relallvisible = relpages, last at 9:04 AM PT today) the planner prices a FULL
-- index-only walk below the seq scan. But wallet_moments_cache is rewritten all day
-- (87k dead tuples ~1.5 h after that vacuum), so the visibility map is cleared again
-- and the "index-only" walk does 1.3M heap fetches. The plan choice tracks vacuum
-- timing, which matches the wandering 10-114 s nightly durations. The causal link
-- to the 12-13 2:35 AM PT run in particular is INFERRED, not measured: that
-- run's plan was not captured.
--
-- THE CHANGE: three more SET LOCALs beside the existing enable_nestloop one, forcing
-- the sequential pass the 08-25 fix intended. The query text is unchanged, so the
-- output is identical by construction: same rows, same computed_at contract, same
-- pinned assertions. (A 60-wallet slice of the per-wallet variant was set-compared
-- against this query in BOTH directions: 0/0 over 281 sets, with a planted
-- count(*)-for-sum defect caught as 246. That variant is not shipped.)
--
-- anon-exec: unchanged (refresh_cross_collection_cohort_step2) — CREATE OR REPLACE of an existing fn; ACL preserved, verified has_function_privilege anon=false authenticated=false 12-13.
--
-- Revert: re-apply the body from
-- 20260825170000_audit_20260825_ccm_step2_hash_join_the_cohort_that_is_72pct_of_wmc.sql
-- (drop the three added SET LOCAL lines).

CREATE OR REPLACE FUNCTION public.refresh_cross_collection_cohort_step2()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET statement_timeout TO '300s'
AS $function$
DECLARE
  v_set_count int := 0;
  v_started timestamptz := NOW();
BEGIN
  -- The cohort holds a large share of the Top Shot rows in wallet_moments_cache, so
  -- ONE sequential pass is the right shape. Two planner choices beat it on paper and
  -- lose in practice:
  --   * Nested Loop of per-wallet descents: timed out at 300s on every run 08-18..24.
  --   * a FULL index-only walk of idx_wmc_wallet_coll_ek_fmv_tier (collection_id is
  --     not its leading column) chosen right after an autovacuum. wmc's churn clears
  --     the visibility map within hours: 1.34M heap fetches, 3.5M buffers, 109s quiet
  --     (12-13), killed at 303s that night.
  -- Seq scan measured 302,202 buffers / 22s (12-13). Transaction-scoped.
  SET LOCAL enable_nestloop = off;
  SET LOCAL enable_indexonlyscan = off;
  SET LOCAL enable_indexscan = off;
  SET LOCAL enable_bitmapscan = off;

  CREATE TEMP TABLE _ccm_step2_next ON COMMIT DROP AS
  SELECT
    e.set_id,
    MAX(e.set_name) AS set_name,
    COUNT(DISTINCT w.wallet_address) AS cohort_holders,
    COUNT(*) AS moments_in_cohort
  FROM public.cross_collection_cohort_mat c
  JOIN wallet_moments_cache w
    ON w.wallet_address = c.wallet_address
   AND w.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
  JOIN editions e
    ON e.external_id::text = w.edition_key
   AND e.collection_id = w.collection_id
  WHERE e.set_id IS NOT NULL
    AND e.set_name IS NOT NULL
  GROUP BY e.set_id;

  TRUNCATE TABLE public.cross_collection_ts_set_overlap_mat;

  INSERT INTO public.cross_collection_ts_set_overlap_mat (set_id, set_name, cohort_holders, moments_in_cohort, computed_at)
  SELECT set_id, set_name, cohort_holders, moments_in_cohort, v_started
  FROM _ccm_step2_next;

  GET DIAGNOSTICS v_set_count = ROW_COUNT;
  RETURN jsonb_build_object('set_overlap_rows', v_set_count, 'computed_at', v_started);
END;
$function$;
