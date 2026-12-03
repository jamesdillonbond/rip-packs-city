-- audit_20261203_wallet_hold_time_buckets
--
-- WHY (2026-12-02 ~6:30 PM PT, Cowork cloud autonomous pass; signed-in Chrome QA of the dashboard's
-- "My offers" link → /nba-top-shot/analytics?tab=portfolio):
-- /api/wallet-hold-time paged moment_acquisitions 1,000 rows at a time (ORDER BY id, OFFSET), up to 50
-- sequential reads, only to count the wallet's acquisitions into five hold-time buckets. On the founder
-- wallet (16,199 rows) that was 17 sorted reads and it hit the 8 s read bound at 6:20 PM PT 12-02 — and
-- the route then rethrew the error as a plain Error, so a timeout answered 500 "internal" instead of a
-- retryable 503. The same count as one aggregate: 18 ms, 686 buffers (idx_ma_wallet_collection).
--
-- Buckets are the route's own: days = floor((now - acquired_date) / 1 day), clamped at 0;
-- 0-30d (<30), 30-90d (<90), 90-180d (<180), 180-365d (<365), 365d+. width_bucket over
-- {30,90,180,365} returns 0..4 for exactly those ranges. Rows with acquired_date NULL are excluded,
-- as before. The old loop stopped at 50 pages (50,000 rows); the aggregate has no cap.
--
-- anon-exec: revoked (get_wallet_hold_time_buckets) — new function; REVOKE FROM PUBLIC, anon, authenticated below; the route reads it as service_role.
--
-- REVERT: DROP FUNCTION public.get_wallet_hold_time_buckets(text, uuid); and git revert the route change
-- ("wallet-hold-time: one aggregate …").

CREATE OR REPLACE FUNCTION public.get_wallet_hold_time_buckets(p_wallet text, p_collection_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH b AS (
    SELECT width_bucket(
             greatest(0, floor(extract(epoch FROM (now() - a.acquired_date)) / 86400)),
             ARRAY[30, 90, 180, 365]::numeric[]
           ) AS k
    FROM public.moment_acquisitions a
    WHERE a.wallet = p_wallet
      AND a.collection_id = p_collection_id
      AND a.acquired_date IS NOT NULL
      AND isfinite(a.acquired_date)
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

REVOKE EXECUTE ON FUNCTION public.get_wallet_hold_time_buckets(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_wallet_hold_time_buckets(text, uuid) TO service_role;
