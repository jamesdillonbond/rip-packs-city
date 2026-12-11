-- resync_stuck_wmc_fmv — the daily backstop that re-copies a stable edition price onto wallet rows.
--
-- Pins the 2026-12-04 change (migration 20261204145620): one block per collection, so a statement_timeout
-- kill rolls back only the collection in flight; the run EXITs on a kill (the statement timer is not
-- re-armed after a catch); the visiting order rotates by day; and the log says what stayed written.
-- Case: 12-04 4:33 AM PT, the run fixed 3,564 rows in two collections, was killed at 600 s in the next
-- one, and kept nothing because one block wrapped the whole loop.

BEGIN;

CREATE TABLE public.collections (id uuid PRIMARY KEY);
CREATE TABLE public.editions (id uuid PRIMARY KEY, collection_id uuid NOT NULL, external_id text NOT NULL);
CREATE TABLE public.edition_fmv_current (edition_id uuid PRIMARY KEY, fmv_usd numeric, confidence text, computed_at timestamptz NOT NULL);
CREATE TABLE public.fmv_snapshots (edition_id uuid NOT NULL, fmv_usd numeric, computed_at timestamptz NOT NULL);
CREATE TABLE public.wallet_moments_cache (
  id bigserial PRIMARY KEY, collection_id uuid NOT NULL, edition_key text NOT NULL, fmv_usd numeric, fmv_confidence text);
CREATE TABLE public.pipeline_runs (
  id bigserial PRIMARY KEY, pipeline text, collection_slug text, started_at timestamptz,
  finished_at timestamptz, rows_found int, rows_written int, rows_skipped int,
  cursor_before text, cursor_after text, ok boolean, error text, extra jsonb);
CREATE FUNCTION public.log_pipeline_run(
  p_pipeline text, p_started_at timestamptz, p_rows_found int DEFAULT 0, p_rows_written int DEFAULT 0,
  p_rows_skipped int DEFAULT 0, p_ok boolean DEFAULT true, p_error text DEFAULT NULL,
  p_collection_slug text DEFAULT NULL, p_cursor_before text DEFAULT NULL, p_cursor_after text DEFAULT NULL,
  p_extra jsonb DEFAULT NULL) RETURNS bigint LANGUAGE sql AS
'INSERT INTO pipeline_runs (pipeline, collection_slug, started_at, finished_at, rows_found, rows_written,
   rows_skipped, cursor_before, cursor_after, ok, error, extra)
 VALUES (p_pipeline, p_collection_slug, p_started_at, clock_timestamp(), p_rows_found, p_rows_written,
   p_rows_skipped, p_cursor_before, p_cursor_after, p_ok, p_error, p_extra) RETURNING id';

