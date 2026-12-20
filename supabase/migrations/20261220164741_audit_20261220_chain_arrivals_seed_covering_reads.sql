-- audit_20261220_chain_arrivals_seed_covering_reads
--
-- WHY. pg_cron 638 `rpc-chain-arrivals-seed` (daily 3:13 AM PT) hit its 300 s statement
-- timeout on 12-15, 12-17, 12-19 and 12-20; the passing runs between them had climbed to
-- 159–278 s. A kill writes no pipeline_runs row (sentinel `chain-arrivals-seed` silence).
--
-- CAUSE (measured 12-20 ~9 AM PT, 45–55 s capped EXPLAIN ANALYZE). Three reads, each
-- re-run in full every night over 72 saved wallets:
--   1. `bought`: 218,940 buyer rows from the 8 `sales` partitions, a heap fetch per row
--      (the buyer_address indexes carry neither collection_id nor nft_id): > 45 s alone.
--   2. `sold`: 169,684 seller rows, same shape.
--   3. "no pack-pull record": a moment_acquisitions probe by nft_id for EVERY held moment
--      (361,597 probes, 1.4 M buffers, ~19 s of reads cold) — the planner, misestimating
--      w at 1 row, runs it before the cheap already-probed check.
--
-- FIX.
--   a. Covering indexes on `sales`, built CONCURRENTLY per partition via execute_sql on
--      12-20 (all indisvalid): (buyer_address, collection_id) INCLUDE (nft_id) and
--      (seller_address, collection_id) INCLUDE (nft_id, block_height, sold_at). The
--      parent-level CREATE INDEX below ATTACHES those partition indexes (equivalent
--      definition → attach, no rebuild) so future partitions inherit them. 1.07 GB total.
--      `bought` > 45 s → 0.87 s (8.4 k buffers, index-only); `sold` → 9.4 s cold (6.3 k).
--   b. idx_ma_pack_pull_wallet_nft (95 MB, also built CONCURRENTLY 12-20), and the
--      function reads the saved wallets' pack pulls ONCE (`pulled`, 229,759 rows, 0.42 s)
--      and hash-anti-joins. Same rows excluded: `pulled` is the old EXISTS restricted to
--      the wallets in w, and every held / sold row's wallet comes from w.
--   Same rows inserted. Pin: supabase/tests/run_chain_arrival_lane.sql (verbatim block);
--   drift guard re-pointed here.
--
-- anon-exec: unchanged (seed_saved_wallet_chain_arrivals) — CREATE OR REPLACE of an existing fn; ACL preserved (postgres, service_role EXECUTE only), re-verified after apply.
--
-- REVERT: re-apply the body from 20261110165800. The indexes are harmless to keep; to drop,
-- `DROP INDEX public.idx_sales_buyer_coll_cover, public.idx_sales_seller_coll_cover;`
-- (cascades to the partition indexes) and `DROP INDEX CONCURRENTLY public.idx_ma_pack_pull_wallet_nft;`.

SET lock_timeout = '5s';
-- Bound: the parent CREATE INDEX must ATTACH the per-partition indexes (metadata only).
-- If a definition did not match it would BUILD ~1 GB under SHARE lock; this aborts that.
SET statement_timeout = '30s';

CREATE INDEX IF NOT EXISTS idx_sales_buyer_coll_cover
  ON public.sales USING btree (buyer_address, collection_id) INCLUDE (nft_id);
CREATE INDEX IF NOT EXISTS idx_sales_seller_coll_cover
  ON public.sales USING btree (seller_address, collection_id) INCLUDE (nft_id, block_height, sold_at);
CREATE INDEX IF NOT EXISTS idx_ma_pack_pull_wallet_nft
  ON public.moment_acquisitions USING btree (wallet, nft_id, collection_id)
  WHERE (acquisition_method = 'pack_pull'::text);

CREATE OR REPLACE FUNCTION public.seed_saved_wallet_chain_arrivals()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
SET statement_timeout TO '300s'
AS $function$

DECLARE
  v_started timestamptz := clock_timestamp();
  v_ts      constant uuid := '95f28a17-224a-4025-96ad-adf8a4c63bfd';
  v_floor   constant bigint := 65300000;       -- just past the mainnet24 root
  v_hi      bigint := public.flow_height_estimate(now() - interval '15 minutes');
  v_seeded  int := 0; v_wallets int := 0; v_sold int := 0;
