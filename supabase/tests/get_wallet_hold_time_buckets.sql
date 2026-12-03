-- DB invariant: public.get_wallet_hold_time_buckets — counts a wallet's dated acquisitions in one
-- collection into the five hold-time buckets /api/wallet-hold-time shows (2026-12-02; replaced a
-- 50-page offset loop in the route). Claims:
--   R1. each bucket counts exactly its range: <30, 30-89, 90-179, 180-364, 365+ days;
--   R2. edges are lower-inclusive (30 → 30-90d, 365 → 365d+);
--   R3. a future acquired_date clamps to 0 days (0-30d, never negative);
--   R4. NULL acquired_date rows are excluded from every count, total included;
--   R5. only the given wallet AND collection count (a moment_id is unique only within a collection).
--
-- The function DDL below is a VERBATIM copy of the committed migration
-- (supabase/migrations/20261203022119_audit_20261203_wallet_hold_time_buckets.sql); __tests__/db-invariants-drift-guard.test.ts fails CI if this copy drifts.
--
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE TABLE moment_acquisitions (wallet text, collection_id uuid, acquired_date timestamptz);

-- >>> BEGIN verbatim get_wallet_hold_time_buckets (keep byte-identical to the migration) >>>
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
-- <<< END verbatim <<<

INSERT INTO moment_acquisitions VALUES
  ('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd', now() - interval '10 days'),
  ('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd', now() - interval '30 days'),
  ('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd', now() - interval '120 days'),
  ('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd', now() - interval '300 days'),
  ('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd', now() - interval '365 days'),
  ('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd', now() - interval '900 days'),
  ('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd', now() + interval '5 days'),
  ('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd', NULL),
  ('0xa', 'dee28451-5d62-409e-a1ad-a83f763ac070', now() - interval '10 days'),
  ('0xb', '95f28a17-224a-4025-96ad-adf8a4c63bfd', now() - interval '10 days');

SELECT _assert_eq(public.get_wallet_hold_time_buckets('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd')::text,
  '{"b365": 2, "b0_30": 2, "total": 7, "b30_90": 1, "b90_180": 1, "b180_365": 1}',
  'R1-R5: 10d + future (0-30d), 30d (30-90d), 120d, 300d, 365d + 900d (365d+); NULL, the All Day row and wallet 0xb excluded');
SELECT _assert_eq(public.get_wallet_hold_time_buckets('0xnone', '95f28a17-224a-4025-96ad-adf8a4c63bfd')::text,
  '{"b365": 0, "b0_30": 0, "total": 0, "b30_90": 0, "b90_180": 0, "b180_365": 0}',
  'a wallet with no rows reads zeros (a real empty answer, the route renders it)');

ROLLBACK;
