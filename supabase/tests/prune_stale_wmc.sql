-- DB invariant: public.prune_stale_wmc — the WEEKLY DELETE (pg_cron
-- `20 10 * * 0`) against wallet_moments_cache, the ~2.2M-row portfolio store
-- that ~34 DB functions sum for a collector's FMV total.
--
-- Every failure mode here is silent data loss, not an error:
--   1. the 14-day bound appears TWICE, and the copy INSIDE the per-wallet DELETE
--      is the load-bearing one — without it, a wallet that qualifies on any one
--      stale row loses its ENTIRE cache, including moments seen minutes ago;
--   2. an ACTIVE seeded wallet is never pruned, however stale — these back the
--      public leaderboards and analytics;
--   3. an INACTIVE seeded wallet is NOT exempt, so the exemption cannot be
--      widened to "is it in seeded_wallets" without changing behaviour;
--   4. a collector's SAVED wallet is never pruned (#227, 2026-11-02): a
--      skip-cached walk does not refresh last_seen_at, so the prune deleted
--      moments the collector still held and the portfolio snapshot summed the hole.
--   5. a stale CANDY row is deleted only on proof the card is gone (2026-12-06): its
--      census collection's last CLEAN walk began more than 3 days after the row was
--      last seen (the touch re-stamps at 3 days), or, for a row no walked collection
--      owns, every census collection has finished a walk since. A dark provider
--      (Helius 429 from 12-04) otherwise ages every Candy row into this delete.
--
-- The per-wallet LOOP is also a correctness requirement rather than a style
-- choice: a single set-based DELETE spanning >3 distinct wallets is blocked at
-- runtime by rpc_guard_block_destructive on this table.
--
-- The function DDL below is VERBATIM from the committed migration
-- (supabase/migrations/20261206170423_audit_20261206_prune_stale_wmc_candy_needs_proof.sql),
-- whose body was verified byte-identical to live prod via prosrc md5 on
-- 2026-08-15. __tests__/db-invariants-drift-guard.test.ts fails CI on drift.
--
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE TABLE public.wallet_moments_cache (
  id             bigserial primary key,
  wallet_address text,
  moment_id      text,
  last_seen_at   timestamptz,
  collection_id  uuid,
  edition_key    text
);

CREATE TABLE public.candy_collections (
  address                           text primary key,
  kind                              text not null,
  census                            boolean not null,
  set_id                            uuid,
  edition_prefix                    text,
  last_census_at                    timestamptz,
  last_census_clean_walk_started_at timestamptz
);

CREATE TABLE public.seeded_wallets (
  wallet_address text,
  is_active      boolean
);

CREATE TABLE public.saved_wallets (
  user_id     uuid,
  wallet_addr text
);

-- The real function calls log_pipeline_run(); stub it so the test stays
-- self-contained on a vanilla Postgres. Named arguments must match the live
-- 11-arg signature for the call to resolve — a wrong argument NAME is exactly
-- the failure that made /api/cron/stale-fmv-monitor write zero rows forever.
CREATE TABLE public._pipeline_runs_log (pipeline text, rows_written int, extra jsonb);
CREATE OR REPLACE FUNCTION public.log_pipeline_run(
  p_pipeline text,
  p_started_at timestamptz DEFAULT NULL,
  p_rows_found int DEFAULT NULL,
  p_rows_written int DEFAULT NULL,
  p_rows_skipped int DEFAULT NULL,
  p_ok boolean DEFAULT true,
  p_error text DEFAULT NULL,
  p_collection_slug text DEFAULT NULL,
  p_cursor_before text DEFAULT NULL,
  p_cursor_after text DEFAULT NULL,
  p_extra jsonb DEFAULT NULL
) RETURNS void LANGUAGE plpgsql AS $stub$
BEGIN
  INSERT INTO public._pipeline_runs_log VALUES (p_pipeline, p_rows_written, p_extra);
END $stub$;