BEGIN
  IF v_hi IS NULL OR v_hi <= v_floor THEN
    PERFORM public.log_pipeline_run('chain-arrivals-seed', v_started, 0, 0, 0, false, 'no height estimate for now()',
      'nba_top_shot', NULL, NULL, '{}'::jsonb);
    RETURN jsonb_build_object('ok', false, 'reason', 'no height estimate for now()');
  END IF;

  -- every held Top Shot moment of a saved wallet we cannot already explain:
  -- not a known NFT pack pull, no pack-pull record, not a recorded purchase.
  -- It starts at the FLOOR check (held at the mainnet24 root -> done).
  --
  -- 2026-10-04: two cost changes, same rows inserted. (1) A moment that already
  -- has a probe row is dropped FIRST: the insert is ON CONFLICT DO NOTHING, so it
  -- could never insert (114,140 of 176,313 held moments). (2) "not a recorded
  -- purchase" reads the saved wallets' purchases ONCE by buyer (`bought`) and
  -- hash-anti-joins, instead of probing all eight sales partitions per moment
  -- (2.58 M buffers -> ~62 k). The 10-04 4:13 AM PT run hit its 300 s timeout.
  --
  -- 2026-12-20: "no pack-pull record" reads the saved wallets' Top Shot pack pulls
  -- ONCE by wallet (`pulled`, index-only on idx_ma_pack_pull_wallet_nft) and
  -- hash-anti-joins, instead of probing moment_acquisitions by nft_id for every
  -- held moment (361,597 probes, 1.4 M buffers, ~19 s of reads cold). Same rows
  -- excluded: `pulled` is that EXISTS restricted to the wallets in w, and every held
  -- and sold row's wallet comes from w. Runs failed at 300 s on 12-15/17/19/20.
  WITH w AS (
    SELECT DISTINCT lower(trim(wallet_addr)) AS wallet FROM public.saved_wallets
     WHERE lower(trim(wallet_addr)) ~ '^0x[0-9a-f]{16}$'
  ), bought AS MATERIALIZED (
    SELECT DISTINCT s.buyer_address::text AS wallet, s.nft_id::text AS nft_id
      FROM w
      JOIN public.sales s ON s.buyer_address = w.wallet
     WHERE s.collection_id = v_ts
  ), pulled AS MATERIALIZED (
    SELECT DISTINCT a.wallet, a.nft_id
      FROM w
      JOIN public.moment_acquisitions a ON a.wallet = w.wallet
     WHERE a.acquisition_method = 'pack_pull' AND a.collection_id = v_ts
  ), held AS (
    SELECT w.wallet, m.moment_id::bigint AS nft_id, v_hi AS hi
      FROM w
      JOIN public.wallet_moments_cache m
        ON m.wallet_address = w.wallet AND m.collection_id = v_ts AND m.moment_id ~ '^[0-9]{1,15}$'
     WHERE NOT EXISTS (SELECT 1 FROM public.chain_arrival_probes p
                        WHERE p.wallet = w.wallet AND p.nft_id = m.moment_id::bigint)
       AND NOT EXISTS (SELECT 1 FROM public.pack_open_pulls o WHERE o.collection_id = v_ts AND o.nft_id = m.moment_id)
       AND NOT EXISTS (SELECT 1 FROM pulled pp WHERE pp.wallet = w.wallet AND pp.nft_id = m.moment_id)
       AND NOT EXISTS (SELECT 1 FROM bought b WHERE b.wallet = w.wallet AND b.nft_id = m.moment_id)
  ), sold AS (
    -- 2026-09-30: a moment the wallet SOLD after the floor is traceable too:
    -- it was held just before its first sale, so hi = that height - 100 (the
    -- estimate is within 22 blocks of the real height; 300 of 300 rips,
    -- 2023-26). Only held moments were seeded before, so a pull flipped
    -- between two seeds was never traced. Same exclusions as held.
    SELECT s.seller_address AS wallet, s.nft_id::bigint AS nft_id,
           min(s.block_height) AS bh, min(s.sold_at) AS first_sold
      FROM w
      JOIN public.sales s ON s.seller_address = w.wallet
     WHERE s.collection_id = v_ts AND s.nft_id ~ '^[0-9]{1,15}$' AND s.sold_at > timestamptz '2023-11-09'
     GROUP BY 1, 2
  ), sold_new AS MATERIALIZED (
    -- 2026-11-10: the exclusions run BEFORE the height estimate. It was computed for
    -- every sold group (142,250 over 49 wallets; 44,032 with no block height, ~5 ms a
    -- call) and then all but 11,658 were dropped by the exclusions; the 11-10 3:13 AM PT
    -- run hit the 120 s pg_cron timeout. MATERIALIZED keeps `hi > v_floor` from being
    -- pushed in front of the anti-joins. Same rows inserted.
    SELECT so.wallet, so.nft_id,
           coalesce(so.bh, public.flow_height_estimate(so.first_sold)) - 100 AS hi
      FROM sold so
     WHERE NOT EXISTS (SELECT 1 FROM public.chain_arrival_probes p
                        WHERE p.wallet = so.wallet AND p.nft_id = so.nft_id)
       AND NOT EXISTS (SELECT 1 FROM public.pack_open_pulls o WHERE o.collection_id = v_ts AND o.nft_id = so.nft_id::text)
       AND NOT EXISTS (SELECT 1 FROM pulled pp WHERE pp.wallet = so.wallet AND pp.nft_id = so.nft_id::text)
       AND NOT EXISTS (SELECT 1 FROM bought b WHERE b.wallet = so.wallet AND b.nft_id = so.nft_id::text)
  ), sold_ok AS (
    SELECT sn.wallet, sn.nft_id, sn.hi FROM sold_new sn WHERE sn.hi > v_floor
  ), ids AS (
    SELECT wallet, nft_id, hi, false AS is_sold FROM held
    UNION ALL
    SELECT wallet, nft_id, hi, true FROM sold_ok
  ), ins AS (
    INSERT INTO public.chain_arrival_probes (wallet, nft_id, lo, hi, status)
    SELECT DISTINCT ON (wallet, nft_id) wallet, nft_id, v_floor, hi, 'floor' FROM ids
     ORDER BY wallet, nft_id, is_sold
    ON CONFLICT (wallet, nft_id) DO NOTHING
    RETURNING wallet, hi
  )
  SELECT count(*), count(DISTINCT wallet), count(*) FILTER (WHERE hi <> v_hi) INTO v_seeded, v_wallets, v_sold FROM ins;

  PERFORM public.log_pipeline_run('chain-arrivals-seed', v_started, v_seeded, v_seeded, 0, true, NULL,
    'nba_top_shot', NULL, NULL, jsonb_build_object('seeded', v_seeded, 'sold', v_sold, 'wallets', v_wallets, 'hi', v_hi));
  RETURN jsonb_build_object('ok', true, 'seeded', v_seeded, 'sold', v_sold, 'wallets', v_wallets, 'hi', v_hi);
END;
$function$;
