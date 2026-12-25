-- DB invariant: public.topshot_auction_bids — the bid to beat on Top Shot's open auctions, read on demand. Pins:
--   · only competitive auctions are asked about: open, not hidden, one lot, at most 1,000 spots, seen in 3 h;
--   · an auction is asked at most once a minute, never twice while an answer is in flight, and never when p_ask is false;
--   · an answer writes the cut line, spots filled and bidders; nobody's name;
--   · no bid yet = cut_line NULL and bidders 0, never a $0 bid;
--   · a failed answer keeps the last good read and records the failure; a request with no answer in 30 s is given up;
--   · a read older than 30 minutes, or of an auction no longer open, is not returned.
--
-- The function DDL below is a VERBATIM copy of the committed migration
-- (supabase/migrations/20261225042527_audit_20261224_topshot_auction_bids_requests_are_logged.sql);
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

CREATE TABLE public.topshot_atlas_auctions (auction_id text PRIMARY KEY, state text, currency text, hidden boolean,
  current_end_at timestamptz, last_seen_at timestamptz, lots jsonb);
INSERT INTO public.topshot_atlas_auctions VALUES
  ('luka',   'open',    'tickets',    false, now() + interval '1 hour',  now(), '[{"numSpots":"1"}]'),
  ('chase',  'open',    'moment_asp', false, now() + interval '2 hours', now(), '[{"numSpots":"100"}]'),
  ('earn',   'open',    'moment_asp', false, now() + interval '1 hour',  now(), '[{"numSpots":"25000"}]'),
  ('hidden', 'open',    'tickets',    true,  now() + interval '1 hour',  now(), '[{"numSpots":"1"}]'),
  ('points', 'open',    'points',     false, now() + interval '1 hour',  now(), '[{"numSpots":"1"}]'),
  ('draft',  'draft',   'tickets',    false, now() + interval '1 hour',  now(), '[{"numSpots":"1"}]'),
  ('ended',  'open',    'tickets',    false, now() - interval '1 hour',  now(), '[{"numSpots":"1"}]'),
  ('unseen', 'open',    'tickets',    false, now() + interval '1 hour',  now() - interval '4 hours', '[{"numSpots":"1"}]'),
  ('two',    'open',    'tickets',    false, now() + interval '1 hour',  now(), '[{"numSpots":"1"},{"numSpots":"1"}]');

CREATE TABLE IF NOT EXISTS public.topshot_atlas_auction_bids (
  auction_id    text PRIMARY KEY REFERENCES public.topshot_atlas_auctions (auction_id) ON DELETE CASCADE,
  request_id    bigint,
  requested_at  timestamptz,
  read_at       timestamptz,
  cut_line      bigint,
  spots_filled  integer,
  bidders       integer,
  failed_at     timestamptz,
  last_error    text
);

CREATE TABLE public.atlas_ondemand_requests (request_id bigint PRIMARY KEY, fn text NOT NULL, dispatched_at timestamptz NOT NULL DEFAULT now());