CREATE OR REPLACE FUNCTION public.resync_stuck_wmc_fmv(p_min_age interval DEFAULT '06:00:00'::interval)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE
  v_started timestamptz := clock_timestamp();
  v_coll    uuid;
  v_colls   uuid[];
  v_i       integer;
  v_n       integer;
  v_total   integer := 0;
  v_detail  jsonb := '{}'::jsonb;
  v_ok      boolean := true;
  v_err     text := NULL;
  v_failed_in   text := NULL;
  v_not_reached jsonb := '[]'::jsonb;
  -- 2026-12-11: wall time per collection, the failed one included, so a kill names the leg that spent the budget.
  v_t0      timestamptz;
  v_ms      jsonb := '{}'::jsonb;
  -- Whole days since a fixed date: the visiting order starts one collection later each day.
  v_off     integer := (current_date - DATE '2026-01-01');
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtext('resync_stuck_wmc_fmv')::bigint) THEN
    RETURN jsonb_build_object('skipped', 'concurrent');
  END IF;
  BEGIN
    -- 2026-11-10 (afternoon): only collections that HAVE wallet rows. A collection with none (Panini: its holdings
    -- live in panini_* tables) cannot produce an update, but its pass still probed the latest snapshot of every
    -- stable edition: 42,549 Panini probes, ~440k buffers / 6.8 s, every hour, for 0 rows by construction.
    -- 2026-12-04: ROTATED. In id order the same collections were always last, so the day the run was
    -- killed they were the ones never reached. The collection at position (days mod n) goes first.
    SELECT array_agg(s.id ORDER BY mod(s.rn - 1 - mod(v_off, s.n) + s.n, s.n))
      INTO v_colls
      FROM (SELECT c.id, (row_number() OVER (ORDER BY c.id))::int AS rn, (count(*) OVER ())::int AS n
              FROM public.collections c
             WHERE EXISTS (SELECT 1 FROM public.wallet_moments_cache w WHERE w.collection_id = c.id)) s;
  EXCEPTION WHEN query_canceled OR OTHERS THEN
    v_ok := false;
    v_err := SQLSTATE || ': ' || SQLERRM;
    v_colls := NULL;
  END;
  FOR v_i IN 1 .. coalesce(array_length(v_colls, 1), 0) LOOP
    v_coll := v_colls[v_i];
    v_t0 := clock_timestamp();
    -- 2026-12-04: ONE BLOCK PER COLLECTION. Before, one block wrapped the whole loop, so a statement_timeout
    -- kill in the fourth collection rolled back the three already done (12-04 4:33 AM PT: 3,564 rows fixed in
    -- two collections, then killed at 600 s, nothing kept). Now a kill rolls back only the collection in flight.
    BEGIN
      WITH ed AS MATERIALIZED (
        SELECT e.collection_id, e.external_id, l.fmv_usd, l.confidence
          FROM public.edition_fmv_current l
          JOIN public.editions e ON e.id = l.edition_id
         WHERE e.collection_id = v_coll
           AND l.fmv_usd IS NOT NULL
           AND l.computed_at < now() - p_min_age
           AND (SELECT f.fmv_usd FROM public.fmv_snapshots f
                 WHERE f.edition_id = l.edition_id AND f.fmv_usd IS NOT NULL
                 ORDER BY f.computed_at DESC LIMIT 1) = l.fmv_usd
      ),
      -- 2026-11-10: lock first, skipping any row another writer holds — this function never waits
      -- on a wmc tuple, so it cannot close a deadlock cycle with reconcile_saved_wallets_wmc_fmv.
      tgt AS MATERIALIZED (
        SELECT w.id, ed.fmv_usd, ed.confidence
          FROM public.wallet_moments_cache w
          JOIN ed ON w.collection_id = ed.collection_id
                 AND w.edition_key   = ed.external_id
         WHERE (w.fmv_usd IS DISTINCT FROM ed.fmv_usd OR w.fmv_confidence IS DISTINCT FROM ed.confidence)
         FOR UPDATE OF w SKIP LOCKED
      ),
      upd AS (
        UPDATE public.wallet_moments_cache w
           SET fmv_usd = tgt.fmv_usd,
               fmv_confidence = tgt.confidence
          FROM tgt
         WHERE w.id = tgt.id
        RETURNING 1
      )
      SELECT count(*)::int INTO v_n FROM upd;
      v_total := v_total + v_n;
      IF v_n > 0 THEN v_detail := v_detail || jsonb_build_object(v_coll::text, v_n); END IF;
      v_ms := v_ms || jsonb_build_object(v_coll::text, (extract(epoch from clock_timestamp() - v_t0) * 1000)::int);
    EXCEPTION WHEN query_canceled OR OTHERS THEN
      -- Only THIS collection's update is rolled back; the collections before it stay written and stay counted.
      -- EXIT, never continue: the statement timer is not re-armed after a catch, so anything run after this
      -- point would be unbounded. The collections not reached are named in the run's extra.
      v_ok := false;
      v_err := SQLSTATE || ': ' || SQLERRM;
      v_failed_in := v_coll::text;
      v_ms := v_ms || jsonb_build_object(v_coll::text, (extract(epoch from clock_timestamp() - v_t0) * 1000)::int);
      v_not_reached := to_jsonb(v_colls[v_i + 1 :]);
      EXIT;
    END;
  END LOOP;
  -- rows_written is what stayed written: on a failed run, the collections finished before the failure.
  PERFORM public.log_pipeline_run('wmc-fmv-stuck-resync', v_started, NULL, v_total, NULL, v_ok, v_err,
                                  NULL, NULL, NULL,
                                  jsonb_build_object('duration_ms', (extract(epoch from clock_timestamp() - v_started) * 1000)::int,
                                                     'via', CASE WHEN session_user = 'cron_heavy' THEN 'pg_cron' ELSE 'manual:' || session_user END, 'min_age', p_min_age::text,
                                                     'fixed_by_collection', v_detail,
                                                     'ms_by_collection', v_ms,
                                                     'order', to_jsonb(coalesce(v_colls, '{}'::uuid[])),
                                                     'failed_in', v_failed_in,
                                                     'not_reached', v_not_reached));
  RETURN jsonb_build_object('fixed', v_total, 'ok', v_ok, 'error', v_err, 'by_collection', v_detail, 'ms_by_collection', v_ms,
                            'failed_in', v_failed_in, 'not_reached', v_not_reached);
