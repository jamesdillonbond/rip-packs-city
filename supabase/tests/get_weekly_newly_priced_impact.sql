-- DB invariant: public.get_weekly_newly_priced_impact — how much of a member's weekly change is editions that
-- had NO PRICE a week ago (2026-12-23: a weekly email read "+61.2 %" for one first-priced 1-of-1). Claims:
--
--   1. An edition counts only on a positive record at BOTH ends: its NEWEST price record in the 8 days before
--      the week began is unpriced, and a priced record arrived inside the week.
--   2. Never counted: priced at the start; unpriced earlier but priced again before the week began; no record
--      before the week (unknown); an unpriced record older than 8 days (stale evidence); a price that arrived
--      after the week ended; no price arriving at all.
--   3. The amount is what the member holds of those editions NOW at the value the estimate carries
--      (wallet_moments_cache.fmv_usd), collection-scoped; a held row with no value adds nothing.
--   4. A wallet saved twice is counted once; another member's holdings are not this member's.
--   5. A missing snapshot row answers NULL (unknown), never a zero; a member with no wallets answers zeros.
--
-- The function DDL below is VERBATIM from the committed migration
-- (supabase/migrations/20261223175438_audit_20261223_weekly_newly_priced_impact.sql).
-- __tests__/db-invariants-drift-guard.test.ts fails CI on drift.
--
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE TABLE public.portfolio_snapshots (owner_key text, snapshot_date date, created_at timestamptz);
CREATE TABLE public.saved_wallets (user_id uuid, wallet_addr text);
CREATE TABLE public.wallet_moments_cache (wallet_address text, collection_id uuid, edition_key text, fmv_usd numeric);
CREATE TABLE public.editions (id uuid PRIMARY KEY, collection_id uuid, external_id text);
CREATE TABLE public.fmv_snapshots (edition_id uuid, fmv_usd numeric, computed_at timestamptz);