-- >>> BEGIN verbatim >>>
CREATE OR REPLACE FUNCTION public.topshot_auction_bids(p_ask boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
#variable_conflict use_column
DECLARE
  c_base constant text := 'https://nbatopshot.com/api/atlas/public/atlas.v1.AuctionService/';
  c_hdr  constant jsonb := jsonb_build_object('content-type', 'application/json', 'connect-protocol-version', '1',
                                              'user-agent', 'RipPacksCity/1.0 (+https://www.rippackscity.com)');
  v_r    record;
  v_lot  jsonb;
  v_body jsonb;
  v_err  text;
  v_id   bigint;
BEGIN
  -- One caller collects and asks at a time; the others go straight to the stored rows.
  IF pg_try_advisory_xact_lock(hashtextextended('topshot_auction_bids', 0)) THEN
    FOR v_r IN
      SELECT b.auction_id, b.requested_at, r.id AS answered, r.status_code, r.content, r.error_msg
        FROM public.topshot_atlas_auction_bids b
        LEFT JOIN net._http_response r ON r.id = b.request_id
       WHERE b.request_id IS NOT NULL
    LOOP
      v_err := NULL;
      IF v_r.answered IS NULL THEN
        CONTINUE WHEN v_r.requested_at > now() - interval '30 seconds';
        v_err := 'no response row';
      ELSIF v_r.status_code IS DISTINCT FROM 200 OR v_r.content IS NULL OR NOT pg_input_is_valid(v_r.content, 'jsonb') THEN
        v_err := left(format('HTTP %s %s', coalesce(v_r.status_code::text, 'none'), coalesce(v_r.error_msg, v_r.content, '')), 200);
      ELSE
        v_body := v_r.content::jsonb;
        v_lot := v_body #> '{lots,0}';
        IF v_body ->> 'auctionId' IS DISTINCT FROM v_r.auction_id OR jsonb_typeof(v_lot) IS DISTINCT FROM 'object' THEN
          v_err := 'answer has no lot for this auction';
        END IF;
      END IF;
      IF v_err IS NOT NULL THEN
        UPDATE public.topshot_atlas_auction_bids
           SET request_id = NULL, failed_at = now(), last_error = v_err WHERE auction_id = v_r.auction_id;
      ELSE
        -- proto3 leaves a zero out, so a missing count IS zero in an answer that carries the lot
        UPDATE public.topshot_atlas_auction_bids
           SET request_id   = NULL,
               read_at      = v_r.requested_at,
               cut_line     = CASE WHEN v_lot ->> 'cutLineAmount' ~ '^[1-9]\d{0,14}$' THEN (v_lot ->> 'cutLineAmount')::bigint END,
               spots_filled = CASE WHEN v_lot ->> 'spotsFilled' ~ '^\d{1,6}$' THEN (v_lot ->> 'spotsFilled')::integer ELSE 0 END,
               bidders      = CASE WHEN v_lot ->> 'bidderCount' ~ '^\d{1,6}$' THEN (v_lot ->> 'bidderCount')::integer ELSE 0 END,
               last_error   = NULL
         WHERE auction_id = v_r.auction_id;
      END IF;
    END LOOP;

    IF p_ask THEN
      FOR v_r IN
        SELECT a.auction_id
          FROM public.topshot_atlas_auctions a
          LEFT JOIN public.topshot_atlas_auction_bids b ON b.auction_id = a.auction_id
         WHERE a.state = 'open' AND a.hidden IS NOT TRUE
           AND a.currency IN ('moment_asp', 'tickets')
           AND a.last_seen_at > now() - interval '3 hours'
           -- a late bid extends an auction, so ask a little past the end RPC has on file
           AND a.current_end_at > now() - interval '15 minutes'
           AND jsonb_typeof(a.lots) = 'array' AND jsonb_array_length(a.lots) = 1
           AND a.lots #>> '{0,numSpots}' ~ '^\d{1,4}$' AND (a.lots #>> '{0,numSpots}')::integer BETWEEN 1 AND 1000
           AND b.request_id IS NULL
           AND (b.requested_at IS NULL OR b.requested_at < now() - interval '60 seconds')
         ORDER BY a.current_end_at, a.auction_id
         LIMIT 12
      LOOP
        v_id := net.http_post(url := c_base || 'GetAuctionStandings',
                              body := jsonb_build_object('product', 'nba', 'auctionId', v_r.auction_id),
                              headers := c_hdr, timeout_milliseconds := 8000);
        -- request_id below is cleared on collect; this log keeps the id, so the 4xx alert can name the lane
        INSERT INTO public.atlas_ondemand_requests (request_id, fn) VALUES (v_id, 'auction-bids:nba')
        ON CONFLICT (request_id) DO NOTHING;
        INSERT INTO public.topshot_atlas_auction_bids AS t (auction_id, request_id, requested_at)
        VALUES (v_r.auction_id, v_id, now())
        ON CONFLICT (auction_id) DO UPDATE SET request_id = EXCLUDED.request_id, requested_at = EXCLUDED.requested_at;
      END LOOP;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'pending', (SELECT count(*) FROM public.topshot_atlas_auction_bids b
                 WHERE b.request_id IS NOT NULL AND b.requested_at > now() - interval '30 seconds'),
    'bids', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'auction_id', b.auction_id, 'currency', a.currency, 'spots', (a.lots #>> '{0,numSpots}')::integer,
               'spots_filled', b.spots_filled, 'bidders', b.bidders, 'cut_line', b.cut_line,
               'read_at', b.read_at) ORDER BY a.current_end_at, b.auction_id)
        FROM public.topshot_atlas_auction_bids b
        JOIN public.topshot_atlas_auctions a ON a.auction_id = b.auction_id
       WHERE b.read_at > now() - interval '30 minutes' AND a.state = 'open'), '[]'::jsonb));
END
$function$;
-- <<< END verbatim <<<

