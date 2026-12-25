-- DB invariant: public.run_sold_pack_opener_names — asks Dapper for the usernames of
-- wallets that opened a pack a saved wallet sold, 25 at a time, and (since 2026-12-24)
-- finds them by walking the DUE part of sold_pack_work instead of every sold pack.
-- Claims it must keep:
--
--   1. Only DUE packs are examined, and each examined pack is re-scheduled: a run that
--      follows at once examines nothing. (The old body re-derived ~44k packs every run:
--      49 s warm, killed at the 120 s cap about one run in eight.)
--   2. The re-schedule says what was found: no rip -> 24 h (7 days once the pack has been
--      on the list a week); opener has a username -> 30 days; opener looked up with no
--      name -> 14 days after that attempt; opener asked this run -> 6 h.
--   3. An opener with no username row, or a nameless row last tried over 14 days ago, is
--      asked; one tried 3 days ago is not. The sold-container search's openers are asked
--      too. An address that is not a Flow address is never asked.
--   4. At most 25 names a run. A candidate the cap left out STAYS DUE and is asked by a
--      later run; it is never pushed out unasked.
--   5. While the username lane has a request in flight nothing is examined, asked or
--      re-scheduled, and the run says so (packs_examined is NULL, not 0).
--   6. A failed ask fails the run (ok = false, the error recorded) and rolls the
--      re-scheduling back with it. A statement-timeout kill (57014) is recorded the same
--      way: the handler names query_canceled.
--   7. At most 6,000 packs are examined in one run.
--
-- The function DDL below is VERBATIM from the committed migration
-- (supabase/migrations/20261225191607_audit_20261224_sold_pack_opener_names_reads_the_work_list_and_allday_naming_off_minute_27.sql).
-- __tests__/db-invariants-drift-guard.test.ts fails CI on drift.
--
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE TABLE public.sold_pack_work (
  collection_id  uuid NOT NULL,
  pack_nft_id    text NOT NULL,
  depth          integer NOT NULL DEFAULT 0,
  first_seen_at  timestamptz NOT NULL DEFAULT now(),
  read_next_at   timestamptz NOT NULL DEFAULT now(),
  seed_next_at   timestamptz NOT NULL DEFAULT now(),
  names_next_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (collection_id, pack_nft_id)
);
CREATE INDEX sold_pack_work_names_next_idx ON public.sold_pack_work (names_next_at);
CREATE TABLE public.pack_rips (pack_nft_id text PRIMARY KEY, opener_address text);
CREATE TABLE public.wallet_usernames (wallet_addr text PRIMARY KEY, username text, last_attempted_at timestamptz);
CREATE TABLE public.member_wallet_username_requests (request_id bigint, wallets text[], dispatched_at timestamptz DEFAULT now(), drained_at timestamptz);
CREATE TABLE public.sold_container_open_search (pack_nft_id text PRIMARY KEY, opener_address text);
CREATE TABLE public.pipeline_runs_stub (pipeline text, ok boolean, extra jsonb);
CREATE FUNCTION public.log_pipeline_run(p_pipeline text, p_ok boolean, p_extra jsonb)
RETURNS void LANGUAGE sql AS $$ INSERT INTO public.pipeline_runs_stub VALUES (p_pipeline, p_ok, p_extra) $$;
CREATE FUNCTION public.atlas_public_base(p_product text, p_lane text) RETURNS text LANGUAGE sql AS $$ SELECT 'https://atlas.test/' $$;
CREATE FUNCTION public.atlas_market_headers(p_product text) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;

-- pg_net stand-in: http_post records the call and returns an id; the switch makes it fail or stall.
CREATE SCHEMA IF NOT EXISTS net;
CREATE TABLE net.calls_t (id bigint, body jsonb);
CREATE TABLE net.switch_t (mode text);
INSERT INTO net.switch_t VALUES ('ok');
CREATE SEQUENCE net.req_seq_t START 7000;
CREATE FUNCTION net.http_post(url text, body jsonb, headers jsonb, timeout_milliseconds integer)
RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE v bigint := nextval('net.req_seq_t'); m text := (SELECT mode FROM net.switch_t);
BEGIN
  IF m = 'fail' THEN RAISE EXCEPTION 'atlas unreachable'; END IF;
  IF m = 'stall' THEN PERFORM pg_sleep(5); END IF;
  INSERT INTO net.calls_t VALUES (v, body);
  RETURN v;