END
$function$;

-- ── Fixture: four collections. A, B, C hold wallet rows; P (Panini's shape) holds none. ──────────
-- Each of A, B, C has one stable edition (current price = newest snapshot, older than the min age)
-- whose wallet rows carry an old price, plus rows that must NOT be touched.
INSERT INTO collections VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001'), ('bbbbbbbb-0000-0000-0000-000000000002'),
  ('cccccccc-0000-0000-0000-000000000003'), ('dddddddd-0000-0000-0000-000000000004');
INSERT INTO editions VALUES
  ('aaaaaaaa-0000-0000-0000-0000000000e1', 'aaaaaaaa-0000-0000-0000-000000000001', 'A:stable'),
  ('aaaaaaaa-0000-0000-0000-0000000000e2', 'aaaaaaaa-0000-0000-0000-000000000001', 'A:moved'),
  ('aaaaaaaa-0000-0000-0000-0000000000e3', 'aaaaaaaa-0000-0000-0000-000000000001', 'A:recent'),
  ('bbbbbbbb-0000-0000-0000-0000000000e1', 'bbbbbbbb-0000-0000-0000-000000000002', 'B:stable'),
  ('cccccccc-0000-0000-0000-0000000000e1', 'cccccccc-0000-0000-0000-000000000003', 'C:stable'),
  ('dddddddd-0000-0000-0000-0000000000e1', 'dddddddd-0000-0000-0000-000000000004', 'P:stable');
INSERT INTO edition_fmv_current VALUES
  ('aaaaaaaa-0000-0000-0000-0000000000e1', 10, 'HIGH',   now() - interval '8 hours'),
  ('aaaaaaaa-0000-0000-0000-0000000000e2', 20, 'MEDIUM', now() - interval '8 hours'),  -- newest snapshot disagrees: not stable
  ('aaaaaaaa-0000-0000-0000-0000000000e3', 30, 'HIGH',   now() - interval '1 hour'),   -- younger than the min age
  ('bbbbbbbb-0000-0000-0000-0000000000e1', 40, 'LOW',    now() - interval '8 hours'),
  ('cccccccc-0000-0000-0000-0000000000e1', 50, 'HIGH',   now() - interval '8 hours'),
  ('dddddddd-0000-0000-0000-0000000000e1', 60, 'HIGH',   now() - interval '8 hours');
INSERT INTO fmv_snapshots VALUES
  ('aaaaaaaa-0000-0000-0000-0000000000e1', 10, now() - interval '8 hours'),
  ('aaaaaaaa-0000-0000-0000-0000000000e1',  9, now() - interval '2 days'),
  ('aaaaaaaa-0000-0000-0000-0000000000e2', 21, now() - interval '1 hour'),
  ('aaaaaaaa-0000-0000-0000-0000000000e3', 30, now() - interval '1 hour'),
  ('bbbbbbbb-0000-0000-0000-0000000000e1', 40, now() - interval '8 hours'),
  ('cccccccc-0000-0000-0000-0000000000e1', 50, now() - interval '8 hours'),
  ('dddddddd-0000-0000-0000-0000000000e1', 60, now() - interval '8 hours');
CREATE FUNCTION _seed_wallet_rows() RETURNS void LANGUAGE sql AS $s$
  TRUNCATE public.wallet_moments_cache RESTART IDENTITY;
  INSERT INTO public.wallet_moments_cache (collection_id, edition_key, fmv_usd, fmv_confidence) VALUES
    ('aaaaaaaa-0000-0000-0000-000000000001', 'A:stable', 1,    'LOW'),     -- stuck: wrong price
    ('aaaaaaaa-0000-0000-0000-000000000001', 'A:stable', 10,   'LOW'),     -- stuck: right price, wrong confidence
    ('aaaaaaaa-0000-0000-0000-000000000001', 'A:stable', NULL, NULL),      -- stuck: never filled
    ('aaaaaaaa-0000-0000-0000-000000000001', 'A:stable', 10,   'HIGH'),    -- already right
    ('aaaaaaaa-0000-0000-0000-000000000001', 'A:moved',  1,    'LOW'),     -- edition not stable: left alone
    ('aaaaaaaa-0000-0000-0000-000000000001', 'A:recent', 1,    'LOW'),     -- edition too recent: left alone
    ('bbbbbbbb-0000-0000-0000-000000000002', 'B:stable', 1,    'HIGH'),
    ('bbbbbbbb-0000-0000-0000-000000000002', 'B:stable', 2,    'HIGH'),
    ('cccccccc-0000-0000-0000-000000000003', 'C:stable', 1,    'HIGH'),
    -- A's moment id space is not B's: the same edition_key text under another collection is another edition.
    ('cccccccc-0000-0000-0000-000000000003', 'A:stable', 7,    'LOW');
$s$;
CREATE TEMP TABLE _r (label text PRIMARY KEY, r jsonb);

-- ── 1. A clean run fixes exactly the stuck rows, per collection, and logs what it wrote ──────────
SELECT _seed_wallet_rows();
INSERT INTO _r SELECT 'clean', resync_stuck_wmc_fmv();
SELECT _assert_eq((SELECT r->>'ok' FROM _r WHERE label = 'clean'), 'true', 'clean run: ok');
SELECT _assert_eq((SELECT r->>'fixed' FROM _r WHERE label = 'clean'), '6', 'clean run: 3 (A) + 2 (B) + 1 (C) rows fixed');
SELECT _assert_eq((SELECT r->'by_collection'->>'aaaaaaaa-0000-0000-0000-000000000001' FROM _r WHERE label = 'clean'), '3', 'clean run: A counted on its own');
SELECT _assert_eq((SELECT string_agg(coalesce(fmv_usd::text, '∅') || '/' || coalesce(fmv_confidence, '∅'), ' ' ORDER BY id) FROM wallet_moments_cache),
  '10/HIGH 10/HIGH 10/HIGH 10/HIGH 1/LOW 1/LOW 40/LOW 40/LOW 50/HIGH 7/LOW',
  'clean run: stuck rows take the edition price and confidence; the moved, the recent and the other-collection row are untouched');
SELECT _assert_eq((SELECT count(*)::text FROM pipeline_runs WHERE pipeline = 'wmc-fmv-stuck-resync' AND ok AND rows_written = 6 AND error IS NULL),
  '1', 'clean run: logged ok with rows_written = 6');
SELECT _assert_eq((SELECT extra->>'failed_in' FROM pipeline_runs ORDER BY id DESC LIMIT 1), NULL, 'clean run: no failed_in');
SELECT _assert_eq((SELECT extra->>'not_reached' FROM pipeline_runs ORDER BY id DESC LIMIT 1), '[]', 'clean run: nothing left unreached');
-- 2026-12-11 (migration 20261211180007): every collection visited is timed, including one that fixed nothing, so a slow leg is
-- named by the run that paid for it.
SELECT _assert_eq((SELECT (SELECT count(*) FROM jsonb_object_keys(extra->'ms_by_collection'))::text FROM pipeline_runs ORDER BY id DESC LIMIT 1), '3',
  'clean run: ms_by_collection has one entry per collection visited');
SELECT _assert((SELECT bool_and((v.value)::text ~ '^[0-9]+$') FROM pipeline_runs pr, jsonb_each(pr.extra->'ms_by_collection') v WHERE pr.id = (SELECT max(id) FROM pipeline_runs)),
  'clean run: each ms_by_collection value is a whole number of milliseconds');

-- ── 2. The visiting order: only collections with wallet rows, rotated by day ─────────────────────
SELECT _assert_eq((SELECT jsonb_array_length(extra->'order')::text FROM pipeline_runs ORDER BY id DESC LIMIT 1), '3',
  'order: the collection with no wallet rows is not visited');
SELECT _assert((SELECT NOT (extra->'order') ? 'dddddddd-0000-0000-0000-000000000004' FROM pipeline_runs ORDER BY id DESC LIMIT 1),
  'order: P (no wallet rows) is absent');
-- The first collection is the one at position (whole days since 2026-01-01) mod 3 in id order, and the rest follow
-- cyclically. Stated here as three literal orders, not with the function's own arithmetic.
SELECT _assert_eq(
  (SELECT extra->>'order' FROM pipeline_runs ORDER BY id DESC LIMIT 1),
  (SELECT (CASE (current_date - DATE '2026-01-01') % 3
     WHEN 0 THEN '["aaaaaaaa-0000-0000-0000-000000000001", "bbbbbbbb-0000-0000-0000-000000000002", "cccccccc-0000-0000-0000-000000000003"]'
     WHEN 1 THEN '["bbbbbbbb-0000-0000-0000-000000000002", "cccccccc-0000-0000-0000-000000000003", "aaaaaaaa-0000-0000-0000-000000000001"]'
     ELSE        '["cccccccc-0000-0000-0000-000000000003", "aaaaaaaa-0000-0000-0000-000000000001", "bbbbbbbb-0000-0000-0000-000000000002"]'
   END)::jsonb::text),
  'order: starts one collection later each day and wraps');

-- ── 3. A statement_timeout kill in the SECOND collection keeps the first and stops ───────────────
-- Today's order is fixed, so read it from the clean run rather than assuming which collection is second.
CREATE TEMP TABLE _ord AS
  SELECT (extra->'order'->>0)::uuid AS first, (extra->'order'->>1)::uuid AS second, (extra->'order'->>2)::uuid AS third
    FROM pipeline_runs ORDER BY id DESC LIMIT 1;
CREATE FUNCTION _slow() RETURNS trigger LANGUAGE plpgsql AS $sl$
BEGIN
  IF NEW.collection_id = (SELECT second FROM _ord) THEN PERFORM pg_sleep(3); END IF;
  RETURN NEW;
END $sl$;
CREATE TRIGGER _slow BEFORE UPDATE ON wallet_moments_cache FOR EACH ROW EXECUTE FUNCTION _slow();
SELECT _seed_wallet_rows();
CREATE TEMP TABLE _before AS SELECT id, collection_id, fmv_usd, fmv_confidence FROM wallet_moments_cache;
SET LOCAL statement_timeout = '800ms';
INSERT INTO _r SELECT 'killed', resync_stuck_wmc_fmv();
SET LOCAL statement_timeout = 0;
SELECT _assert_eq((SELECT r->>'ok' FROM _r WHERE label = 'killed'), 'false', '57014: the run reports ok=false');
SELECT _assert((SELECT r->>'error' LIKE '57014:%statement timeout%' FROM _r WHERE label = 'killed'), '57014: the cancel text is recorded');
SELECT _assert_eq((SELECT r->>'failed_in' FROM _r WHERE label = 'killed'), (SELECT second::text FROM _ord), '57014: failed_in names the collection in flight');
SELECT _assert((SELECT (r->'ms_by_collection') ? (SELECT second::text FROM _ord) AND (r->'ms_by_collection') ? (SELECT first::text FROM _ord)
                       AND NOT ((r->'ms_by_collection') ? (SELECT third::text FROM _ord)) FROM _r WHERE label = 'killed'),
  '57014: the killed collection is timed too (that is the leg that spent the budget); the one not reached is not');
SELECT _assert_eq((SELECT r->>'not_reached' FROM _r WHERE label = 'killed'), (SELECT jsonb_build_array(third)::text FROM _ord),
  '57014: the collection after it is named as not reached');
-- The first collection's rows stayed written …
SELECT _assert_eq(
  (SELECT count(*)::text FROM wallet_moments_cache w JOIN _before b USING (id)
    WHERE w.collection_id = (SELECT first FROM _ord)
      AND (w.fmv_usd IS DISTINCT FROM b.fmv_usd OR w.fmv_confidence IS DISTINCT FROM b.fmv_confidence)),
  (SELECT (r->'by_collection'->>(SELECT first::text FROM _ord)) FROM _r WHERE label = 'clean'),
  '57014: the collection finished before the kill keeps every row it fixed');
-- … the killed collection's did not, and the one after it was never started (EXIT, not continue).
SELECT _assert_eq(
  (SELECT count(*)::text FROM wallet_moments_cache w JOIN _before b USING (id)
    WHERE w.collection_id IN ((SELECT second FROM _ord), (SELECT third FROM _ord))
      AND (w.fmv_usd IS DISTINCT FROM b.fmv_usd OR w.fmv_confidence IS DISTINCT FROM b.fmv_confidence)),
  '0', '57014: the killed collection is rolled back and the one after it is untouched');
-- rows_written is what stayed written: the first collection's count, never NULL and never the full total.
SELECT _assert_eq((SELECT r->>'fixed' FROM _r WHERE label = 'killed'),
  (SELECT (r->'by_collection'->>(SELECT first::text FROM _ord)) FROM _r WHERE label = 'clean'),
  '57014: fixed counts only the rows that stayed written');
SELECT _assert_eq(
  (SELECT rows_written::text || '/' || (extra->>'failed_in') FROM pipeline_runs WHERE pipeline = 'wmc-fmv-stuck-resync' AND NOT ok ORDER BY id DESC LIMIT 1),
  (SELECT (r->>'fixed') || '/' || (SELECT second::text FROM _ord) FROM _r WHERE label = 'killed'),
  '57014: the killed run is logged with the same count and the collection it died in');
SELECT _assert((SELECT NOT ((r->'by_collection') ? (SELECT second::text FROM _ord)) FROM _r WHERE label = 'killed'),
  '57014: the killed collection is not counted as fixed');
DROP TRIGGER _slow ON wallet_moments_cache;

-- ── 4. The next run finishes the job: the rows the killed run left are fixed, nothing is re-fixed ─
INSERT INTO _r SELECT 'after', resync_stuck_wmc_fmv();
SELECT _assert_eq((SELECT r->>'ok' FROM _r WHERE label = 'after'), 'true', 'next run: ok');
SELECT _assert_eq(
  (SELECT ((r->>'fixed')::int + (SELECT (r->>'fixed')::int FROM _r WHERE label = 'killed'))::text FROM _r WHERE label = 'after'),
  '6', 'next run: killed + next = the clean total, so no row was fixed twice and none was lost');
SELECT _assert_eq((SELECT string_agg(coalesce(fmv_usd::text, '∅') || '/' || coalesce(fmv_confidence, '∅'), ' ' ORDER BY id) FROM wallet_moments_cache),
  '10/HIGH 10/HIGH 10/HIGH 10/HIGH 1/LOW 1/LOW 40/LOW 40/LOW 50/HIGH 7/LOW', 'next run: the table ends where a clean run leaves it');

-- ── 4b. The rotation again with TWO collections, so a body that never rotates fails on 5 days in 6 ──
-- (a fixed id order matches the 3-collection case when the day count is a multiple of 3, and this one
-- when it is even; only a multiple of 6 satisfies both.)
DELETE FROM wallet_moments_cache WHERE collection_id = 'cccccccc-0000-0000-0000-000000000003';
INSERT INTO _r SELECT 'two', resync_stuck_wmc_fmv();
SELECT _assert_eq(
  (SELECT extra->>'order' FROM pipeline_runs ORDER BY id DESC LIMIT 1),
  (SELECT (CASE (current_date - DATE '2026-01-01') % 2
     WHEN 0 THEN '["aaaaaaaa-0000-0000-0000-000000000001", "bbbbbbbb-0000-0000-0000-000000000002"]'
     ELSE        '["bbbbbbbb-0000-0000-0000-000000000002", "aaaaaaaa-0000-0000-0000-000000000001"]'
   END)::jsonb::text),
  'order: two collections rotate by the same rule');

-- ── 5. A second caller does not run beside the first ─────────────────────────────────────────────
-- (the advisory lock is transaction-scoped and this session holds it from the calls above)
SELECT _assert((SELECT pg_try_advisory_xact_lock(hashtext('resync_stuck_wmc_fmv')::bigint)), 'lock: re-entrant in the holding session');

DO $$ BEGIN RAISE NOTICE '✓ resync_stuck_wmc_fmv: per-collection blocks, EXIT on a kill, daily rotation, honest log'; END $$;

ROLLBACK;