-- T1: reading never asks
SELECT public.topshot_auction_bids(false);
SELECT _assert_eq((SELECT count(*)::text FROM net.sent), '0', 'T1 p_ask false sends nothing');

-- T2: asking sends one request per competitive open auction, and not again while one is in flight
SELECT _assert_eq(public.topshot_auction_bids(true) ->> 'pending', '2', 'T2 two in flight');
SELECT public.topshot_auction_bids(true);
SELECT _assert_eq((SELECT string_agg(body ->> 'auctionId', ',' ORDER BY id) FROM net.sent), 'luka,chase', 'T2 only the competitive ones, once');
SELECT _assert((SELECT count(*) = 2 AND bool_and(o.fn = 'auction-bids:nba') FROM net.sent s JOIN public.atlas_ondemand_requests o ON o.request_id = s.id), 'T2 every request is logged for the 4xx alert');
SELECT _assert((SELECT bool_and(url LIKE '%AuctionService/GetAuctionStandings') FROM net.sent), 'T2 the standings method');

-- T3: answers land; an empty auction reads as no bid, not $0
INSERT INTO net._http_response SELECT id, 200, NULL, CASE body ->> 'auctionId'
  WHEN 'luka' THEN '{"auctionId":"luka","lots":[{"cutLineAmount":"1375","spotsFilled":"1","bidderCount":"6","bids":[{"bidderUsername":"someone","amount":"1375"}]}]}'
  ELSE '{"auctionId":"chase","lots":[{"cutLineAmount":"0"}]}' END FROM net.sent;
CREATE TEMP TABLE r AS SELECT public.topshot_auction_bids(false) j;
SELECT _assert_eq((SELECT j ->> 'pending' FROM r), '0', 'T3 nothing left in flight');
SELECT _assert_eq((SELECT (j #>> '{bids,0,cut_line}') || '/' || (j #>> '{bids,0,bidders}') || '/' || (j #>> '{bids,0,spots}') || '/' || (j #>> '{bids,0,currency}') FROM r),
  '1375/6/1/tickets', 'T3 the cut line, bidders and spots');
SELECT _assert((SELECT j #> '{bids,1,cut_line}' = 'null'::jsonb AND j #>> '{bids,1,bidders}' = '0' FROM r), 'T3 no bid is NULL, never 0');
SELECT _assert((SELECT j::text NOT LIKE '%someone%' FROM r) AND NOT EXISTS (SELECT 1 FROM public.topshot_atlas_auction_bids b WHERE b::text LIKE '%someone%'), 'T3 no bidder is named');

-- T4: not asked again inside a minute; asked again after it
SELECT public.topshot_auction_bids(true);
SELECT _assert_eq((SELECT count(*)::text FROM net.sent), '2', 'T4 a fresh read is not re-asked');
UPDATE public.topshot_atlas_auction_bids SET requested_at = now() - interval '61 seconds', read_at = now() - interval '61 seconds';
SELECT public.topshot_auction_bids(true);
SELECT _assert_eq((SELECT count(*)::text FROM net.sent), '4', 'T4 a minute later it is');

-- T5: a failed answer keeps the last good read and says why
INSERT INTO net._http_response SELECT id, 403, NULL, '<html>' FROM net.sent WHERE id >= 9002;
SELECT public.topshot_auction_bids(false);
SELECT _assert((SELECT cut_line = 1375 AND last_error LIKE 'HTTP 403%' AND failed_at IS NOT NULL AND request_id IS NULL
                  FROM public.topshot_atlas_auction_bids WHERE auction_id = 'luka'), 'T5 the last good read survives a 403');

-- T6: an answer that never comes is given up after 30 s
UPDATE public.topshot_atlas_auction_bids SET request_id = 77, requested_at = now() - interval '31 seconds' WHERE auction_id = 'luka';
SELECT _assert_eq(public.topshot_auction_bids(false) ->> 'pending', '0', 'T6 given up');
SELECT _assert((SELECT request_id IS NULL AND last_error = 'no response row' FROM public.topshot_atlas_auction_bids WHERE auction_id = 'luka'), 'T6 recorded');

-- T7: an old read, or one of an auction no longer open, is not returned
UPDATE public.topshot_atlas_auction_bids SET read_at = now() - interval '31 minutes' WHERE auction_id = 'luka';
UPDATE public.topshot_atlas_auctions SET state = 'settled' WHERE auction_id = 'chase';
SELECT _assert_eq((public.topshot_auction_bids(false) -> 'bids')::text, '[]', 'T7 nothing current to show');

ROLLBACK;