END $$;

CREATE OR REPLACE FUNCTION public.run_sold_pack_opener_names()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $fn$
DECLARE
  c_batch constant integer := 6000;
  v_wallets text[]; v_names integer := 0; v_names_err text;
  v_examined integer; v_still_due integer; v_in_flight boolean;
BEGIN
  -- openers of sold packs with no username on record: one Atlas profile batch (<= 25) per run,
  -- dispatched into member_wallet_username_requests so resolve_member_wallet_usernames_via_atlas
  -- (pg_cron rpc-member-wallet-usernames-atlas) collects it and writes wallet_usernames -- only when
  -- that lane has nothing in flight, so it never doubles its request rate.
  --
  -- The packs come from sold_pack_work, DUE ones only (names_next_at), at most c_batch a run, and
  -- each examined pack is re-scheduled in the same statement (header of 20261224 migration).
  BEGIN
    v_in_flight := EXISTS (SELECT 1 FROM public.member_wallet_username_requests WHERE drained_at IS NULL);
    IF NOT v_in_flight THEN
      WITH due AS MATERIALIZED (
        SELECT w.collection_id, w.pack_nft_id, w.first_seen_at
          FROM public.sold_pack_work w
         WHERE w.names_next_at <= now()
         ORDER BY w.names_next_at, w.collection_id, w.pack_nft_id
         LIMIT c_batch
      ), seen AS MATERIALIZED (
        SELECT d.collection_id, d.pack_nft_id, d.first_seen_at, r.opener_address AS w,
               wu.wallet_addr IS NOT NULL AS has_row, wu.username, wu.last_attempted_at
          FROM due d
          LEFT JOIN LATERAL (SELECT r0.opener_address FROM public.pack_rips r0
                              WHERE r0.pack_nft_id = d.pack_nft_id LIMIT 1) r ON true
          LEFT JOIN public.wallet_usernames wu ON wu.wallet_addr = r.opener_address
      ), cand AS MATERIALIZED (
        SELECT o.w
          FROM (
            SELECT s.w FROM seen s
             WHERE s.w ~ '^0x[0-9a-f]{16}$'
               AND (NOT s.has_row
                    OR (s.username IS NULL AND (s.last_attempted_at IS NULL OR s.last_attempted_at < now() - interval '14 days')))
            UNION
            SELECT c.opener_address
              FROM public.sold_container_open_search c
              LEFT JOIN public.wallet_usernames wu ON wu.wallet_addr = c.opener_address
             WHERE c.opener_address ~ '^0x[0-9a-f]{16}$'
               AND (wu.wallet_addr IS NULL
                    OR (wu.username IS NULL AND (wu.last_attempted_at IS NULL OR wu.last_attempted_at < now() - interval '14 days')))
          ) o
         ORDER BY o.w
         LIMIT 25
      ), upd AS (
        UPDATE public.sold_pack_work t
           SET names_next_at = CASE
                 WHEN s.w IS NULL THEN
                   now() + CASE WHEN s.first_seen_at < now() - interval '7 days'
                                THEN interval '7 days' ELSE interval '24 hours' END
                 WHEN s.w !~ '^0x[0-9a-f]{16}$' THEN now() + interval '30 days'
                 WHEN s.has_row AND s.username IS NOT NULL THEN now() + interval '30 days'
                 WHEN s.has_row AND s.username IS NULL AND s.last_attempted_at >= now() - interval '14 days'
                   THEN s.last_attempted_at + interval '14 days'
                 WHEN s.w IN (SELECT c.w FROM cand c) THEN now() + interval '6 hours'
                 ELSE now()  -- a candidate the 25-name cap left out: still due, behind the older stamps
               END
          FROM seen s
         WHERE t.collection_id = s.collection_id AND t.pack_nft_id = s.pack_nft_id
        RETURNING 1
      )
      SELECT (SELECT array_agg(c.w ORDER BY c.w) FROM cand c), (SELECT count(*) FROM upd)
        INTO v_wallets, v_examined;

      IF v_wallets IS NOT NULL THEN
        INSERT INTO public.member_wallet_username_requests (request_id, wallets)
        VALUES (net.http_post(
                  url := public.atlas_public_base('nba', 'run_sold_pack_opener_names') || 'ProfileService/SearchUserProfiles',
                  body := jsonb_build_object('product', 'nba', 'flow_addresses', to_jsonb(v_wallets)),
                  headers := public.atlas_market_headers('nba'),
                  timeout_milliseconds := 15000),
                v_wallets);
        v_names := cardinality(v_wallets);
      END IF;
    END IF;
    SELECT count(*) INTO v_still_due FROM public.sold_pack_work WHERE names_next_at <= now();
  EXCEPTION WHEN query_canceled OR OTHERS THEN
    -- the block's writes are rolled back with it: no pack was re-scheduled on a run that failed
    v_names_err := left(SQLERRM, 300);
    v_names := 0;
    v_examined := NULL;
    v_still_due := NULL;
  END;

  PERFORM public.log_pipeline_run('sold-pack-opener-names', v_names_err IS NULL,
    jsonb_build_object('opener_names_asked', v_names, 'packs_examined', v_examined, 'packs_still_due', v_still_due,
                       'lane_in_flight', v_in_flight, 'error', v_names_err, 'via', 'pg_cron'));
  RETURN jsonb_build_object('opener_names_asked', v_names, 'packs_examined', v_examined, 'packs_still_due', v_still_due,
                            'lane_in_flight', v_in_flight, 'error', v_names_err);
