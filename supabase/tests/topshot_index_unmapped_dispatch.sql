-- DB invariant: public.topshot_index_unmapped_dispatch -- sends the Top Shot ids the ownership walk could
-- not place to the chain hydrator (pg_cron 738, every 4 minutes) and, on the :02 / :30 ticks, stamps the
-- queue rows that have since been mapped and counts what is still open.
-- Claims:
--   1. a row is sent when its id is in neither map (moments for TOP SHOT, the daily id map), is not predicted
--      into a set the index does not cover, and has no recent request; predicted-indexable ids go first;
--   2. (2026-12-04) a row stamped resolved_at is skipped by every tick, and is live again once the walk
--      re-queues it (last_seen_at past the stamp);
--   3. the stock tick stamps every live row whose id is now in either map, then counts the live rows; a tick
--      that is not a stock tick stamps nothing and logs the counts as NULL, never 0;
--   4. each step has its own block: an error or a statement_timeout kill in the stock step keeps the requests
--      the dispatch queued; after a kill in the dispatch nothing else runs (the timer is not re-armed);
--   5. rows_written is what stayed queued (0 after a failed dispatch), and ok is false on any failure.
--
-- The function DDL below is VERBATIM from the committed migration
-- (supabase/migrations/20261204154557_audit_20261204_unmapped_dispatch_stamps_resolved_rows.sql).
-- __tests__/db-invariants-drift-guard.test.ts fails CI on drift.

BEGIN;

CREATE SCHEMA IF NOT EXISTS net;
CREATE SEQUENCE net._req_seq START 100;
CREATE TABLE net._sent (id bigint, body jsonb);
CREATE FUNCTION net.http_post(url text, body jsonb, params jsonb DEFAULT '{}'::jsonb, headers jsonb DEFAULT '{}'::jsonb, timeout_milliseconds int DEFAULT 5000)
  RETURNS bigint LANGUAGE sql AS $$ INSERT INTO net._sent VALUES (nextval('net._req_seq'), body) RETURNING id $$;

CREATE TABLE public.pipeline_runs (
  id bigserial PRIMARY KEY, pipeline text, collection_slug text, started_at timestamptz, finished_at timestamptz,
  rows_found int, rows_written int, rows_skipped int, cursor_before text, cursor_after text, ok boolean, error text, extra jsonb);
CREATE FUNCTION public.log_pipeline_run(
  p_pipeline text, p_started_at timestamptz, p_rows_found int DEFAULT 0, p_rows_written int DEFAULT 0,
  p_rows_skipped int DEFAULT 0, p_ok boolean DEFAULT true, p_error text DEFAULT NULL,
  p_collection_slug text DEFAULT NULL, p_cursor_before text DEFAULT NULL, p_cursor_after text DEFAULT NULL,
  p_extra jsonb DEFAULT NULL) RETURNS bigint LANGUAGE sql AS
'INSERT INTO pipeline_runs (pipeline, collection_slug, started_at, finished_at, rows_found, rows_written,
   rows_skipped, cursor_before, cursor_after, ok, error, extra)
 VALUES (p_pipeline, p_collection_slug, p_started_at, clock_timestamp(), p_rows_found, p_rows_written,
   p_rows_skipped, p_cursor_before, p_cursor_after, p_ok, p_error, p_extra) RETURNING id';

CREATE TABLE public.topshot_index_unmapped_ids (
  nft_id bigint PRIMARY KEY, wallet text NOT NULL, first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(), predicted_set integer, predicted_at timestamptz,
  resolved_at timestamptz);
CREATE TABLE public.topshot_index_dune_sets (set_id_onchain integer);
CREATE TABLE public.moments (nft_id text, collection_id uuid);
CREATE TABLE public.topshot_moment_id_editions (id bigint PRIMARY KEY);
CREATE TABLE public.topshot_moment_hydrate_requests (
  request_id bigint, nft_id text, wallet text, dispatched_at timestamptz NOT NULL DEFAULT now(), outcome text);