CREATE OR REPLACE FUNCTION public.get_weekly_newly_priced_impact(p_owner_key text, p_prior_date date, p_latest_date date)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH win AS (
    SELECT
      (SELECT created_at FROM public.portfolio_snapshots WHERE owner_key = p_owner_key AND snapshot_date = p_prior_date) AS t0,
      (SELECT created_at FROM public.portfolio_snapshots WHERE owner_key = p_owner_key AND snapshot_date = p_latest_date) AS t1
  ),
  wallets AS (
    SELECT array_agg(DISTINCT sw.wallet_addr) AS a
    FROM public.saved_wallets sw
    WHERE sw.user_id::text = p_owner_key
  ),
  cand AS (
    -- editions with an UNPRICED price record in the 8 days before the week began (the unpriced sweep writes
    -- weekly). A few thousand rows, read through idx_fmv_snapshots_unpriced_time; never the member's holdings.
    SELECT DISTINCT fs.edition_id
    FROM public.fmv_snapshots fs
    CROSS JOIN win
    WHERE fs.fmv_usd IS NULL
      AND fs.computed_at <= win.t0
      AND fs.computed_at >  win.t0 - interval '8 days'
  ),
  newly AS (
    SELECT e.collection_id, e.external_id
    FROM cand c
    JOIN public.editions e ON e.id = c.edition_id
    CROSS JOIN win
    -- the edition's NEWEST record at the start of the week must be the unpriced one …
    JOIN LATERAL (
      SELECT fs.fmv_usd
      FROM public.fmv_snapshots fs
      WHERE fs.edition_id = c.edition_id
        AND fs.computed_at <= win.t0
        AND fs.computed_at >  win.t0 - interval '8 days'
      ORDER BY fs.computed_at DESC
      LIMIT 1
    ) at_start ON true
    WHERE at_start.fmv_usd IS NULL
      AND e.external_id IS NOT NULL
      -- … and a price must have ARRIVED inside the week
      AND EXISTS (
        SELECT 1 FROM public.fmv_snapshots f2
        WHERE f2.edition_id = c.edition_id
          AND f2.computed_at >  win.t0
          AND f2.computed_at <= win.t1
          AND f2.fmv_usd > 0)
  ),
  hit AS (
    -- what the member holds of those editions now, at the value the estimate carries (collection-scoped:
    -- an edition_key is unique only within a collection, #142)
    SELECT n.collection_id, n.external_id, count(*) AS moments, sum(wmc.fmv_usd) AS usd
    FROM newly n
    JOIN public.wallet_moments_cache wmc
      ON wmc.collection_id = n.collection_id AND wmc.edition_key = n.external_id
    WHERE wmc.wallet_address = ANY ((SELECT a FROM wallets)::text[])
      AND wmc.fmv_usd IS NOT NULL AND wmc.fmv_usd > 0
    GROUP BY n.collection_id, n.external_id
  )
  SELECT CASE WHEN (SELECT t0 FROM win) IS NULL OR (SELECT t1 FROM win) IS NULL THEN NULL
    ELSE jsonb_build_object(
      'usd',      round(COALESCE((SELECT sum(usd) FROM hit), 0), 2),
      'editions', (SELECT count(*) FROM hit),
      'moments',  COALESCE((SELECT sum(moments) FROM hit), 0))
  END
$function$;

\set ts '''95f28a17-224a-4025-96ad-adf8a4c63bfd'''
\set ad '''dee28451-5d62-409e-a1ad-a83f763ac070'''
\set u '''11111111-1111-4111-8111-111111111111'''
\set v '''22222222-2222-4222-8222-222222222222'''
\set z '''33333333-3333-4333-8333-333333333333'''

-- The week: the prior snapshot row was written 12-13 11:01 PM PT (t0), the latest 12-20 11:01 PM PT (t1).
INSERT INTO public.portfolio_snapshots VALUES
  (:u, '2026-12-14', '2026-12-13 23:01:00-08'), (:u, '2026-12-21', '2026-12-20 23:01:00-08'),
  (:v, '2026-12-14', '2026-12-13 23:01:00-08'), (:v, '2026-12-21', '2026-12-20 23:01:00-08'),
  (:z, '2026-12-14', '2026-12-13 23:01:00-08'), (:z, '2026-12-21', '2026-12-20 23:01:00-08');
-- u saved the same wallet twice (claim 4); v has another wallet; z has none.
INSERT INTO public.saved_wallets VALUES (:u::uuid, '0xu'), (:u::uuid, '0xu'), (:v::uuid, '0xv');
INSERT INTO public.editions VALUES
  ('a0000000-0000-4000-8000-00000000000a', :ts, '1:A'),  -- unpriced at the start, priced in the week  -> COUNTS
  ('a0000000-0000-4000-8000-00000000000b', :ts, '1:B'),  -- priced at the start
  ('a0000000-0000-4000-8000-00000000000c', :ts, '1:C'),  -- unpriced, then priced again BEFORE the week began
  ('a0000000-0000-4000-8000-00000000000d', :ts, '1:D'),  -- no record before the week: unknown
  ('a0000000-0000-4000-8000-00000000000e', :ts, '1:E'),  -- unpriced at the start, and no price ever arrived
  ('a0000000-0000-4000-8000-00000000000f', :ts, '1:F'),  -- its unpriced record is older than 8 days
  ('a0000000-0000-4000-8000-000000000010', :ts, '1:H'),  -- unpriced at the start, priced in the week  -> COUNTS
  ('a0000000-0000-4000-8000-000000000011', :ts, '1:I'),  -- newly priced, but the held row carries no value
  ('a0000000-0000-4000-8000-000000000012', :ts, '1:J');  -- its price arrived AFTER the week ended
INSERT INTO public.fmv_snapshots VALUES
  ('a0000000-0000-4000-8000-00000000000a', NULL,    '2026-12-07 23:17:00-08'), ('a0000000-0000-4000-8000-00000000000a', 3110.80, '2026-12-15 22:35:00-08'),
  ('a0000000-0000-4000-8000-00000000000b', 50,      '2026-12-13 10:00:00-08'), ('a0000000-0000-4000-8000-00000000000b', 55,      '2026-12-18 10:00:00-08'),
  ('a0000000-0000-4000-8000-00000000000c', NULL,    '2026-12-07 23:17:00-08'), ('a0000000-0000-4000-8000-00000000000c', 20,      '2026-12-12 10:00:00-08'),
  ('a0000000-0000-4000-8000-00000000000c', 21,      '2026-12-16 10:00:00-08'),
  ('a0000000-0000-4000-8000-00000000000d', 30,      '2026-12-16 10:00:00-08'),
  ('a0000000-0000-4000-8000-00000000000e', NULL,    '2026-12-07 23:17:00-08'), ('a0000000-0000-4000-8000-00000000000e', NULL,    '2026-12-14 23:17:00-08'),
  ('a0000000-0000-4000-8000-00000000000f', NULL,    '2026-11-20 23:17:00-08'), ('a0000000-0000-4000-8000-00000000000f', 40,      '2026-12-16 10:00:00-08'),
  ('a0000000-0000-4000-8000-000000000010', NULL,    '2026-12-10 09:00:00-08'), ('a0000000-0000-4000-8000-000000000010', 5,       '2026-12-17 10:00:00-08'),
  ('a0000000-0000-4000-8000-000000000011', NULL,    '2026-12-10 09:00:00-08'), ('a0000000-0000-4000-8000-000000000011', 8,       '2026-12-17 10:00:00-08'),
  ('a0000000-0000-4000-8000-000000000012', NULL,    '2026-12-10 09:00:00-08'), ('a0000000-0000-4000-8000-000000000012', 12,      '2026-12-21 10:00:00-08');
INSERT INTO public.wallet_moments_cache VALUES
  ('0xu', :ts, '1:A', 3110.80),
  ('0xu', :ts, '1:B', 50), ('0xu', :ts, '1:B', 55),
  ('0xu', :ts, '1:C', 21),
  ('0xu', :ts, '1:D', 30),
  ('0xu', :ts, '1:E', 9),
  ('0xu', :ts, '1:F', 40),
  ('0xu', :ts, '1:H', 4), ('0xu', :ts, '1:H', 6),
  ('0xu', :ts, '1:I', NULL),
  ('0xu', :ts, '1:J', 12),
  ('0xu', :ad, '1:A', 777),          -- the same key in ANOTHER collection is another edition
  ('0xv', :ts, '1:H', 5);            -- another member's holding

SELECT _assert_eq(public.get_weekly_newly_priced_impact(:u, '2026-12-14', '2026-12-21')::text,
  '{"usd": 3120.80, "moments": 3, "editions": 2}',
  'u: 1:A (3110.80) + 1:H (4 + 6) and nothing else — not B (priced at the start), C (priced before the week), D (no record), E (no price arrived), F (stale record), I (no value held), J (priced after the week), the All Day 1:A, or v''s 1:H');
SELECT _assert_eq(public.get_weekly_newly_priced_impact(:v, '2026-12-14', '2026-12-21')::text,
  '{"usd": 5.00, "moments": 1, "editions": 1}', 'v: their own 1:H only');
SELECT _assert_eq(public.get_weekly_newly_priced_impact(:z, '2026-12-14', '2026-12-21')::text,
  '{"usd": 0.00, "moments": 0, "editions": 0}', 'a member with no saved wallet: a known nothing');
SELECT _assert(public.get_weekly_newly_priced_impact(:u, '2026-12-01', '2026-12-21') IS NULL, 'a missing prior snapshot row is unknown (NULL), never a zero');
SELECT _assert(public.get_weekly_newly_priced_impact(:u, '2026-12-14', '2026-12-22') IS NULL, 'a missing latest snapshot row is unknown (NULL), never a zero');
SELECT _assert(public.get_weekly_newly_priced_impact('no-such-owner', '2026-12-14', '2026-12-21') IS NULL, 'an unknown owner is unknown');

SELECT '✓ get_weekly_newly_priced_impact: all assertions passed' AS result;

ROLLBACK;