END
$fn$;

-- ── fixtures ────────────────────────────────────────────────────────────────
-- collection ids are opaque here
INSERT INTO public.sold_pack_work (collection_id, pack_nft_id, first_seen_at, names_next_at) VALUES
  ('00000000-0000-0000-0000-0000000000a1', '101', now() - interval '30 days', now() - interval '1 hour'),  -- no rip, old on the list
  ('00000000-0000-0000-0000-0000000000a1', '102', now() - interval '2 days',  now() - interval '1 hour'),  -- no rip, new on the list
  ('00000000-0000-0000-0000-0000000000a1', '103', now() - interval '30 days', now() - interval '1 hour'),  -- opener has a username
  ('00000000-0000-0000-0000-0000000000a1', '104', now() - interval '30 days', now() - interval '1 hour'),  -- opener never looked up
  ('00000000-0000-0000-0000-0000000000a1', '105', now() - interval '30 days', now() - interval '1 hour'),  -- nameless, tried 3 days ago
  ('00000000-0000-0000-0000-0000000000a1', '106', now() - interval '30 days', now() - interval '1 hour'),  -- nameless, tried 20 days ago
  ('00000000-0000-0000-0000-0000000000a1', '107', now() - interval '30 days', now() - interval '1 hour'),  -- opener is not a Flow address
  ('00000000-0000-0000-0000-0000000000a1', '108', now() - interval '30 days', now() + interval '5 days');  -- NOT due
INSERT INTO public.pack_rips VALUES
  ('103', '0x00000000000000a3'), ('104', '0x00000000000000a4'), ('105', '0x00000000000000a5'),
  ('106', '0x00000000000000a6'), ('107', 'not-a-flow-address'), ('108', '0x00000000000000a8');
INSERT INTO public.wallet_usernames VALUES
  ('0x00000000000000a3', 'named', now() - interval '40 days'),
  ('0x00000000000000a5', NULL, now() - interval '3 days'),
  ('0x00000000000000a6', NULL, now() - interval '20 days');
INSERT INTO public.sold_container_open_search VALUES ('900', '0x00000000000000c1'), ('901', '0x00000000000000a3');

-- ── 5. in flight: nothing examined, asked or re-scheduled ───────────────────
INSERT INTO public.member_wallet_username_requests (request_id, wallets) VALUES (1, ARRAY['0xfeed']);
SELECT public.run_sold_pack_opener_names();
SELECT _assert_eq((SELECT count(*) FROM net.calls_t)::text, '0', '5: no ask while the lane is in flight');
SELECT _assert_eq((SELECT count(*) FROM public.sold_pack_work WHERE names_next_at <= now())::text, '7', '5: nothing re-scheduled while in flight');
SELECT _assert((SELECT extra->'packs_examined' = 'null'::jsonb AND (extra->>'lane_in_flight')::boolean AND ok FROM public.pipeline_runs_stub ORDER BY ctid DESC LIMIT 1),
  '5: an in-flight run says it examined nothing (NULL, not 0)');
