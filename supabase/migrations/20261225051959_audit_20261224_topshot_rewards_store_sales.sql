-- audit_20261224_topshot_rewards_store_sales
--
-- claude.ai cloud chat, 2026-12-24 (Trevor, 8:06 PM PT: "we need to figure out how to pick up transactions around using
-- trade tickets in the top shot rewards store. That's now a way to procure moments and packs").
--
-- WHAT: records the single Moments Top Shot sells in its rewards store, for Trade Tickets or (April to August) points.
--   Source: Atlas StorefrontService/ListStorefrontSales, asked by edition or by Moment id. Measured 12-24: 686 of the 716
--   Moments saved wallets received from 0xe1f2a091f7bb5245 since the store opened (12-11 1:24 PM PT) have a ticket sale
--   there, same buyer, same minute (6,904 tickets, 32 wallets). RPC files them today as $0 pack pulls.
-- HOW: one lane, two kinds of read, in topshot_store_reads.
--   'moment'  = a Moment a saved wallet received from Top Shot's store account; asked once, first.
--   'edition' = every edition in topshot_atlas_edition_map; the newest 100 sales. Asked again after 12 hours when it sold
--               in the last week, after 10 days otherwise. A page of nothing but new sales asks for the next page.
--   Eight requests a minute at most; one a minute while most answers fail.
-- NOT STORED: the buyer's username and Top Shot's internal account id. The buyer's Flow address is kept, as on every
--   other sale RPC records.
-- PRICES ARE TICKETS OR POINTS, NEVER DOLLARS: nothing here is written to sales, FMV or moment_acquisitions.
--
-- anon-exec: none - service_role only.
-- REVERT: SELECT cron.unschedule('rpc-topshot-store-sales'); DROP FUNCTION public.run_topshot_store_sales_lane(integer);
--   DROP TABLE public.topshot_store_reads, public.topshot_store_sales;
--   DROP INDEX public.idx_chain_arrival_probes_topshot_store;

SET LOCAL lock_timeout = '5s';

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
CREATE INDEX IF NOT EXISTS idx_topshot_store_sales_edition ON public.topshot_store_sales (atlas_edition_id, sold_at DESC);
CREATE INDEX IF NOT EXISTS idx_topshot_store_sales_nft ON public.topshot_store_sales (nft_id, buyer_address);
CREATE INDEX IF NOT EXISTS idx_topshot_store_sales_sold_at ON public.topshot_store_sales (sold_at DESC);
ALTER TABLE public.topshot_store_sales ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.topshot_store_sales FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.topshot_store_sales TO service_role;
COMMENT ON TABLE public.topshot_store_sales IS
  'Single Moments sold in Top Shot''s rewards store (Atlas ListStorefrontSales), written by run_topshot_store_sales_lane(). price is a COUNT of Trade Tickets or points (see currency), never dollars. sold_at is Top Shot''s completedAt.';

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
CREATE INDEX IF NOT EXISTS idx_topshot_store_reads_due ON public.topshot_store_reads (due_at, kind, key) WHERE request_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_topshot_store_reads_flight ON public.topshot_store_reads (request_id) WHERE request_id IS NOT NULL;
ALTER TABLE public.topshot_store_reads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.topshot_store_reads FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.topshot_store_reads TO service_role;
COMMENT ON TABLE public.topshot_store_reads IS
  'What run_topshot_store_sales_lane() asks Top Shot about: kind moment (key = NFT id, asked once) or edition (key = Atlas edition id, asked again when due). read_at NULL = never answered. sales_known = Top Shot''s own total for that key at the last read. A moment with read_at set and no row in topshot_store_sales was not a store sale.';

-- the lane's seed: Moments that reached a saved wallet from Top Shot's store account
CREATE INDEX IF NOT EXISTS idx_chain_arrival_probes_topshot_store ON public.chain_arrival_probes (arrived_at)
  WHERE from_address = '0xe1f2a091f7bb5245';

-- when-others-timeout-blind: n/a (no handler: a failure rolls the tick back and pg_cron records it)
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
  v_r record; v_body jsonb; v_err text; v_id bigint; v_total integer; v_n integer; v_new integer; v_fresh boolean;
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

    -- an edition found through a Moment is read next, whatever its turn was
    IF v_r.kind = 'moment' THEN
      INSERT INTO public.topshot_store_reads AS q (kind, key, due_at)
      SELECT DISTINCT 'edition', s.atlas_edition_id, now() - interval '1 day'
        FROM public.topshot_store_sales s WHERE s.nft_id = v_r.key
      ON CONFLICT (kind, key) DO UPDATE SET due_at = EXCLUDED.due_at WHERE q.read_at IS NULL AND q.request_id IS NULL;
      UPDATE public.topshot_store_reads
         SET request_id = NULL, read_at = v_r.requested_at, sales_known = v_total, attempts = 0, last_error = NULL, due_at = 'infinity'
       WHERE kind = 'moment' AND key = v_r.key;
    ELSE
      v_more := (v_body #>> '{pagination,hasMore}') = 'true' AND v_n > 0 AND v_new = v_n;
      SELECT EXISTS (SELECT 1 FROM public.topshot_store_sales s
                      WHERE s.atlas_edition_id = v_r.key AND s.sold_at > now() - interval '7 days') INTO v_fresh;
      UPDATE public.topshot_store_reads
         SET request_id = NULL, read_at = v_r.requested_at, sales_known = v_total, attempts = 0, last_error = NULL,
             next_offset = CASE WHEN v_more THEN v_r.next_offset + c_page ELSE 0 END,
             due_at = CASE WHEN v_more THEN now() - interval '1 day' WHEN v_fresh THEN now() + interval '12 hours' ELSE now() + interval '10 days' END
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

  -- 3. The next requests, longest overdue first.
  FOR v_r IN
    SELECT q.kind, q.key, q.next_offset FROM public.topshot_store_reads q
     WHERE q.request_id IS NULL AND q.due_at <= now()
     ORDER BY q.due_at, q.kind, q.key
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

REVOKE EXECUTE ON FUNCTION public.run_topshot_store_sales_lane(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.run_topshot_store_sales_lane(integer) TO postgres, service_role;
COMMENT ON FUNCTION public.run_topshot_store_sales_lane(integer) IS
  'One tick of the Top Shot rewards store lane: stores the sales Top Shot answered with, queues new store arrivals and editions, and sends up to p_requests more reads (pg_net sends after commit). pg_cron rpc-topshot-store-sales, every minute.';

INSERT INTO public.atlas_host_routing (lane, product, base_url)
VALUES ('run_topshot_store_sales_lane', 'nba', 'https://nbatopshot.com/api/atlas/public/atlas.v1.')
ON CONFLICT DO NOTHING;

SELECT cron.schedule('rpc-topshot-store-sales', '* * * * *', 'SELECT public.run_topshot_store_sales_lane()');