-- >>> BEGIN verbatim prune_stale_wmc (byte-identical to the migration/prod) >>>
CREATE OR REPLACE FUNCTION public.prune_stale_wmc()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET statement_timeout TO '600s'
AS $function$
DECLARE
  v_started timestamptz := clock_timestamp();
  v_stale_cache_deleted integer := 0;
  v_wallets_pruned integer := 0;
  v_wallet text;
  v_chunk integer;
  v_candy constant uuid := '209ade70-32c5-4470-bc7c-4793d660f713';
  v_candy_prefixes text[];
  v_candy_floors timestamptz[];
  v_candy_other_floor timestamptz;
BEGIN
  -- Belt-and-suspenders: robust even if invoked by a role with a tighter default
  -- (service_role 30s); cron_heavy already defaults to 600s.
  PERFORM set_config('statement_timeout', '600000', true);

  -- 2026-12-06: a stale Candy row is deleted only on PROOF the card is gone. Candy holdings are
  -- refreshed by the collections census (candy_touch_wmc_seen re-stamps a card it sees once its
  -- last_seen_at is over 3 days old), so a census that cannot read its provider (Helius DAS
  -- `429 max usage reached` since 12-04) leaves every Candy row ageing exactly as if it had been
  -- sold, and 14 days later this sweep would delete them all. Fails OPEN:
  --   * a row in a collection the census walks: only if it was last seen more than 3 days before
  --     that collection's last CLEAN walk began (the walk saw every card it holds; a card it saw
  --     would carry a later stamp). No clean walk on record -> never;
  --   * any other Candy row (the registry sets, keys no census collection owns): only if it was
  --     last seen more than 3 days before the moment EVERY census collection had last finished a
  --     walk. Any census collection never walked -> never;
  --   * two census collections sharing a prefix: the one with the OLDEST clean walk decides (NULL first).
  -- In a healthy week both floors sit within a few days of now, so the 14-day bound decides as
  -- before; while the provider is dark they freeze, and the sweep spares Candy. The floors are
  -- read ONCE and hash-joined: a per-row lookup over ~1.4M Candy rows did not finish in 60 s.
  SELECT array_agg(f.edition_prefix ORDER BY f.edition_prefix), array_agg(f.floor ORDER BY f.edition_prefix)
    INTO v_candy_prefixes, v_candy_floors
    FROM (
      SELECT DISTINCT ON (c.edition_prefix) c.edition_prefix,
             c.last_census_clean_walk_started_at - interval '3 days' AS floor
        FROM public.candy_collections c
       WHERE c.kind <> 'test' AND c.census = false AND c.set_id IS NOT NULL AND c.edition_prefix IS NOT NULL
       ORDER BY c.edition_prefix, c.last_census_clean_walk_started_at ASC NULLS FIRST
    ) f;
  SELECT CASE WHEN count(*) > 0 AND count(*) FILTER (WHERE c.last_census_at IS NULL) = 0
              THEN min(c.last_census_at) - interval '3 days' END
    INTO v_candy_other_floor
    FROM public.candy_collections c
   WHERE c.kind <> 'test' AND c.census = false AND c.set_id IS NOT NULL AND c.edition_prefix IS NOT NULL;

  FOR v_wallet IN
    SELECT DISTINCT w.wallet_address
    FROM public.wallet_moments_cache w
    LEFT JOIN unnest(v_candy_prefixes, v_candy_floors) AS f(edition_prefix, floor)
      ON w.collection_id = v_candy
     AND f.edition_prefix = regexp_replace(w.edition_key, ':[^:]*$', '')
    WHERE w.last_seen_at < now() - interval '14 days'
      AND NOT EXISTS (
        SELECT 1 FROM seeded_wallets sw
        WHERE sw.wallet_address = w.wallet_address
          AND sw.is_active = true
      )
      -- 2026-11-02 (#227): a collector's SAVED wallet is never pruned either. A
      -- skip-cached walk does not refresh last_seen_at on rows it already holds,
      -- so 14 days after a moment was first cached this sweep deleted it while it
      -- was still held, and the portfolio snapshot read the hole (356 of 3,164).
      -- Sold moments on a saved wallet are retired by the walk's delete-not-seen.
      AND NOT EXISTS (
        SELECT 1 FROM saved_wallets sv
        WHERE sv.wallet_addr = w.wallet_address
      )
      AND (w.collection_id IS DISTINCT FROM v_candy
           OR w.last_seen_at < CASE WHEN f.edition_prefix IS NOT NULL THEN f.floor ELSE v_candy_other_floor END)
  LOOP
    DELETE FROM public.wallet_moments_cache d
    WHERE d.id IN (
      SELECT w.id
        FROM public.wallet_moments_cache w
        LEFT JOIN unnest(v_candy_prefixes, v_candy_floors) AS f(edition_prefix, floor)
          ON w.collection_id = v_candy
         AND f.edition_prefix = regexp_replace(w.edition_key, ':[^:]*$', '')
       WHERE w.wallet_address = v_wallet
         AND w.last_seen_at < now() - interval '14 days'
         AND (w.collection_id IS DISTINCT FROM v_candy
              OR w.last_seen_at < CASE WHEN f.edition_prefix IS NOT NULL THEN f.floor ELSE v_candy_other_floor END)
    );
    GET DIAGNOSTICS v_chunk = ROW_COUNT;
    v_stale_cache_deleted := v_stale_cache_deleted + v_chunk;
    IF v_chunk > 0 THEN
      v_wallets_pruned := v_wallets_pruned + 1;
    END IF;
  END LOOP;

  PERFORM public.log_pipeline_run(
    p_pipeline := 'weekly-wmc-prune',
    p_started_at := v_started,
    p_rows_written := v_stale_cache_deleted,
    p_extra := jsonb_build_object(
      'stale_cache_deleted', v_stale_cache_deleted,
      'wallets_pruned',      v_wallets_pruned,
      'candy_other_floor',   v_candy_other_floor,
      'candy_collections_without_clean_walk',
        (SELECT count(*) FROM unnest(v_candy_floors) AS x(floor) WHERE x.floor IS NULL)
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'stale_cache_deleted', v_stale_cache_deleted,
    'wallets_pruned',      v_wallets_pruned,
    'candy_other_floor',   v_candy_other_floor,
    'duration_ms', (EXTRACT(EPOCH FROM (clock_timestamp() - v_started)) * 1000)::integer
  );
END;
$function$;
-- <<< END verbatim prune_stale_wmc <<<

INSERT INTO public.seeded_wallets (wallet_address, is_active) VALUES
  ('0xSEEDED_ACTIVE',   true),
  ('0xSEEDED_INACTIVE', false);

INSERT INTO public.saved_wallets (user_id, wallet_addr) VALUES
  ('00000000-0000-0000-0000-000000000001', '0xsaved');

INSERT INTO public.wallet_moments_cache (wallet_address, moment_id, last_seen_at) VALUES
  -- ⚠ THE CASE THE INNER 14-DAY BOUND EXISTS FOR: one stale row makes this
  -- wallet a candidate, but its two FRESH rows must survive the delete.
  ('0xMIXED',           'm1', now() - interval '30 days'),
  ('0xMIXED',           'm2', now() - interval '1 day'),
  ('0xMIXED',           'm3', now()),
  -- Entirely stale, not seeded → fully pruned.
  ('0xCOLD',            'm4', now() - interval '90 days'),
  ('0xCOLD',            'm5', now() - interval '20 days'),
  -- Entirely fresh → never a candidate.
  ('0xWARM',            'm6', now() - interval '2 days'),
  -- Stale but ACTIVE seeded → exempt.
  ('0xSEEDED_ACTIVE',   'm7', now() - interval '200 days'),
  -- Stale and INACTIVE seeded → NOT exempt.
  ('0xSEEDED_INACTIVE', 'm8', now() - interval '200 days'),
  -- Stale but a collector's SAVED wallet → exempt (#227).
  ('0xsaved',           'm9', now() - interval '30 days');

SELECT _assert_eq((public.prune_stale_wmc() ->> 'stale_cache_deleted'), '4',
  'deletes only the stale rows: 1 from MIXED, 2 from COLD, 1 from the INACTIVE seed');
SELECT _assert_eq((SELECT count(*)::text FROM public.wallet_moments_cache), '5',
  'five rows survive');

-- ── The saved-wallet exemption (#227) ──────────────────────────────────────
SELECT _assert(
  EXISTS (SELECT 1 FROM public.wallet_moments_cache WHERE wallet_address='0xsaved'),
  'a collector''s SAVED wallet is never pruned: a skip-cached walk leaves last_seen_at stale on moments still held');

-- ── The inner bound: a candidate wallet keeps its FRESH rows ───────────────
-- Removing the second `last_seen_at < …` predicate would delete all three MIXED
-- rows and still return a plausible number — this is the assertion that catches
-- it, and the only one that distinguishes the two implementations.
SELECT _assert_eq(
  (SELECT count(*)::text FROM public.wallet_moments_cache WHERE wallet_address='0xMIXED'),
  '2',
  'a wallet pruned for ONE stale row keeps every row inside the 14-day window');
SELECT _assert(
  NOT EXISTS (SELECT 1 FROM public.wallet_moments_cache
               WHERE wallet_address='0xMIXED' AND moment_id='m1'),
  'the stale row itself is gone');

-- ── The seeded exemption, in BOTH directions ───────────────────────────────
SELECT _assert(
  EXISTS (SELECT 1 FROM public.wallet_moments_cache WHERE wallet_address='0xSEEDED_ACTIVE'),
  'an ACTIVE seeded wallet is never pruned, however stale');
SELECT _assert(
  NOT EXISTS (SELECT 1 FROM public.wallet_moments_cache WHERE wallet_address='0xSEEDED_INACTIVE'),
  'an INACTIVE seeded wallet is NOT exempt — the exemption is is_active, not membership');

-- ── Untouched wallets ──────────────────────────────────────────────────────
SELECT _assert_eq(
  (SELECT count(*)::text FROM public.wallet_moments_cache WHERE wallet_address='0xWARM'), '1',
  'a wholly-fresh wallet is never a candidate');
SELECT _assert(
  NOT EXISTS (SELECT 1 FROM public.wallet_moments_cache WHERE wallet_address='0xCOLD'),
  'a wholly-stale unseeded wallet is fully pruned');

-- ── wallets_pruned counts WALLETS, not rows ────────────────────────────────
-- It is the operator-facing number in the pipeline_runs row, so conflating the
-- two would misreport blast radius on the one sweep that has real blast radius.
SELECT _assert_eq(
  (SELECT extra ->> 'wallets_pruned' FROM public._pipeline_runs_log), '3',
  'three distinct wallets contributed deletions (MIXED, COLD, INACTIVE seed)');
SELECT _assert_eq(
  (SELECT rows_written::text FROM public._pipeline_runs_log), '4',
  'the logged rows_written is the ROW count, not the wallet count');
SELECT _assert_eq(
  (SELECT pipeline FROM public._pipeline_runs_log), 'weekly-wmc-prune',
  'the sweep logs under its own pipeline name so a silent week is detectable');

-- ── Idempotent ─────────────────────────────────────────────────────────────
SELECT _assert_eq((public.prune_stale_wmc() ->> 'stale_cache_deleted'), '0',
  're-running immediately deletes nothing');
SELECT _assert_eq((public.prune_stale_wmc() ->> 'wallets_pruned'), '0',
  'and reports zero wallets pruned rather than re-counting candidates');

-- ── Candy: a stale row is deleted only on PROOF the card is gone (2026-12-06) ──
-- The census re-stamps a card it sees once the stamp is over 3 days old, so a dark
-- census (Helius 429, 12-04 on) ages every Candy row as if it were sold.
INSERT INTO public.candy_collections (address, kind, census, set_id, edition_prefix, last_census_at, last_census_clean_walk_started_at) VALUES
  ('A', 'mlb',  false, gen_random_uuid(), 'c:walked',   now() - interval '1 day',   now() - interval '1 day'),
  ('B', 'mlb',  false, gen_random_uuid(), 'c:dark',     now() - interval '17 days', now() - interval '17 days'),
  ('C', 'mlb',  false, gen_random_uuid(), 'c:unclean',  now() - interval '1 day',   NULL),
  ('R', 'mlb',  true,  gen_random_uuid(), 'asg26',      NULL,                       NULL),
  ('T', 'test', false, gen_random_uuid(), 'c:testkind', NULL,                       NULL);
-- Other-row floor = min(last_census_at over A, B, C) - 3 days = now - 20 days.

INSERT INTO public.wallet_moments_cache (wallet_address, moment_id, last_seen_at, collection_id, edition_key) VALUES
  ('0xCANDY',    'c1', now() - interval '20 days', '209ade70-32c5-4470-bc7c-4793d660f713', 'c:walked:a'),    -- unseen by a clean walk 1 day ago -> gone
  ('0xCANDY',    'c2', now() - interval '5 days',  '209ade70-32c5-4470-bc7c-4793d660f713', 'c:walked:b'),    -- inside 14 days -> kept
  ('0xCANDY',    'c3', now() - interval '18 days', '209ade70-32c5-4470-bc7c-4793d660f713', 'c:dark:a'),      -- last clean walk 17 days ago -> no proof -> kept
  ('0xCANDY',    'c4', now() - interval '30 days', '209ade70-32c5-4470-bc7c-4793d660f713', 'c:unclean:a'),   -- no clean walk on record -> kept
  ('0xCANDY',    'c5', now() - interval '18 days', '209ade70-32c5-4470-bc7c-4793d660f713', 'asg26:a'),       -- registry set: other floor now-20d -> kept
  ('0xCANDY',    'c6', now() - interval '25 days', '209ade70-32c5-4470-bc7c-4793d660f713', 'c:nobody:a'),    -- no census collection: other floor -> gone
  ('0xCANDY',    'c7', now() - interval '30 days', '209ade70-32c5-4470-bc7c-4793d660f713', 'c:testkind:a'),  -- test-kind collection is not walked: other floor -> gone
  ('0xNONCANDY', 'n1', now() - interval '18 days', '95f28a17-224a-4025-96ad-adf8a4c63bfd', 'c:dark:a');      -- not Candy: the 14-day rule alone -> gone

SELECT _assert_eq((public.prune_stale_wmc() ->> 'stale_cache_deleted'), '4',
  'Candy: deletes c1, c6, c7 and the non-Candy row; spares every row without proof');
SELECT _assert_eq(
  (SELECT string_agg(moment_id, ',' ORDER BY moment_id) FROM public.wallet_moments_cache WHERE wallet_address = '0xCANDY'),
  'c2,c3,c4,c5',
  'a dark collection, an unclean walk and the registry set under a frozen floor all keep their rows');
SELECT _assert(
  NOT EXISTS (SELECT 1 FROM public.wallet_moments_cache WHERE wallet_address = '0xNONCANDY'),
  'the Candy proof gates Candy rows only: another collection with a Candy-shaped key prunes on 14 days');

-- Positive control: B finishes a clean walk now. c3 (18 days, unseen) is now provably gone,
-- and the other floor moves to now - 4 days, so c5 goes too. C still has no clean walk.
UPDATE public.candy_collections SET last_census_at = now(), last_census_clean_walk_started_at = now() WHERE address = 'B';
SELECT _assert_eq((public.prune_stale_wmc() ->> 'stale_cache_deleted'), '2',
  'once every census collection has walked again, the rows it did not see are pruned');
SELECT _assert_eq(
  (SELECT string_agg(moment_id, ',' ORDER BY moment_id) FROM public.wallet_moments_cache WHERE wallet_address = '0xCANDY'),
  'c2,c4',
  'c4 stays: its collection has no clean walk on record');

-- A census collection never walked at all freezes the other floor (NULL), whatever the rest say.
INSERT INTO public.candy_collections (address, kind, census, set_id, edition_prefix, last_census_at, last_census_clean_walk_started_at)
  VALUES ('N', 'mlb', false, gen_random_uuid(), 'c:never', NULL, NULL);
INSERT INTO public.wallet_moments_cache (wallet_address, moment_id, last_seen_at, collection_id, edition_key)
  VALUES ('0xCANDY', 'c8', now() - interval '60 days', '209ade70-32c5-4470-bc7c-4793d660f713', 'c:nobody:b');
SELECT _assert_eq((public.prune_stale_wmc() ->> 'stale_cache_deleted'), '0',
  'one census collection with no completed walk -> no Candy row outside a walked collection is pruned');
SELECT _assert((SELECT extra ? 'candy_other_floor' FROM public._pipeline_runs_log ORDER BY ctid DESC LIMIT 1),
  'the run records the floor it used');

SELECT '✓ prune_stale_wmc invariants pass' AS result;
ROLLBACK;
