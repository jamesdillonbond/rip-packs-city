-- DB invariant: public.prune_stale_wmc — the DAILY DELETE (pg_cron
-- `54 13 * * *` since 2026-12-13; weekly `20 10 * * 0` before) against wallet_moments_cache, the ~2.2M-row portfolio store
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
--   6. a run that runs out of time STOPS before the next wallet and keeps what it deleted
--      (2026-12-13): Sun 12-13 2:20 AM PT the 600 s kill rolled back ~960k deletes and wrote no
--      run row. The stop names how many candidate wallets it did not reach.
--   7. a stop AFTER deleting something is a finished slice (ok=true); a stop that deleted
--      nothing is a failed run (ok=false) — the daily 120 s slice must not read red while it
--      drains a backlog, and must not read green when it made no progress (2026-12-13).
--
--   8. a row whose wallet + collection had a CLEAN walk inside 14 days is kept, however old its
--      last_seen_at (2027-01-01): the walk saw it and a skip-cached walk does not stamp it. Without
--      this an unsaved wallet walked twice kept only the rows its last walk added. Never for Candy,
--      whose own proof rule (5) decides.
--
-- The per-wallet LOOP is also a correctness requirement rather than a style
-- choice: a single set-based DELETE spanning >3 distinct wallets is blocked at
-- runtime by rpc_guard_block_destructive on this table.
--
-- The function DDL below is VERBATIM from the committed migration
-- (supabase/migrations/20270101080752_audit_20270101_prune_keeps_what_a_clean_walk_saw.sql),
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

