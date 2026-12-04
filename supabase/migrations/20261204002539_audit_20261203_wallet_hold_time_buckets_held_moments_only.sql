-- audit_20261203_wallet_hold_time_buckets_held_moments_only
--
-- get_wallet_hold_time_buckets counted every dated moment_acquisitions ROW for the wallet — Moments
-- since sold, and every re-buy — under a card that says "{total} moments tracked". Measured 2026-12-03
-- on the six largest Top Shot wallets: one holding 17 Moments read 21,803; one holding 452 read 19,050;
-- the dashboard wallet read 16,199 against a 15,929-Moment header.
--
-- Now: only Moments the wallet holds (a wallet_moments_cache row, same collection), once each, dated by
-- their LATEST acquisition. Both sides MATERIALIZED so the plan is two range scans + a hash join: the
-- unmaterialized EXISTS form picked 43k per-Moment probes on idx_moment_acquisitions_nft_id — 222k
-- buffers, 8.1 s cold on the 55k-row wallet (the route's bound is 8 s); this shape read 53k / 0.36 s.
-- Totals after: 43,728 / 35,967 / 2,062 / 25,211 / 15 / 399, each <= that wallet's held count.
--
-- anon-exec: unchanged (get_wallet_hold_time_buckets) — CREATE OR REPLACE of an existing fn, same signature; ACL preserved, verified has_function_privilege anon=false, authenticated=false.
-- Revert: re-apply the body in supabase/migrations/20261203022119_audit_20261203_wallet_hold_time_buckets.sql.

CREATE OR REPLACE FUNCTION public.get_wallet_hold_time_buckets(p_wallet text, p_collection_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH a AS MATERIALIZED (
    SELECT ma.nft_id, ma.acquired_date
    FROM public.moment_acquisitions ma
    WHERE ma.wallet = p_wallet
      AND ma.collection_id = p_collection_id
      AND ma.acquired_date IS NOT NULL
      AND isfinite(ma.acquired_date)
  ),
  w AS MATERIALIZED (
    SELECT c.moment_id
    FROM public.wallet_moments_cache c
    WHERE c.wallet_address = p_wallet
      AND c.collection_id = p_collection_id
  ),
  held AS (
    SELECT a.nft_id, max(a.acquired_date) AS acquired_date
    FROM a JOIN w ON w.moment_id = a.nft_id
    GROUP BY a.nft_id
  ),
  b AS (
    SELECT width_bucket(
             greatest(0, floor(extract(epoch FROM (now() - h.acquired_date)) / 86400)),
             ARRAY[30, 90, 180, 365]::numeric[]
           ) AS k
    FROM held h
  )
  SELECT jsonb_build_object(
    'total',    (SELECT count(*) FROM b),
    'b0_30',    (SELECT count(*) FROM b WHERE k = 0),
    'b30_90',   (SELECT count(*) FROM b WHERE k = 1),
    'b90_180',  (SELECT count(*) FROM b WHERE k = 2),
    'b180_365', (SELECT count(*) FROM b WHERE k = 3),
    'b365',     (SELECT count(*) FROM b WHERE k = 4)
  );
$function$;