UPDATE public.member_wallet_username_requests SET drained_at = now();

-- ── 6a. a failed ask fails the run and re-schedules nothing ─────────────────
UPDATE net.switch_t SET mode = 'fail';
SELECT public.run_sold_pack_opener_names();
SELECT _assert((SELECT NOT ok AND extra->>'error' LIKE '%atlas unreachable%' AND extra->>'opener_names_asked' = '0'
                       AND extra->'packs_examined' = 'null'::jsonb
                  FROM public.pipeline_runs_stub ORDER BY ctid DESC LIMIT 1),
  '6: a failed ask is ok=false with its error, 0 asked, and no examined count');
SELECT _assert_eq((SELECT count(*) FROM public.sold_pack_work WHERE names_next_at <= now())::text, '7', '6: the re-scheduling rolled back with the failed ask');
SELECT _assert_eq((SELECT count(*) FROM public.member_wallet_username_requests WHERE drained_at IS NULL)::text, '0', '6: no request row for an ask that failed');
UPDATE net.switch_t SET mode = 'ok';

-- ── 6b. a statement-timeout kill is caught and recorded (57014) ─────────────
UPDATE net.switch_t SET mode = 'stall';
SET LOCAL statement_timeout = '300ms';
SELECT public.run_sold_pack_opener_names();
SET LOCAL statement_timeout = 0;
SELECT _assert((SELECT NOT ok AND extra->>'error' ILIKE '%statement timeout%' FROM public.pipeline_runs_stub ORDER BY ctid DESC LIMIT 1),
  '6: a 57014 kill is recorded as a failed run, not lost');
SELECT _assert_eq((SELECT count(*) FROM public.sold_pack_work WHERE names_next_at <= now())::text, '7', '6: a killed run re-scheduled nothing');
UPDATE net.switch_t SET mode = 'ok';

-- ── 1-3. one good run ───────────────────────────────────────────────────────
SELECT public.run_sold_pack_opener_names();
SELECT _assert_eq((SELECT body->'flow_addresses' FROM net.calls_t ORDER BY id DESC LIMIT 1)::text,
  '["0x00000000000000a4", "0x00000000000000a6", "0x00000000000000c1"]',
  '3: asked = never looked up + nameless tried 20 days ago + the container search''s opener; not the named one, not the one tried 3 days ago, not a non-Flow address');
SELECT _assert((SELECT ok AND extra->>'opener_names_asked' = '3' AND extra->>'packs_examined' = '7' AND extra->>'packs_still_due' = '0'
                  FROM public.pipeline_runs_stub ORDER BY ctid DESC LIMIT 1),
  '1: the run examined the 7 due packs (not the one scheduled 5 days out), asked 3, left none due');
SELECT _assert((SELECT names_next_at BETWEEN now() + interval '6 days 23 hours' AND now() + interval '7 days 1 hour' FROM public.sold_pack_work WHERE pack_nft_id = '101'), '2: no rip, on the list a month -> 7 days');
SELECT _assert((SELECT names_next_at BETWEEN now() + interval '23 hours' AND now() + interval '25 hours' FROM public.sold_pack_work WHERE pack_nft_id = '102'), '2: no rip, new on the list -> 24 h');
SELECT _assert((SELECT names_next_at BETWEEN now() + interval '29 days' AND now() + interval '31 days' FROM public.sold_pack_work WHERE pack_nft_id = '103'), '2: opener has a username -> 30 days');
SELECT _assert((SELECT names_next_at BETWEEN now() + interval '5 hours' AND now() + interval '7 hours' FROM public.sold_pack_work WHERE pack_nft_id = '104'), '2: opener asked this run -> 6 h');
SELECT _assert((SELECT names_next_at BETWEEN now() + interval '10 days 23 hours' AND now() + interval '11 days 1 hour' FROM public.sold_pack_work WHERE pack_nft_id = '105'), '2: nameless, tried 3 days ago -> 14 days after that attempt');
SELECT _assert((SELECT names_next_at BETWEEN now() + interval '5 hours' AND now() + interval '7 hours' FROM public.sold_pack_work WHERE pack_nft_id = '106'), '2: nameless, tried 20 days ago -> asked, 6 h');
SELECT _assert((SELECT names_next_at BETWEEN now() + interval '29 days' AND now() + interval '31 days' FROM public.sold_pack_work WHERE pack_nft_id = '107'), '2: opener is not a Flow address -> 30 days, never asked');
SELECT _assert((SELECT names_next_at BETWEEN now() + interval '4 days 23 hours' AND now() + interval '5 days 1 hour' FROM public.sold_pack_work WHERE pack_nft_id = '108'), '1: a pack that was not due is untouched');

