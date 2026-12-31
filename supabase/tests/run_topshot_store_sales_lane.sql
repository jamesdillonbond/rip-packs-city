-- DB invariant: public.run_topshot_store_sales_lane — single Moments sold in Top Shot's rewards store. Pins:
--   · a Moment a saved wallet received from the store account since the store opened is asked about once, first;
--   · a sale is stored once, as a count of tickets or points, with the buyer's address and nobody's username or account id;
--   · an unknown currency or a malformed row is left out, never stored as something else;
--   · a Moment with no sale ends as read with no row (not a store sale), a failed answer does not;
--   · an edition found through a Moment is read next; sold in the last week = asked again in 12 h, ever sold for
--     tickets = in a day, else in 10 days (points alone never shortens it);
--   · a purchase seen through a Moment brings an edition read before it forward, never one read after it;
--   · a full page of new sales asks for the next page; a repeat read does not;
--   · a Moment asked again after a refused answer goes before the edition backlog;
--   · every request is logged for the 4xx alert; nothing is written to moment_acquisitions.
--
-- The function DDL below is a VERBATIM copy of the committed migration
-- (supabase/migrations/20261231194739_audit_20261231_topshot_store_points_purchases_and_quiet_editions.sql);
-- __tests__/db-invariants-drift-guard.test.ts fails CI if a copy drifts from it.
--
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE SCHEMA IF NOT EXISTS net;
CREATE TABLE net._http_response (id bigint PRIMARY KEY, status_code integer, error_msg text, content text);
CREATE SEQUENCE net.req_seq START 9000;
CREATE TABLE net.sent (id bigint, url text, body jsonb);
CREATE FUNCTION net.http_post(url text, body jsonb, headers jsonb, timeout_milliseconds integer)
RETURNS bigint LANGUAGE sql AS $$ INSERT INTO net.sent VALUES (nextval('net.req_seq'), url, body) RETURNING id $$;
CREATE FUNCTION public.atlas_public_base(p_lane text, p_product text) RETURNS text LANGUAGE sql AS $$ SELECT 'https://base/' $$;
CREATE TABLE public.atlas_ondemand_requests (request_id bigint PRIMARY KEY, fn text NOT NULL, dispatched_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.logged (pipeline text, found integer, written integer, ok boolean, err text, extra jsonb);
CREATE FUNCTION public.log_pipeline_run(p_pipeline text, p_started_at timestamptz, p_rows_found integer, p_rows_written integer, p_rows_skipped integer,
  p_ok boolean, p_error text, p_collection_slug text, p_cursor_before text, p_cursor_after text, p_extra jsonb)
RETURNS void LANGUAGE sql AS $$ INSERT INTO public.logged VALUES (p_pipeline, p_rows_found, p_rows_written, p_ok, p_error, p_extra) $$;
CREATE TABLE public.chain_arrival_probes (wallet text, nft_id bigint, from_address text, arrived_at timestamptz, status text);
CREATE TABLE public.topshot_atlas_edition_map (atlas_edition_id text);
INSERT INTO public.chain_arrival_probes VALUES
  ('0x00000000000000aa', 501, '0xe1f2a091f7bb5245', '2026-12-20 00:00+00', 'done'),
  ('0x00000000000000aa', 502, '0xe1f2a091f7bb5245', '2026-12-21 00:00+00', 'done'),
  ('0x00000000000000aa', 503, '0xe1f2a091f7bb5245', '2026-12-01 00:00+00', 'done'),
  ('0x00000000000000aa', 504, '0x00000000000000bb', '2026-12-21 00:00+00', 'done');
INSERT INTO public.topshot_atlas_edition_map VALUES ('70'), ('71');

CREATE TABLE IF NOT EXISTS public.topshot_store_sales (
  order_id          text PRIMARY KEY,
  nft_id            text NOT NULL,
  atlas_edition_id  text NOT NULL,
  serial_number     integer,
  currency          text NOT NULL CHECK (currency IN ('tickets', 'points')),
  price             bigint NOT NULL CHECK (price >= 0),
  buyer_address     text NOT NULL,
  sold_at           timestamptz NOT NULL,
  first_seen_at     timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.topshot_store_reads (
  kind          text NOT NULL CHECK (kind IN ('moment', 'edition')),
  key           text NOT NULL,
  due_at        timestamptz NOT NULL DEFAULT now(),
  next_offset   integer NOT NULL DEFAULT 0,
  request_id    bigint,
  requested_at  timestamptz,
  read_at       timestamptz,
  sales_known   integer,
  attempts      integer NOT NULL DEFAULT 0,
  last_error    text,
  PRIMARY KEY (kind, key)
);

-- >>> BEGIN verbatim >>>
CREATE OR REPLACE FUNCTION public.run_topshot_store_sales_lane(p_requests integer DEFAULT 8)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
#variable_conflict use_column
DECLARE
  c_store  constant text := '0xe1f2a091f7bb5245';
  c_opened constant timestamptz := '2026-12-11 21:00:00+00';
  c_page   constant integer := 100;
  v_started timestamptz := clock_timestamp();
  v_r record; v_body jsonb; v_err text; v_id bigint; v_total integer; v_n integer; v_new integer; v_wait interval;
  v_ok integer := 0; v_failed integer := 0; v_seen integer := 0; v_written integer := 0; v_pending integer := 0;
  v_sent integer := 0; v_seed_m integer := 0; v_seed_e integer := 0; v_more boolean;
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtextextended('run_topshot_store_sales_lane', 0)) THEN
    RETURN jsonb_build_object('ok', true, 'skipped', 'another run holds the lock');
  END IF;

  -- 1. Answers to earlier requests.
  FOR v_r IN
    SELECT q.kind, q.key, q.requested_at, q.next_offset, q.attempts, r.id AS answered, r.status_code, r.content, r.error_msg
      FROM public.topshot_store_reads q
      LEFT JOIN net._http_response r ON r.id = q.request_id
     WHERE q.request_id IS NOT NULL
  LOOP
    v_err := NULL; v_body := NULL;
    IF v_r.answered IS NULL THEN
      IF v_r.requested_at > now() - interval '5 minutes' THEN v_pending := v_pending + 1; CONTINUE; END IF;
      v_err := 'no response row';
    ELSIF v_r.status_code IS DISTINCT FROM 200 OR v_r.content IS NULL OR NOT pg_input_is_valid(v_r.content, 'jsonb') THEN
      v_err := left(format('HTTP %s %s', coalesce(v_r.status_code::text, 'none'), coalesce(v_r.error_msg, v_r.content, '')), 200);
    ELSE
      v_body := v_r.content::jsonb;
      -- the page's own total is what tells "no sales" from an answer in another shape
      IF jsonb_typeof(v_body #> '{pagination}') IS DISTINCT FROM 'object'
         OR (v_body ? 'sales' AND jsonb_typeof(v_body -> 'sales') IS DISTINCT FROM 'array') THEN
        v_err := 'answer is not a page of sales';
      END IF;
    END IF;

    IF v_err IS NOT NULL THEN
      v_failed := v_failed + 1;
      UPDATE public.topshot_store_reads
         SET request_id = NULL, attempts = v_r.attempts + 1, last_error = v_err,
             due_at = now() + least(v_r.attempts + 1, 24) * interval '10 minutes'
       WHERE kind = v_r.kind AND key = v_r.key;
      CONTINUE;
    END IF;

    v_ok := v_ok + 1;
    WITH s AS (
      SELECT x ->> 'orderId' AS order_id, x ->> 'nftId' AS nft_id, x ->> 'editionId' AS edition_id,
             CASE WHEN x ->> 'serialNumber' ~ '^\d{1,9}$' THEN (x ->> 'serialNumber')::integer END AS serial_number,
             CASE x ->> 'currencyType' WHEN 'STOREFRONT_CURRENCY_TYPE_TICKETS' THEN 'tickets'
                                       WHEN 'STOREFRONT_CURRENCY_TYPE_POINTS' THEN 'points' END AS currency,
             CASE WHEN x ->> 'price' ~ '^\d{1,15}$' THEN (x ->> 'price')::bigint END AS price,
             '0x' || regexp_replace(lower(x ->> 'buyerAddress'), '^0x', '') AS buyer,
             CASE WHEN pg_input_is_valid(x ->> 'completedAt', 'timestamptz') THEN (x ->> 'completedAt')::timestamptz END AS sold_at
        FROM jsonb_array_elements(coalesce(v_body -> 'sales', '[]'::jsonb)) x
    ), ins AS (
      INSERT INTO public.topshot_store_sales (order_id, nft_id, atlas_edition_id, serial_number, currency, price, buyer_address, sold_at)
      SELECT DISTINCT ON (order_id) order_id, nft_id, edition_id, serial_number, currency, price, buyer, sold_at
        FROM s
       WHERE order_id <> '' AND nft_id ~ '^\d+$' AND edition_id <> '' AND currency IS NOT NULL AND price IS NOT NULL
         AND buyer ~ '^0x[0-9a-f]{16}$' AND sold_at IS NOT NULL
      ON CONFLICT (order_id) DO NOTHING
      RETURNING 1
    )
    SELECT (SELECT count(*) FROM s), (SELECT count(*) FROM ins) INTO v_n, v_new;
    v_seen := v_seen + v_n; v_written := v_written + v_new;
    v_total := CASE WHEN v_body #>> '{pagination,totalCount}' ~ '^\d{1,9}$' THEN (v_body #>> '{pagination,totalCount}')::integer ELSE v_n END;

    -- an edition found through a Moment is read next, whatever its turn was, unless it was read after that sale
    IF v_r.kind = 'moment' THEN
      INSERT INTO public.topshot_store_reads AS q (kind, key, due_at)
      SELECT DISTINCT 'edition', s.atlas_edition_id, now() - interval '1 day'
        FROM public.topshot_store_sales s WHERE s.nft_id = v_r.key
      ON CONFLICT (kind, key) DO UPDATE SET due_at = EXCLUDED.due_at
        WHERE q.request_id IS NULL
          AND (q.read_at IS NULL OR q.read_at < (SELECT max(t.sold_at) FROM public.topshot_store_sales t WHERE t.nft_id = v_r.key));
      UPDATE public.topshot_store_reads
         SET request_id = NULL, read_at = v_r.requested_at, sales_known = v_total, attempts = 0, last_error = NULL, due_at = 'infinity'
       WHERE kind = 'moment' AND key = v_r.key;
    ELSE
      v_more := (v_body #>> '{pagination,hasMore}') = 'true' AND v_n > 0 AND v_new = v_n;
      -- sold this week: 12 hours; ever sold for tickets: a day (14 of the 15 sales missed by 12-31 were in one); else 10 days
      SELECT CASE WHEN max(s.sold_at) > now() - interval '7 days' THEN interval '12 hours'
                  WHEN bool_or(s.currency = 'tickets') THEN interval '1 day'
                  ELSE interval '10 days' END
        INTO v_wait FROM public.topshot_store_sales s WHERE s.atlas_edition_id = v_r.key;
      UPDATE public.topshot_store_reads
         SET request_id = NULL, read_at = v_r.requested_at, sales_known = v_total, attempts = 0, last_error = NULL,
             next_offset = CASE WHEN v_more THEN v_r.next_offset + c_page ELSE 0 END,
             due_at = CASE WHEN v_more THEN now() - interval '1 day' ELSE now() + v_wait END
       WHERE kind = 'edition' AND key = v_r.key;
    END IF;
  END LOOP;

  -- 2. New things to ask about: store arrivals every ten minutes, new editions once an hour.
  IF extract(minute FROM now())::integer % 10 = 0 OR NOT EXISTS (SELECT 1 FROM public.topshot_store_reads WHERE kind = 'moment') THEN
    INSERT INTO public.topshot_store_reads (kind, key, due_at)
    SELECT DISTINCT 'moment', p.nft_id::text, now() - interval '2 days'
      FROM public.chain_arrival_probes p
     WHERE p.from_address = c_store AND p.arrived_at >= c_opened AND p.status = 'done'
    ON CONFLICT (kind, key) DO NOTHING;
    GET DIAGNOSTICS v_seed_m = ROW_COUNT;
  END IF;
  IF extract(minute FROM now())::integer = 37 OR NOT EXISTS (SELECT 1 FROM public.topshot_store_reads WHERE kind = 'edition') THEN
    INSERT INTO public.topshot_store_reads (kind, key)
    SELECT DISTINCT 'edition', m.atlas_edition_id FROM public.topshot_atlas_edition_map m
     WHERE m.atlas_edition_id <> '' AND NOT EXISTS (SELECT 1 FROM public.topshot_store_reads q WHERE q.kind = 'edition' AND q.key = m.atlas_edition_id)
    ON CONFLICT (kind, key) DO NOTHING;
    GET DIAGNOSTICS v_seed_e = ROW_COUNT;
  END IF;

  -- 3. The next requests: Moments before editions, then longest overdue first. A Moment asked again after a refused answer
  --    is due later than the whole edition backlog, and a saved wallet's purchase waits on it.
  FOR v_r IN
    SELECT q.kind, q.key, q.next_offset FROM public.topshot_store_reads q
     WHERE q.request_id IS NULL AND q.due_at <= now()
     ORDER BY q.kind DESC, q.due_at, q.key
     LIMIT CASE WHEN v_failed > v_ok THEN 1 ELSE greatest(0, least(coalesce(p_requests, 8), 20) - v_pending) END
  LOOP
    v_id := net.http_post(
      url := public.atlas_public_base('run_topshot_store_sales_lane', 'nba') || 'StorefrontService/ListStorefrontSales',
      body := jsonb_build_object('product', 'nba', CASE WHEN v_r.kind = 'moment' THEN 'nftId' ELSE 'editionId' END, v_r.key,
                                 'limit', c_page, 'offset', v_r.next_offset),
      headers := jsonb_build_object('content-type', 'application/json', 'connect-protocol-version', '1',
                                    'user-agent', 'RipPacksCity/1.0 (+https://www.rippackscity.com)'),
      timeout_milliseconds := 15000);
    -- request_id is cleared on collect; this log keeps the id, so the 4xx alert can name the lane
    INSERT INTO public.atlas_ondemand_requests (request_id, fn) VALUES (v_id, 'store-sales:nba') ON CONFLICT (request_id) DO NOTHING;
    UPDATE public.topshot_store_reads SET request_id = v_id, requested_at = now() WHERE kind = v_r.kind AND key = v_r.key;
    v_sent := v_sent + 1;
  END LOOP;

  v_body := jsonb_build_object('answered', v_ok, 'failed', v_failed, 'in_flight', v_pending, 'sent', v_sent,
                               'moments_added', v_seed_m, 'editions_added', v_seed_e);
  PERFORM public.log_pipeline_run('topshot-store-sales', v_started, v_seen, v_written, 0,
    NOT (v_failed > 0 AND v_ok = 0), CASE WHEN v_failed > 0 AND v_ok = 0 THEN 'every answer failed: ' || v_failed END,
    'nba_top_shot', NULL, NULL, v_body);
  RETURN v_body || jsonb_build_object('ok', true, 'sales_seen', v_seen, 'sales_written', v_written);
END
$function$;
-- <<< END verbatim <<<

CREATE FUNCTION pg_temp.sale(o text, n text, e text, cur text, p text, t timestamptz) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('orderId', o, 'nftId', n, 'editionId', e, 'serialNumber', '12', 'price', p, 'currencyType', cur,
    'buyerAddress', '00000000000000AA', 'completedAt', t, 'buyer', jsonb_build_object('username', 'someone', 'dapperId', 'secret-id')) $$;

-- T1: the store arrivals since opening, before any edition; the older arrival and the other sender are not asked about
SELECT _assert_eq((public.run_topshot_store_sales_lane(2) ->> 'sent'), '2', 'T1 two sent');
SELECT _assert_eq((SELECT string_agg(body ->> 'nftId', ',' ORDER BY body ->> 'nftId') FROM net.sent), '501,502', 'T1 the two store arrivals');
SELECT _assert_eq((SELECT count(*)::text FROM public.topshot_store_reads), '4', 'T1 two Moments and two editions queued');
SELECT _assert((SELECT count(*) = 2 AND bool_and(o.fn = 'store-sales:nba') FROM net.sent s JOIN public.atlas_ondemand_requests o ON o.request_id = s.id), 'T1 logged for the 4xx alert');

-- T2: 501 was bought for 73 tickets, 502 was not a store sale
INSERT INTO net._http_response SELECT id, 200, NULL, CASE body ->> 'nftId'
  WHEN '501' THEN jsonb_build_object('sales', jsonb_build_array(pg_temp.sale('o1', '501', '71', 'STOREFRONT_CURRENCY_TYPE_TICKETS', '73', now() - interval '1 day')), 'pagination', '{"totalCount":"1"}'::jsonb)::text
  ELSE '{"sales":[],"pagination":{"totalCount":"0"}}' END FROM net.sent;
SELECT _assert_eq((public.run_topshot_store_sales_lane(1) ->> 'sales_written'), '1', 'T2 one sale written');
SELECT _assert((SELECT currency = 'tickets' AND price = 73 AND buyer_address = '0x00000000000000aa' AND atlas_edition_id = '71' AND serial_number = 12
                  FROM public.topshot_store_sales WHERE order_id = 'o1'), 'T2 73 tickets, that buyer');
SELECT _assert(NOT EXISTS (SELECT 1 FROM public.topshot_store_sales s WHERE s::text ~ 'someone|secret'), 'T2 no username, no account id');
SELECT _assert((SELECT read_at IS NOT NULL AND sales_known = 0 AND due_at = 'infinity' FROM public.topshot_store_reads WHERE kind = 'moment' AND key = '502'), 'T2 502 read, not a sale, never asked again');
SELECT _assert_eq((SELECT body ->> 'editionId' FROM net.sent ORDER BY id DESC LIMIT 1), '71', 'T2 the edition the Moment named is next');

-- T3: a full page of new sales asks for the next page; bad rows are left out
INSERT INTO net._http_response SELECT max(id), 200, NULL, jsonb_build_object('sales', jsonb_build_array(
    pg_temp.sale('o2', '601', '71', 'STOREFRONT_CURRENCY_TYPE_TICKETS', '63', now() - interval '2 days'),
    pg_temp.sale('o3', '602', '71', 'STOREFRONT_CURRENCY_TYPE_POINTS', '900', now() - interval '200 days')),
  'pagination', '{"totalCount":"103","hasMore":true}'::jsonb)::text FROM net.sent;
SELECT _assert_eq((public.run_topshot_store_sales_lane(1) ->> 'sales_written'), '2', 'T3 both currencies stored');
SELECT _assert_eq((SELECT (body ->> 'editionId') || '@' || (body ->> 'offset') FROM net.sent ORDER BY id DESC LIMIT 1), '71@100', 'T3 next page');
INSERT INTO net._http_response SELECT max(id), 200, NULL, jsonb_build_object('sales', jsonb_build_array(
    pg_temp.sale('o2', '601', '71', 'STOREFRONT_CURRENCY_TYPE_TICKETS', '63', now() - interval '2 days'),
    pg_temp.sale('o4', '603', '71', 'STOREFRONT_CURRENCY_TYPE_GOLD', '5', now()),
    pg_temp.sale('o5', '604', '71', 'STOREFRONT_CURRENCY_TYPE_TICKETS', '-5', now())),
  'pagination', '{"totalCount":"103","hasMore":true}'::jsonb)::text FROM net.sent;
SELECT _assert_eq((public.run_topshot_store_sales_lane(1) ->> 'sales_written'), '0', 'T3 a repeat, an unknown currency and a bad price write nothing');
SELECT _assert((SELECT next_offset = 0 AND due_at = now() + interval '12 hours' AND sales_known = 103 FROM public.topshot_store_reads WHERE kind = 'edition' AND key = '71'), 'T3 sold this week: 12 hours');

-- T4: a refused answer is recorded, retried, and never read as "no sales"
SELECT _assert_eq((SELECT body ->> 'editionId' FROM net.sent ORDER BY id DESC LIMIT 1), '70', 'T4 the other edition was asked');
INSERT INTO net._http_response SELECT max(id), 403, NULL, '<html>' FROM net.sent;
SELECT _assert_eq((public.run_topshot_store_sales_lane(8) ->> 'failed'), '1', 'T4 one failure');
SELECT _assert((SELECT read_at IS NULL AND attempts = 1 AND last_error LIKE 'HTTP 403%' AND request_id IS NULL AND due_at = now() + interval '10 minutes'
                  FROM public.topshot_store_reads WHERE kind = 'edition' AND key = '70'), 'T4 recorded, not read');
SELECT _assert((SELECT NOT ok AND err = 'every answer failed: 1' FROM public.logged WHERE extra ->> 'failed' = '1'), 'T4 the run says it failed');

-- T5: an answer in another shape is a failure; a quiet edition waits ten days
UPDATE public.topshot_store_reads SET due_at = now() - interval '1 minute' WHERE kind = 'edition' AND key = '70';
SELECT _assert_eq((public.run_topshot_store_sales_lane(8) ->> 'sent'), '1', 'T5 asked again');
INSERT INTO net._http_response SELECT max(id), 200, NULL, '{"message":"hello"}' FROM net.sent;
SELECT _assert_eq((public.run_topshot_store_sales_lane(8) ->> 'failed'), '1', 'T5 not a page of sales');
UPDATE public.topshot_store_reads SET due_at = now() - interval '1 minute' WHERE kind = 'edition' AND key = '70';
SELECT _assert_eq((public.run_topshot_store_sales_lane(8) ->> 'sent'), '1', 'T5 and again');
INSERT INTO net._http_response SELECT max(id), 200, NULL, '{"sales":[],"pagination":{"totalCount":"0"}}' FROM net.sent;
SELECT _assert_eq((public.run_topshot_store_sales_lane(8) ->> 'answered'), '1', 'T5 answered');
SELECT _assert((SELECT read_at IS NOT NULL AND attempts = 0 AND last_error IS NULL AND due_at = now() + interval '10 days' FROM public.topshot_store_reads WHERE kind = 'edition' AND key = '70'), 'T5 quiet: ten days');

-- T6: a Moment refused once is asked again before editions that have waited longer
INSERT INTO public.topshot_store_reads (kind, key, due_at, attempts, last_error) VALUES
  ('edition', '80', now() - interval '3 hours', 0, NULL), ('moment', '505', now() - interval '1 minute', 1, 'HTTP 403');
SELECT _assert_eq((public.run_topshot_store_sales_lane(1) ->> 'sent'), '1', 'T6 one asked');
SELECT _assert_eq((SELECT body ->> 'nftId' FROM net.sent ORDER BY id DESC LIMIT 1), '505', 'T6 the Moment, not the edition');

-- T7: sold for tickets, but not this week: a day. Sold for points only: ten days.
UPDATE public.topshot_store_reads SET due_at = 'infinity', request_id = NULL;
INSERT INTO public.topshot_store_sales (order_id, nft_id, atlas_edition_id, currency, price, buyer_address, sold_at) VALUES
  ('q1', '901', '90', 'tickets', 3, '0x00000000000000aa', now() - interval '9 days'),
  ('q2', '911', '91', 'points', 900, '0x00000000000000aa', now() - interval '200 days');
INSERT INTO public.topshot_store_reads (kind, key, due_at) VALUES ('edition', '90', now() - interval '2 minutes'), ('edition', '91', now() - interval '1 minute');
SELECT _assert_eq((public.run_topshot_store_sales_lane(8) ->> 'sent'), '2', 'T7 both asked');
INSERT INTO net._http_response SELECT id, 200, NULL, '{"sales":[],"pagination":{"totalCount":"1"}}' FROM net.sent WHERE body ->> 'editionId' IN ('90', '91');
SELECT _assert_eq((public.run_topshot_store_sales_lane(8) ->> 'answered'), '2', 'T7 both answered');
SELECT _assert((SELECT due_at = now() + interval '1 day' FROM public.topshot_store_reads WHERE kind = 'edition' AND key = '90'), 'T7 tickets once: a day');
SELECT _assert((SELECT due_at = now() + interval '10 days' FROM public.topshot_store_reads WHERE kind = 'edition' AND key = '91'), 'T7 points only: ten days');

-- T8: a purchase seen through a Moment: the edition read before it is due now, the one read after it keeps its turn
UPDATE public.topshot_store_reads SET due_at = now() + interval '1 day', read_at = CASE key WHEN '90' THEN now() - interval '3 days' ELSE now() END WHERE kind = 'edition' AND key IN ('90', '91');
INSERT INTO public.topshot_store_reads (kind, key, due_at) VALUES ('moment', '902', now() - interval '1 minute'), ('moment', '912', now() - interval '1 minute');
SELECT _assert_eq((public.run_topshot_store_sales_lane(2) ->> 'sent'), '2', 'T8 both Moments asked');
INSERT INTO net._http_response SELECT id, 200, NULL, jsonb_build_object('sales', jsonb_build_array(pg_temp.sale('m' || (body ->> 'nftId'), body ->> 'nftId',
    CASE body ->> 'nftId' WHEN '902' THEN '90' ELSE '91' END, 'STOREFRONT_CURRENCY_TYPE_TICKETS', '4', now() - interval '1 hour')), 'pagination', '{"totalCount":"1"}'::jsonb)::text
  FROM net.sent WHERE body ->> 'nftId' IN ('902', '912');
SELECT _assert_eq((public.run_topshot_store_sales_lane(8) ->> 'sent'), '1', 'T8 one edition brought forward');
SELECT _assert_eq((SELECT body ->> 'editionId' FROM net.sent ORDER BY id DESC LIMIT 1), '90', 'T8 the one read before the sale');

ROLLBACK;