CREATE TABLE public.wmc_clean_walks (
  wallet_address     text not null,
  collection_id      uuid not null,
  last_clean_walk_at timestamptz not null,
  observed_count     integer,
  PRIMARY KEY (wallet_address, collection_id)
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
CREATE TABLE public._pipeline_runs_log (pipeline text, rows_written int, extra jsonb, ok boolean, error text);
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
  INSERT INTO public._pipeline_runs_log VALUES (p_pipeline, p_rows_written, p_extra, p_ok, p_error);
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
  -- 2026-12-13: the run stops cleanly at a budget instead of being killed. Sun 12-13 2:20 AM PT it hit the
  -- 600 s statement_timeout: one transaction, so all ~960k deletes rolled back and no pipeline_runs row was
  -- written (the 12-06 run deleted 217k in 76 s). Now the budget is checked before each wallet: a run that
  -- runs out keeps every wallet already pruned, logs how many wallets remain, and the next
  -- run picks up the rest (a pruned wallet is no longer a candidate).
  v_wallets   text[];
  v_stop_at   integer;   -- the first wallet NOT reached (a FOR variable is local to its loop)
  v_n         integer;
  v_budget_s  numeric;
  v_deadline  timestamptz;
  v_stopped   boolean := false;
BEGIN
  -- Belt-and-suspenders: robust even if invoked by a role with a tighter default
  -- (service_role 30s); cron_heavy already defaults to 600s.
  PERFORM set_config('statement_timeout', '600000', true);
  -- Budget: 120 s a run, DAILY (since 20261214062158; was 450 s weekly). The delete is bound by cold reads
  -- (~1 block a row, ~1 ms a read), so a 450 s run held the disk for 7 minutes and its neighbours ran 2-7x
  -- long. The clock starts before the candidate scan (~26 s), so about 90 s goes to deletes.
  -- rpc.prune_wmc_budget_s overrides it (the pin uses 0 to exercise the stop); unset in production.
  v_budget_s := coalesce(nullif(current_setting('rpc.prune_wmc_budget_s', true), '')::numeric, 120);
  v_deadline := v_started + make_interval(secs => v_budget_s);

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

  v_wallets := ARRAY(
    SELECT DISTINCT w.wallet_address
    FROM public.wallet_moments_cache w
    LEFT JOIN unnest(v_candy_prefixes, v_candy_floors) AS f(edition_prefix, floor)
      ON w.collection_id = v_candy
     AND f.edition_prefix = regexp_replace(w.edition_key, ':[^:]*$', '')
    LEFT JOIN public.wmc_clean_walks cw
      ON cw.wallet_address = w.wallet_address AND cw.collection_id = w.collection_id
     AND cw.collection_id <> v_candy AND cw.last_clean_walk_at >= now() - interval '14 days'
    WHERE w.last_seen_at < now() - interval '14 days'
      -- 2027-01-01: a row that outlived a CLEAN walk was seen by it (the walk deletes what it did not see), and
      -- a skip-cached walk does not say so in last_seen_at. Without this, the rows first cached over 14 days ago
      -- went and only the ones the walk had added stayed: a 5,444-Moment Top Shot wallet walked 12-19 read 153.
      AND cw.wallet_address IS NULL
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
    ORDER BY w.wallet_address);
  v_n := coalesce(array_length(v_wallets, 1), 0);

  FOR v_i IN 1 .. v_n LOOP
    -- Checked BEFORE a wallet: stop with every earlier wallet's deletes kept.
    IF clock_timestamp() > v_deadline THEN
      v_stopped := true;
      v_stop_at := v_i;
      EXIT;
    END IF;
    v_wallet := v_wallets[v_i];
    DELETE FROM public.wallet_moments_cache d
    WHERE d.id IN (
      SELECT w.id
        FROM public.wallet_moments_cache w
        LEFT JOIN unnest(v_candy_prefixes, v_candy_floors) AS f(edition_prefix, floor)
          ON w.collection_id = v_candy
         AND f.edition_prefix = regexp_replace(w.edition_key, ':[^:]*$', '')
        LEFT JOIN public.wmc_clean_walks cw
          ON cw.wallet_address = w.wallet_address AND cw.collection_id = w.collection_id
         AND cw.collection_id <> v_candy AND cw.last_clean_walk_at >= now() - interval '14 days'
       WHERE w.wallet_address = v_wallet
         AND cw.wallet_address IS NULL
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
    -- A stop after deleting something is a finished SLICE (the backlog is in extra); a stop that
    -- deleted nothing made no progress and is a failed run.
    p_ok := (NOT v_stopped) OR v_stale_cache_deleted > 0,
    p_error := CASE WHEN v_stopped AND v_stale_cache_deleted = 0
                    THEN 'time budget reached before any delete: ' || (v_n - v_stop_at + 1) || ' of ' || v_n || ' candidate wallets not reached' END,
    p_extra := jsonb_build_object(
      'stale_cache_deleted', v_stale_cache_deleted,
      'wallets_pruned',      v_wallets_pruned,
      'candidate_wallets',   v_n,
      'stopped_early',       v_stopped,
      'wallets_not_reached', CASE WHEN v_stopped THEN v_n - v_stop_at + 1 ELSE 0 END,
      'budget_s',            v_budget_s,
      'candy_other_floor',   v_candy_other_floor,
      'candy_collections_without_clean_walk',
        (SELECT count(*) FROM unnest(v_candy_floors) AS x(floor) WHERE x.floor IS NULL)
    )
  );

  RETURN jsonb_build_object(
    'ok', (NOT v_stopped) OR v_stale_cache_deleted > 0,
    'stale_cache_deleted', v_stale_cache_deleted,
    'wallets_pruned',      v_wallets_pruned,
    'stopped_early',       v_stopped,
    'wallets_not_reached', CASE WHEN v_stopped THEN v_n - v_stop_at + 1 ELSE 0 END,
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

-- ── The time budget (2026-12-13): stop BEFORE a wallet, keep what is done ──────
-- Sun 12-13 2:20 AM PT the 600 s kill rolled back the whole run (~960k deletes) and wrote no
-- pipeline_runs row. A budget of 0 is already spent when the loop starts: nothing is deleted,
-- the run still RETURNS and still LOGS, and it says how many wallets it did not reach.
INSERT INTO public.wallet_moments_cache (wallet_address, moment_id, last_seen_at) VALUES
  ('0xBUDGET_A', 'b1', now() - interval '30 days'),
  ('0xBUDGET_B', 'b2', now() - interval '30 days');
SET LOCAL rpc.prune_wmc_budget_s = '0';
SELECT _assert_eq((public.prune_stale_wmc() ->> 'stopped_early'), 'true',
  'a spent budget stops the run instead of letting statement_timeout kill it');
SELECT _assert_eq(
  (SELECT count(*)::text FROM public.wallet_moments_cache WHERE wallet_address LIKE '0xBUDGET_%'), '2',
  'a stopped run deletes nothing past the stop');
SELECT _assert_eq(
  (SELECT extra ->> 'wallets_not_reached' FROM public._pipeline_runs_log ORDER BY ctid DESC LIMIT 1), '2',
  'the stopped run LOGS how many candidate wallets it did not reach');
SELECT _assert_eq(
  (SELECT extra ->> 'stopped_early' FROM public._pipeline_runs_log ORDER BY ctid DESC LIMIT 1), 'true',
  'and says it stopped early, so a backlog is visible in pipeline_runs');
SELECT _assert_eq(
  (SELECT ok::text FROM public._pipeline_runs_log ORDER BY ctid DESC LIMIT 1), 'false',
  'a stop that deleted NOTHING is a failed run');
SELECT _assert(
  (SELECT error IS NOT NULL FROM public._pipeline_runs_log ORDER BY ctid DESC LIMIT 1),
  'and carries an error naming the wallets not reached');

-- A stop AFTER progress is a finished slice. A delete trigger makes the first wallet outlast a
-- 0.5 s budget, so the check before the second wallet stops the run with one wallet pruned.
CREATE FUNCTION public._slow_delete() RETURNS trigger LANGUAGE plpgsql AS $slow$
BEGIN PERFORM pg_sleep(1); RETURN NULL; END $slow$;
CREATE TRIGGER _slow_delete AFTER DELETE ON public.wallet_moments_cache
  FOR EACH STATEMENT EXECUTE FUNCTION public._slow_delete();
SET LOCAL rpc.prune_wmc_budget_s = '0.5';
SELECT _assert_eq((public.prune_stale_wmc() ->> 'stale_cache_deleted'), '1',
  'a budget that runs out mid-run keeps the wallet already pruned');
SELECT _assert_eq(
  (SELECT concat_ws(',', ok::text, extra ->> 'stopped_early', extra ->> 'wallets_not_reached', coalesce(error, 'no-error'))
     FROM public._pipeline_runs_log ORDER BY ctid DESC LIMIT 1), 'true,true,1,no-error',
  'a stop after progress logs ok=true, stopped_early=true and the one wallet left');
SELECT _assert_eq(
  (SELECT count(*)::text FROM public.wallet_moments_cache WHERE wallet_address LIKE '0xBUDGET_%'), '1',
  'the wallet past the stop is untouched');
DROP TRIGGER _slow_delete ON public.wallet_moments_cache;
INSERT INTO public.wallet_moments_cache (wallet_address, moment_id, last_seen_at) VALUES
  ('0xBUDGET_A', 'b1', now() - interval '30 days');
-- Positive control: with the budget back, the same two wallets are pruned and the run is complete.
SET LOCAL rpc.prune_wmc_budget_s = '120';
SELECT _assert_eq((public.prune_stale_wmc() ->> 'stale_cache_deleted'), '2',
  'with time left the same wallets are pruned: the stop, not the selection, held them');
SELECT _assert_eq(
  (SELECT extra ->> 'stopped_early' FROM public._pipeline_runs_log ORDER BY ctid DESC LIMIT 1), 'false',
  'a completed run reports stopped_early false');
SELECT _assert_eq(
  (SELECT extra ->> 'wallets_not_reached' FROM public._pipeline_runs_log ORDER BY ctid DESC LIMIT 1), '0',
  'and zero wallets not reached');

-- ── A clean walk is a sighting (2027-01-01) ────────────────────────────────────
-- A 5,444-Moment Top Shot wallet walked 12-19 read 153: the walk re-stamps nothing it skips.
INSERT INTO public.wmc_clean_walks (wallet_address, collection_id, last_clean_walk_at) VALUES
  ('0xWALKED',  '95f28a17-224a-4025-96ad-adf8a4c63bfd', now() - interval '12 days'),
  ('0xWHOLE',   '95f28a17-224a-4025-96ad-adf8a4c63bfd', now() - interval '12 days'),
  ('0xLAPSED',  '95f28a17-224a-4025-96ad-adf8a4c63bfd', now() - interval '15 days'),
  ('0xCWALKED', '209ade70-32c5-4470-bc7c-4793d660f713', now());
UPDATE public.candy_collections SET last_census_at = now(), last_census_clean_walk_started_at = now();
INSERT INTO public.wallet_moments_cache (wallet_address, moment_id, last_seen_at, collection_id, edition_key) VALUES
  ('0xWALKED',  'w1', now() - interval '30 days', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '1:1'),  -- seen by the walk -> kept
  ('0xWALKED',  'w2', now() - interval '12 days', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '1:2'),  -- added by it -> kept
  ('0xWALKED',  'w3', now() - interval '30 days', 'dee28451-5d62-409e-a1ad-a83f763ac070', '9'),    -- another collection, no walk -> gone
  ('0xWHOLE',   'w6', now() - interval '30 days', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '1:1'),  -- nothing to delete -> not even a candidate
  ('0xLAPSED',  'w4', now() - interval '30 days', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '1:1'),  -- the walk itself is over 14 days old -> gone
  ('0xCWALKED', 'w5', now() - interval '30 days', '209ade70-32c5-4470-bc7c-4793d660f713', 'c:walked:z'); -- Candy answers to its own proof -> gone
SELECT _assert_eq((public.prune_stale_wmc() ->> 'stale_cache_deleted'), '5',
  'a clean walk inside 14 days spares its own wallet and collection, nothing else (c4 and c8 go too: every census has now walked)');
SELECT _assert_eq(
  (SELECT extra ->> 'candidate_wallets' FROM public._pipeline_runs_log ORDER BY ctid DESC LIMIT 1), '4',
  'a wallet with only spared rows is not a candidate, so it never spends the time budget');
SELECT _assert_eq(
  (SELECT string_agg(moment_id, ',' ORDER BY moment_id) FROM public.wallet_moments_cache WHERE moment_id LIKE 'w_'),
  'w1,w2,w6',
  'a walked wallet is kept whole, never only the rows its last walk added');

SELECT '✓ prune_stale_wmc invariants pass' AS result;
ROLLBACK;
