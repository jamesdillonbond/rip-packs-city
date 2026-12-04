-- DB invariant: public.get_wallet_hold_time_buckets — counts a wallet's dated acquisitions in one
-- collection into the five hold-time buckets /api/wallet-hold-time shows (2026-12-02; replaced a
-- 50-page offset loop in the route). Claims:
--   R1. each bucket counts exactly its range: <30, 30-89, 90-179, 180-364, 365+ days;
--   R2. edges are lower-inclusive (30 → 30-90d, 365 → 365d+);
--   R3. a future acquired_date clamps to 0 days (0-30d, never negative);
--   R4. NULL acquired_date rows are excluded from every count, total included;
--   R5. only the given wallet AND collection count (a moment_id is unique only within a collection);
--   R6. only Moments the wallet HOLDS now count (a wallet_moments_cache row, same collection), once
--       each, dated by their LATEST acquisition — a sold Moment and a re-buy's older row are not
--       "moments tracked" (2026-12-03: one wallet holding 17 read "21,803 moments tracked").
--
-- The function DDL below is a VERBATIM copy of the committed migration
-- (supabase/migrations/20261204002539_audit_20261203_wallet_hold_time_buckets_held_moments_only.sql); __tests__/db-invariants-drift-guard.test.ts fails CI if this copy drifts.
--
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE TABLE moment_acquisitions (wallet text, collection_id uuid, nft_id text, acquired_date timestamptz);
CREATE TABLE wallet_moments_cache (wallet_address text, collection_id uuid, moment_id text);

-- >>> BEGIN verbatim get_wallet_hold_time_buckets (keep byte-identical to the migration) >>>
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
-- <<< END verbatim <<<

INSERT INTO moment_acquisitions VALUES
  ('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd', 'm1', now() - interval '10 days'),
  ('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd', 'm2', now() - interval '30 days'),
  ('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd', 'm3', now() - interval '120 days'),
  ('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd', 'm4', now() - interval '300 days'),
  ('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd', 'm5', now() - interval '365 days'),
  ('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd', 'm6', now() - interval '900 days'),
  ('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd', 'm7', now() + interval '5 days'),
  ('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd', 'm8', NULL),
  ('0xa', 'dee28451-5d62-409e-a1ad-a83f763ac070', 'm9', now() - interval '10 days'),
  ('0xb', '95f28a17-224a-4025-96ad-adf8a4c63bfd', 'm1', now() - interval '10 days'),
  -- R6: m10 was sold (no cache row); m11 bought 500 d ago, sold, re-bought 50 d ago → one Moment, 30-90d.
  ('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd', 'm10', now() - interval '10 days'),
  ('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd', 'm11', now() - interval '500 days'),
  ('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd', 'm11', now() - interval '50 days');

INSERT INTO wallet_moments_cache VALUES
  ('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd', 'm1'), ('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd', 'm2'),
  ('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd', 'm3'), ('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd', 'm4'),
  ('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd', 'm5'), ('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd', 'm6'),
  ('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd', 'm7'), ('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd', 'm8'),
  ('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd', 'm11'),
  -- m9 is held in All Day, not Top Shot: the Top Shot row for 0xa must not count it (R5).
  ('0xa', 'dee28451-5d62-409e-a1ad-a83f763ac070', 'm9'),
  ('0xb', '95f28a17-224a-4025-96ad-adf8a4c63bfd', 'm1');

SELECT _assert_eq(public.get_wallet_hold_time_buckets('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd')::text,
  '{"b365": 2, "b0_30": 2, "total": 8, "b30_90": 2, "b90_180": 1, "b180_365": 1}',
  'R1-R6: 10d + future (0-30d), 30d + m11 re-buy at 50d (30-90d), 120d, 300d, 365d + 900d (365d+); NULL, sold m10, m11''s older row, the All Day row and wallet 0xb excluded');
SELECT _assert_eq(public.get_wallet_hold_time_buckets('0xnone', '95f28a17-224a-4025-96ad-adf8a4c63bfd')::text,
  '{"b365": 0, "b0_30": 0, "total": 0, "b30_90": 0, "b90_180": 0, "b180_365": 0}',
  'a wallet with no rows reads zeros (a real empty answer, the route renders it)');

ROLLBACK;