CREATE OR REPLACE FUNCTION public.topshot_index_unmapped_dispatch(p_max integer DEFAULT 40)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_started timestamptz := clock_timestamp();
  r record; v_req bigint; v_n int := 0; v_backlog int; v_skipped int; v_unpredicted int; v_err text;
  v_resolved int; v_n1 int; v_n2 int;
  v_killed boolean := false;
  -- The stock ticks (:02 and :30): the only ticks that stamp resolved rows and count the stock.
  -- rpc.unmapped_stock_tick (on / off) overrides the clock for one session: the pin uses it, and an
  -- operator can force a stamp-and-count with SET LOCAL. Unset, or any other value, means the clock.
  v_force text := current_setting('rpc.unmapped_stock_tick', true);
  v_stock boolean := CASE v_force WHEN 'on' THEN true WHEN 'off' THEN false
                                  ELSE extract(minute FROM v_started)::int % 30 < 4 END;
  v_script text := encode(convert_to($cdc$import TopShot from 0x0b2a3299cc857e29
access(all) fun main(address: Address, id: UInt64): {String: String} {
  let acct = getAccount(address)
  let col = acct.capabilities.borrow<&{TopShot.MomentCollectionPublic}>(/public/MomentCollection) ?? panic("no collection")
  let nft = col.borrowMoment(id: id) ?? panic("no nft")
  let sub = TopShot.getMomentsSubedition(nftID: id)
  return {"setID": nft.data.setID.toString(), "playID": nft.data.playID.toString(), "serial": nft.data.serialNumber.toString(), "sub": sub == nil ? "" : sub!.toString()}
}$cdc$, 'UTF8'), 'base64');
BEGIN
  -- 2026-12-04: a queue row whose id has since been mapped was never retired, so every 4-minute tick
  -- probed all of them again: 46,939 of the 46,942 rows the dispatch read were already mapped, 141k
  -- buffers a tick to find 0 to send. Rows are now STAMPED resolved_at on the stock ticks and every
  -- tick skips a stamped row. A row is live again when the walk re-queues it (last_seen_at moves past
  -- the stamp). The dispatch keeps its three NOT EXISTS checks, so an id mapped since the last stamp
  -- is still never sent.
  -- Each step has its own block: a failure in the stock step no longer rolls back the requests the
  -- dispatch queued.
  BEGIN
    FOR r IN
      SELECT u.nft_id::text AS nft_id, u.wallet
        FROM public.topshot_index_unmapped_ids u
       WHERE (u.resolved_at IS NULL OR u.last_seen_at > u.resolved_at)
         AND NOT (u.predicted_set IS NOT NULL
                  AND (u.predicted_set < 219
                       OR EXISTS (SELECT 1 FROM public.topshot_index_dune_sets d WHERE d.set_id_onchain = u.predicted_set)))
         AND NOT EXISTS (SELECT 1 FROM public.moments m
                          WHERE m.nft_id = u.nft_id::text AND m.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd')
         AND NOT EXISTS (SELECT 1 FROM public.topshot_moment_id_editions t WHERE t.id = u.nft_id)
         AND NOT EXISTS (SELECT 1 FROM public.topshot_moment_hydrate_requests q
                          WHERE q.nft_id = u.nft_id::text
                            AND q.dispatched_at > now() - CASE
                                  WHEN q.outcome IN ('no_nft', 'no_collection') THEN interval '30 days'
                                  WHEN q.outcome IS NULL THEN interval '10 minutes'
                                  ELSE interval '1 day' END)
       ORDER BY (u.predicted_set IS NOT NULL) DESC, u.last_seen_at DESC, u.nft_id DESC
       LIMIT GREATEST(p_max, 0)
    LOOP
      v_req := net.http_post(
        url := 'https://rest-mainnet.onflow.org/v1/scripts?block_height=sealed',
        body := jsonb_build_object(
          'script', v_script,
          'arguments', jsonb_build_array(
            encode(convert_to('{"type":"Address","value":"' || r.wallet || '"}', 'UTF8'), 'base64'),
            encode(convert_to('{"type":"UInt64","value":"' || r.nft_id || '"}', 'UTF8'), 'base64'))),
        headers := '{"Content-Type":"application/json"}'::jsonb,
        timeout_milliseconds := 20000);
      INSERT INTO public.topshot_moment_hydrate_requests (request_id, nft_id, wallet) VALUES (v_req, r.nft_id, r.wallet);
      v_n := v_n + 1;
    END LOOP;
  EXCEPTION WHEN query_canceled OR OTHERS THEN
    v_err := 'dispatch: ' || left(SQLERRM, 280);
    -- the block rolled back: nothing it queued stayed queued
    v_n := 0;
    -- After a statement_timeout kill the timer is not re-armed, so nothing unbounded may run: the
    -- stock step is skipped.
    v_killed := (SQLSTATE = '57014');
  END;

  -- 2026-10-17: the stock work (~1.15 M buffers) runs on the :02/:30 ticks only; other ticks log NULL,
  -- never 0.
  IF v_stock AND NOT v_killed THEN
    BEGIN
      -- Stamp every live row whose id is now mapped (the daily id map, or moments). Two statements,
      -- each one indexed probe per live row, the plan the stock count used.
      UPDATE public.topshot_index_unmapped_ids u
         SET resolved_at = clock_timestamp()
       WHERE (u.resolved_at IS NULL OR u.last_seen_at > u.resolved_at)
         AND EXISTS (SELECT 1 FROM public.topshot_moment_id_editions t WHERE t.id = u.nft_id);
      GET DIAGNOSTICS v_n1 = ROW_COUNT;
      UPDATE public.topshot_index_unmapped_ids u
         SET resolved_at = clock_timestamp()
       WHERE (u.resolved_at IS NULL OR u.last_seen_at > u.resolved_at)
         AND EXISTS (SELECT 1 FROM public.moments m
                      WHERE m.nft_id = u.nft_id::text AND m.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd');
      GET DIAGNOSTICS v_n2 = ROW_COUNT;

      -- The stock is what is still live after the stamp above, in this same block: a live row is one
      -- that is in neither map as of this tick, so the counts need no second pass over the maps.
      SELECT count(*) FILTER (WHERE NOT skippable),
             count(*) FILTER (WHERE skippable),
             count(*) FILTER (WHERE predicted_at IS NULL)
        INTO v_backlog, v_skipped, v_unpredicted
        FROM (
          SELECT u.predicted_at,
                 (u.predicted_set IS NOT NULL
                  AND (u.predicted_set < 219
                       OR EXISTS (SELECT 1 FROM public.topshot_index_dune_sets d WHERE d.set_id_onchain = u.predicted_set))) AS skippable
            FROM public.topshot_index_unmapped_ids u
           WHERE (u.resolved_at IS NULL OR u.last_seen_at > u.resolved_at)
        ) x;
      -- assigned last: a step that fails above leaves every stock figure NULL
      v_resolved := v_n1 + v_n2;
    EXCEPTION WHEN query_canceled OR OTHERS THEN
      v_err := coalesce(v_err || ' | ', '') || 'stock: ' || left(SQLERRM, 280);
      -- the stamps rolled back with the block and nothing was counted: every stock figure is still NULL
    END;
  END IF;

  PERFORM public.log_pipeline_run('topshot-index-unmapped-hydrate', v_started, v_backlog, v_n, v_skipped,
    v_err IS NULL, v_err, 'nba_top_shot', NULL, NULL,
    jsonb_build_object('dispatched', v_n, 'backlog', v_backlog, 'skipped_predicted_uncovered', v_skipped,
                       'unpredicted', v_unpredicted, 'resolved_stamped', v_resolved,
                       'stock_skipped', (v_stock AND v_killed), 'via', 'pg_cron',
                       'duration_ms', (extract(epoch FROM clock_timestamp() - v_started) * 1000)::int));
  RETURN jsonb_build_object('dispatched', v_n, 'backlog', v_backlog, 'skipped_predicted_uncovered', v_skipped,
                            'unpredicted', v_unpredicted, 'resolved_stamped', v_resolved, 'error', v_err);
END
$function$;

-- ── Fixtures ──────────────────────────────────────────────────────────────────────────────────────
INSERT INTO topshot_index_dune_sets VALUES (250);
INSERT INTO topshot_index_unmapped_ids (nft_id, wallet, last_seen_at, predicted_set, predicted_at, resolved_at) VALUES
  (1001, '0x0000000000001001', now() - interval '1 hour',  NULL, NULL, NULL),                      -- open, unpredicted
  (1002, '0x0000000000001002', now() - interval '3 hours', 300,  now(), NULL),                     -- open, predicted into a covered set
  (1003, '0x0000000000001003', now() - interval '1 hour',  100,  now(), NULL),                     -- predicted below 219: never sent
  (1004, '0x0000000000001004', now() - interval '1 hour',  250,  now(), NULL),                     -- predicted into a Dune set: never sent
  (1005, '0x0000000000001005', now() - interval '1 hour',  NULL, NULL, NULL),                      -- in the id map, not stamped yet
  (1006, '0x0000000000001006', now() - interval '1 hour',  NULL, NULL, NULL),                      -- in moments (Top Shot), not stamped yet
  (1007, '0x0000000000001007', now() - interval '2 hours', NULL, NULL, NULL),                      -- in moments under ANOTHER collection only
  (1008, '0x0000000000001008', now() - interval '2 days',  NULL, NULL, now() - interval '1 day'),  -- stamped, in neither map any more
  (1009, '0x0000000000001009', now() - interval '4 hours', NULL, NULL, now() - interval '2 days'), -- stamped, then re-queued by the walk
  (1010, '0x0000000000001010', now() - interval '1 hour',  NULL, NULL, NULL),                      -- request in flight
  (1011, '0x0000000000001011', now() - interval '1 hour',  NULL, NULL, NULL),                      -- chain said no_nft 10 days ago
  (1012, '0x0000000000001012', now() - interval '5 hours', NULL, NULL, NULL),                      -- an answered request 2 days old
  (1013, '0x0000000000001013', now() - interval '1 hour',  100,  now(), NULL);                     -- skippable AND in the id map
INSERT INTO topshot_moment_id_editions VALUES (1005), (1013);
INSERT INTO moments VALUES ('1006', '95f28a17-224a-4025-96ad-adf8a4c63bfd'), ('1007', 'dee28451-5d62-409e-a1ad-a83f763ac070');
INSERT INTO topshot_moment_hydrate_requests (request_id, nft_id, wallet, dispatched_at, outcome) VALUES
  (1, '1010', 'w', now() - interval '5 minutes', NULL),
  (2, '1011', 'w', now() - interval '10 days', 'no_nft'),
  (3, '1012', 'w', now() - interval '2 days', 'ok');

CREATE FUNCTION pg_temp.sent_ids() RETURNS text LANGUAGE sql AS
$$ SELECT coalesce(string_agg(nft_id, ',' ORDER BY nft_id::bigint), '') FROM topshot_moment_hydrate_requests WHERE request_id >= 100 $$;
CREATE FUNCTION pg_temp.last_run() RETURNS pipeline_runs LANGUAGE sql AS
$$ SELECT * FROM pipeline_runs WHERE pipeline = 'topshot-index-unmapped-hydrate' ORDER BY id DESC LIMIT 1 $$;

-- ── 1. An ordinary tick: who is sent, in what order; nothing stamped, counts NULL ─────────────────
SET LOCAL rpc.unmapped_stock_tick = 'off';
SELECT public.topshot_index_unmapped_dispatch(1);
SELECT _assert_eq(pg_temp.sent_ids(), '1002', '1. with room for one, the predicted-indexable id goes first');
SELECT public.topshot_index_unmapped_dispatch(60);
SELECT _assert_eq(pg_temp.sent_ids(), '1001,1002,1007,1009,1012',
  '1. sent: open ids, the id held in moments by another collection only, the re-queued stamped row, the id whose last answer is 2 days old; never the mapped, the skippable, the stamped, the in-flight or the no_nft');
SELECT _assert_eq((SELECT count(*)::text FROM net._sent), '5', '1. one chain request per id sent');
SELECT _assert_eq((SELECT rows_written::text FROM pg_temp.last_run()), '4', '1. rows_written is what this tick queued');
SELECT _assert((SELECT ok AND error IS NULL FROM pg_temp.last_run()), '1. a clean tick is ok');
SELECT _assert((SELECT rows_found IS NULL AND rows_skipped IS NULL
                   AND jsonb_typeof(extra->'backlog') = 'null' AND jsonb_typeof(extra->'resolved_stamped') = 'null'
                   AND (extra->>'stock_skipped')::boolean IS FALSE
                  FROM pg_temp.last_run()), '1. a tick that is not a stock tick logs the counts as NULL, never 0');
SELECT _assert_eq((SELECT count(*)::text FROM topshot_index_unmapped_ids WHERE resolved_at > now() - interval '1 hour'), '0',
  '1. a tick that is not a stock tick stamps nothing');

-- ── 2. The stock tick stamps what is mapped and counts what is live ───────────────────────────────
SET LOCAL rpc.unmapped_stock_tick = 'on';
SELECT public.topshot_index_unmapped_dispatch(60);
SELECT _assert_eq((SELECT string_agg(nft_id::text, ',' ORDER BY nft_id) FROM topshot_index_unmapped_ids
                    WHERE resolved_at > now() - interval '1 hour'), '1005,1006,1013',
  '2. stamped: the two ids in the id map and the id in moments for Top Shot; not the id another collection holds');
SELECT _assert_eq((SELECT extra->>'resolved_stamped' FROM pg_temp.last_run()), '3', '2. resolved_stamped is the rows stamped');
-- live after the stamp: 1001 1002 1003 1004 1007 1009 1010 1011 1012 (1008 keeps its old stamp)
SELECT _assert_eq((SELECT rows_found::text FROM pg_temp.last_run()), '7', '2. backlog: live rows not predicted into an uncovered set');
SELECT _assert_eq((SELECT rows_skipped::text FROM pg_temp.last_run()), '2', '2. skipped: live rows predicted into an uncovered set');
SELECT _assert_eq((SELECT extra->>'unpredicted' FROM pg_temp.last_run()), '6', '2. unpredicted: live rows with no prediction yet');
SELECT _assert_eq((SELECT rows_written::text FROM pg_temp.last_run()), '0', '2. nothing new to send: every open id has a request in flight');
SELECT public.topshot_index_unmapped_dispatch(60);
SELECT _assert_eq((SELECT extra->>'resolved_stamped' FROM pg_temp.last_run()), '0', '2. a second stock tick stamps nothing again');
SELECT _assert_eq((SELECT rows_found::text || '/' || rows_skipped::text FROM pg_temp.last_run()), '7/2', '2. and counts the same stock');
-- the walk re-queues a stamped row while its id is still mapped: stamped again, not sent
UPDATE topshot_index_unmapped_ids SET last_seen_at = clock_timestamp() WHERE nft_id = 1005;
SELECT public.topshot_index_unmapped_dispatch(60);
SELECT _assert_eq((SELECT extra->>'resolved_stamped' FROM pg_temp.last_run()), '1', '2. a re-queued row whose id is still mapped is stamped again');
SELECT _assert_eq(pg_temp.sent_ids(), '1001,1002,1007,1009,1012', '2. and was never sent');

-- ── 3. An error in the stock step keeps what the dispatch queued ──────────────────────────────────
CREATE FUNCTION pg_temp.queue_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('pin.queue', true) = 'raise' THEN RAISE EXCEPTION 'pin: stamp refused'; END IF;
  IF current_setting('pin.queue', true) = 'slow' THEN PERFORM pg_sleep(3); END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER queue_guard BEFORE UPDATE ON topshot_index_unmapped_ids FOR EACH ROW EXECUTE FUNCTION pg_temp.queue_guard();
CREATE FUNCTION pg_temp.request_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('pin.request', true) = 'raise' AND NEW.nft_id = '1022' THEN RAISE EXCEPTION 'pin: request refused'; END IF;
  IF current_setting('pin.request', true) = 'slow' THEN PERFORM pg_sleep(3); END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER request_guard BEFORE INSERT ON topshot_moment_hydrate_requests FOR EACH ROW EXECUTE FUNCTION pg_temp.request_guard();

INSERT INTO topshot_index_unmapped_ids (nft_id, wallet) VALUES (1020, '0x0000000000001020'), (1030, '0x0000000000001030');
INSERT INTO topshot_moment_id_editions VALUES (1030);  -- something for the stamp to touch
SET LOCAL pin.queue = 'raise';
SELECT public.topshot_index_unmapped_dispatch(60);
SET LOCAL pin.queue = 'off';
SELECT _assert_eq(pg_temp.sent_ids(), '1001,1002,1007,1009,1012,1020', '3. the request queued before a failed stock step stays queued');
SELECT _assert((SELECT NOT ok AND error LIKE 'stock: %pin: stamp refused%' FROM pg_temp.last_run()), '3. the failed stock step is logged as a failure and named');
SELECT _assert_eq((SELECT rows_written::text FROM pg_temp.last_run()), '1', '3. rows_written still counts the request that stayed');
SELECT _assert((SELECT rows_found IS NULL AND rows_skipped IS NULL AND jsonb_typeof(extra->'resolved_stamped') = 'null'
                  FROM pg_temp.last_run()), '3. a failed stock step logs no counts and no stamps');
SELECT _assert((SELECT resolved_at IS NULL FROM topshot_index_unmapped_ids WHERE nft_id = 1030), '3. and its stamps rolled back');

-- ── 4. A statement_timeout kill in the stock step keeps what the dispatch queued ──────────────────
INSERT INTO topshot_index_unmapped_ids (nft_id, wallet) VALUES (1021, '0x0000000000001021');
SET LOCAL pin.queue = 'slow';
SET LOCAL statement_timeout = '800ms';
SELECT public.topshot_index_unmapped_dispatch(60);
SET LOCAL statement_timeout = 0;
SET LOCAL pin.queue = 'off';
SELECT _assert_eq(pg_temp.sent_ids(), '1001,1002,1007,1009,1012,1020,1021', '4. the request queued before a killed stock step stays queued');
SELECT _assert((SELECT NOT ok AND error LIKE 'stock: %statement timeout%' FROM pg_temp.last_run()), '4. the kill is caught, logged as a failure and named');
SELECT _assert((SELECT rows_written = 1 AND rows_found IS NULL FROM pg_temp.last_run()), '4. one request written, no counts');

-- ── 5. A kill in the dispatch: nothing stays queued and the stock step does not run ───────────────
INSERT INTO topshot_index_unmapped_ids (nft_id, wallet) VALUES (1022, '0x0000000000001022');
SET LOCAL pin.request = 'slow';
SET LOCAL statement_timeout = '800ms';
SELECT public.topshot_index_unmapped_dispatch(60);
SET LOCAL statement_timeout = 0;
SET LOCAL pin.request = 'off';
SELECT _assert_eq(pg_temp.sent_ids(), '1001,1002,1007,1009,1012,1020,1021', '5. a killed dispatch queues nothing');
SELECT _assert((SELECT NOT ok AND error LIKE 'dispatch: %statement timeout%' AND error NOT LIKE '%stock:%' FROM pg_temp.last_run()),
  '5. the kill is caught, logged as a failure and named');
SELECT _assert_eq((SELECT rows_written::text FROM pg_temp.last_run()), '0', '5. rows_written is 0: the block rolled back');
SELECT _assert((SELECT (extra->>'stock_skipped')::boolean AND rows_found IS NULL FROM pg_temp.last_run()), '5. the stock step is skipped and says so');
SELECT _assert((SELECT resolved_at IS NULL FROM topshot_index_unmapped_ids WHERE nft_id = 1030), '5. nothing was stamped after the kill');

-- ── 6. An error in the dispatch that is not a kill: the stock step still runs ─────────────────────
-- 1023 sorts ahead of 1022, so one request is queued before the failure and rolls back with it
INSERT INTO topshot_index_unmapped_ids (nft_id, wallet) VALUES (1023, '0x0000000000001023');
SET LOCAL pin.request = 'raise';
SELECT public.topshot_index_unmapped_dispatch(60);
SET LOCAL pin.request = 'off';
SELECT _assert((SELECT NOT ok AND error LIKE 'dispatch: %pin: request refused%' FROM pg_temp.last_run()), '6. the failed dispatch is logged and named');
SELECT _assert((SELECT rows_written = 0 AND rows_found IS NOT NULL AND (extra->>'resolved_stamped')::int = 1
                   AND (extra->>'stock_skipped')::boolean IS FALSE FROM pg_temp.last_run()),
  '6. rows_written is 0 though one request was queued before the failure; the stock step ran: one row stamped, the stock counted');
SELECT _assert((SELECT resolved_at IS NOT NULL FROM topshot_index_unmapped_ids WHERE nft_id = 1030), '6. the mapped row is stamped');

-- ── 7. The clock decides when the override is unset ───────────────────────────────────────────────
RESET rpc.unmapped_stock_tick;
SELECT public.topshot_index_unmapped_dispatch(0);
SELECT _assert((SELECT (rows_found IS NOT NULL) = (extract(minute FROM started_at)::int IN (0, 1, 2, 3, 30, 31, 32, 33))
                  FROM pg_temp.last_run()), '7. with no override the stock is counted on minutes 0-3 and 30-33 only');
SELECT _assert_eq(pg_temp.sent_ids(), '1001,1002,1007,1009,1012,1020,1021', '7. p_max = 0 sends nothing');

ROLLBACK;
