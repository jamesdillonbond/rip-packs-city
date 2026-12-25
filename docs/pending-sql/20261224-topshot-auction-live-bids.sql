-- audit_20261224_topshot_auction_live_bids_on_demand
-- NOT APPLIED. Waits for Trevor's yes (auto mode refused it 2026-12-24 ~6:31 PM PT). The code that reads it is built and tested:
-- docs/pending-sql/20261224-topshot-auction-live-bids.patch; its SQL test is ...live-bids.test.sql.
--
-- claude.ai cloud chat, 2026-12-24 evening (Trevor: "Keep going" on Top Shot features and parity).
--
-- WHAT: the bid to beat on Top Shot's open auctions. Source: Atlas AuctionService/GetAuctionStandings, a method Top
--   Shot's builder page (nbatopshot.com/build/context.md) declares public; answered 6:10 PM PT with every auction's
--   cutLineAmount (the lowest bid now winning), spotsFilled and bidderCount. Checked on finished auctions: the cut line
--   equals the clearing price RPC already stores (WNBA Vault 1824, AJ Dybantsa 1/1 Chase 1900).
-- HOW: on demand, no schedule. The page's bid line calls the route, the route calls this function with p_ask true (pg_net
--   sends once that transaction commits) and then again with p_ask false until the answers are in. An auction is asked
--   about at most once a minute, by one caller at a time, so nobody looking = no request.
-- NOT STORED: who bid. Only the amounts and the counts are kept.
-- Only auctions with bids to beat: one lot, 1,000 spots or fewer (the 25,000-spot "earn one" trade-ins take everybody).
--
-- anon-exec: none - service_role only (the route reads through the server client).
-- REVERT: DROP FUNCTION public.topshot_auction_bids(boolean); DROP TABLE public.topshot_atlas_auction_bids;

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
ALTER TABLE public.topshot_atlas_auction_bids ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.topshot_atlas_auction_bids FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.topshot_atlas_auction_bids TO service_role;
COMMENT ON TABLE public.topshot_atlas_auction_bids IS
  'Latest standings of each competitive Top Shot auction (Atlas GetAuctionStandings), read on demand by topshot_auction_bids(). cut_line = the lowest bid now winning: US cents of Top Shot value when the auction is bid with Moments, a count when it is bid with Trade Tickets; NULL = no bid yet. It is the bid to beat only when spots_filled has reached the auction''s spots. request_id NULL = nothing in flight. read_at = when Top Shot answered; failed_at / last_error = the newest failed read. Bidders are counted, never named.';

-- when-others-timeout-blind: n/a (no handler: a failure reaches the caller, which says the bids could not be read)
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
        INSERT INTO public.topshot_atlas_auction_bids AS t (auction_id, request_id, requested_at)
        VALUES (v_r.auction_id,
                net.http_post(url := c_base || 'GetAuctionStandings',
                              body := jsonb_build_object('product', 'nba', 'auctionId', v_r.auction_id),
                              headers := c_hdr, timeout_milliseconds := 8000),
                now())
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

REVOKE EXECUTE ON FUNCTION public.topshot_auction_bids(boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.topshot_auction_bids(boolean) TO postgres, service_role;
COMMENT ON FUNCTION public.topshot_auction_bids(boolean) IS
  'Bids now on Top Shot''s open, competitive auctions. true = also ask Top Shot about any auction not asked in the last 60 s (pg_net sends after commit, so poll again with false until pending is 0). Returns {pending, bids[]}; a bid row is at most 30 minutes old and carries its read_at.';