-- a run straight after examines nothing (the lane drains first)
UPDATE public.member_wallet_username_requests SET drained_at = now();
INSERT INTO public.wallet_usernames VALUES ('0x00000000000000c1', 'boxer', now());
SELECT public.run_sold_pack_opener_names();
SELECT _assert((SELECT ok AND extra->>'packs_examined' = '0' AND extra->>'opener_names_asked' = '0' FROM public.pipeline_runs_stub ORDER BY ctid DESC LIMIT 1),
  '1: with nothing due the next run examines 0 packs and asks nothing');

-- ── 4. the 25-name cap leaves the rest DUE, and a later run asks them ───────
INSERT INTO public.sold_pack_work (collection_id, pack_nft_id, first_seen_at, names_next_at)
SELECT '00000000-0000-0000-0000-0000000000a1', (2000 + g)::text, now() - interval '30 days', now() - interval '1 hour' FROM generate_series(1, 40) g;
INSERT INTO public.pack_rips SELECT (2000 + g)::text, '0x' || lpad(to_hex(4096 + g), 16, '0') FROM generate_series(1, 40) g;
SELECT public.run_sold_pack_opener_names();
SELECT _assert_eq((SELECT jsonb_array_length(body->'flow_addresses') FROM net.calls_t ORDER BY id DESC LIMIT 1)::text, '25', '4: at most 25 names a run');
SELECT _assert_eq((SELECT count(*) FROM public.sold_pack_work WHERE pack_nft_id::int > 2000 AND names_next_at <= now())::text, '15',
  '4: the 15 candidates the cap left out are still due');
SELECT _assert((SELECT extra->>'packs_still_due' = '15' FROM public.pipeline_runs_stub ORDER BY ctid DESC LIMIT 1), '4: and the run reports them as still due');
UPDATE public.member_wallet_username_requests SET drained_at = now();
SELECT public.run_sold_pack_opener_names();
SELECT _assert_eq((SELECT jsonb_array_length(body->'flow_addresses') FROM net.calls_t ORDER BY id DESC LIMIT 1)::text, '15', '4: the next run asks the 15 that were left out');
SELECT _assert_eq((SELECT count(DISTINCT a) FROM net.calls_t c, jsonb_array_elements_text(c.body->'flow_addresses') a WHERE a LIKE '0x00000000000010%')::text, '40',
  '4: across the two runs every one of the 40 openers was asked exactly once each');
SELECT _assert_eq((SELECT count(*) FROM net.calls_t c, jsonb_array_elements_text(c.body->'flow_addresses') a WHERE a LIKE '0x00000000000010%')::text, '40',
  '4: and none was asked twice');

-- ── 7. at most 6,000 packs a run ────────────────────────────────────────────
UPDATE public.member_wallet_username_requests SET drained_at = now();
INSERT INTO public.sold_pack_work (collection_id, pack_nft_id, first_seen_at, names_next_at)
SELECT '00000000-0000-0000-0000-0000000000a1', (100000 + g)::text, now() - interval '30 days', now() - interval '2 hours' FROM generate_series(1, 6100) g;
SELECT public.run_sold_pack_opener_names();
SELECT _assert((SELECT extra->>'packs_examined' = '6000' AND extra->>'packs_still_due' = '100' FROM public.pipeline_runs_stub ORDER BY ctid DESC LIMIT 1),
  '7: 6,100 due -> 6,000 examined, 100 still due');

SELECT '✓ run_sold_pack_opener_names: due packs only, honest re-scheduling, 25-name cap keeps the rest due, failure rolls back' AS result;

ROLLBACK;
