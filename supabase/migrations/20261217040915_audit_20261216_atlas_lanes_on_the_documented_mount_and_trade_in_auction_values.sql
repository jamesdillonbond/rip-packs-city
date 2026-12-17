-- audit_20261216_atlas_lanes_on_the_documented_mount_and_trade_in_auction_values
--
-- 2026-12-16 ~8:00 PM PT (claude.ai cloud chat; Trevor: "Do all you can ... Don't stop until you've
-- exhausted your capabilities"). Three parts in one migration, so PostgREST reloads its schema cache once.
--
-- PART A. The two lanes of 20261217032212 go BACK to the mount Top Shot documents for builders,
-- nbatopshot.com/api/atlas/public. 20261217033908 (7:39 PM PT) moved them to
-- api.production.atlas.dapperlabs.com/public on a sample that did not hold up:
--   · That sample (7 of the lane's first 27 requests lost on the mount) was taken while manual ticks were
--     stacked seconds apart (10 requests in flight) and inside a pg_net DNS spell (4 of the 7 were DNS).
--   · ~7:45 PM PT Cloudflare began challenging this egress on the other host (the supply lane: 4 of 10
--     summaries 403 in the 7:45 bucket). A paced A/B inside it (7:49:39 to 7:50:31 PM PT), one request a
--     second, same method:
--        other host, named User-Agent      1 x 200, 9 x 403
--        other host, browser headers       1 x 200, 8 x 403, 1 timeout
--        documented mount, named UA       10 x 200
--        documented mount, browser hdrs   10 x 200
--     So the 403 spells belong to the host, not to the headers, and the documented mount is outside them.
--   · The mount at the lanes' real concurrency, 7:51:52 to 7:52:22 PM PT: 4 at once x 5 rounds 20 of 20; 2 at once x 6
--     rounds 12 of 12. (Unpaced bursts of 12 earlier drew 2 plain-text 404s in 24; the lanes never send 12.)
--   timeout_milliseconds stays 10000. The User-Agent naming RPC stays.
-- Also PART A: the daily ledger check asked ONCE and a failed ask lost the day (its ask-guard counted any
-- request in 20 h, failed or not). The guard now counts only a pending or answered ask, and the cron gets two
-- more ticks (2:23 to 5:23 AM PT) so a failed ask is re-asked and collected the same night.
--   fast_break_atlas_tick              24a5008381405140641182cf3910a4d1 -> 4c026a7f5109dff69dabd9f77259f63b
--   topshot_market_summary_check_tick  24fae4a63168b898b920fa2f32a74ad7 -> c9fc2b3134afccd2de37807145fc0cca
-- Same md5-premised splice as 20261217033908: refuses any other body, asserts the result, replays as a no-op.
--
-- PART C. check_edge_fn_http_failures() learns the three lanes that call Top Shot's API with pg_net and
-- were never taught to it: fast_break_atlas_requests, topshot_market_summary_requests (both 20261217032212)
-- and topshot_atlas_auction_requests (part B). Unattributed, their first 403 or plain-text 404 files as the
-- generic pg_net_http_<code>, CRITICAL for a 403. That is live: at 7:48 PM PT one Fast Break GetContest read
-- on the other host answered 403 and sat in the CRITICAL pg_net_http_403 row beside 21 of this session's
-- probe calls (those are now recorded as probes, the arm's own convention). The repo guard
-- atlas-pgnet-lanes-are-attributed-by-the-4xx-arm did not see the two earlier tables because its population
-- is keyed on the api.production host and their migration named only the nbatopshot.com mount; the guard's
-- host pattern is widened in the same commit.
--   One lane, 'topshot-builder-api', for the three tables. INFO while any of them collected a 200 in the last
--   6 h or fewer than 3 of their reads failed in that time; HIGH otherwise (the candy-owner-cards rule).
--   md5-premised splice of the live body (875af14c9d3b395d377ed7fb68109707), four anchors asserted unique,
--   header kept from pg_get_functiondef, the spliced function is run once before the migration commits.
--
-- PART B. Top Shot's own trade-in auction list and the OFFICIAL per-edition bid value of every eligible
-- edition (handoff item 3 of claude/handoff-2026-12-16-atlas-public-methods.md).
--   AuctionService/ListAuctions {"product":"nba"} -> auctions[] (newest first, 20 a page, hasNextPage): id,
--     title, state AUCTION_STATE_OPEN|SETTLED|CANCELLED, currency AUCTION_CURRENCY_MOMENT_ASP|TICKETS|POINTS,
--     hidden, opensAt, scheduledEndAt, currentEndAt, eligibleEditionCount, lots[], featuredPrize.
--   AuctionService/GetAuctionEditionPrices {"product":"nba","auctionId"} -> prices[] {editionId (Atlas id),
--     aspCents}. Read 12-16 7:53 PM PT for the open Jayson Tatum auction: 99 prices, 99 of 99 map to an RPC
--     edition through topshot_atlas_edition_map (atlas_edition_id is unique there).
--   Why store it: RPC's board (topshot_trade_in_bid_values) is a reconstruction of Top Shot's published rule.
--   Against the official values it read 68 of 99 exact on the open auction (median gap 0.0 %) and 21 of 99
--   more than 5 % apart; whether Top Shot fixes a value when the auction opens is not known. Each stored price
--   keeps its first value, its previous value and a change count, so a few days of reads answer that, and
--   the eligible list per auction is something RPC did not have at all.
--   Lane: hourly; one list read and at most two price reads a tick (at most 3 requests in flight). Prices are
--   read once for a settled auction and every 6 h while one is open. Only page 1 of the list is read: it is
--   newest first, and an auction is on page 1 for as long as it is open. Cancelled, hidden and non-Moment
--   (Trade Ticket, points) auctions are listed but their prices are not read.
--   Nothing reads these tables yet. No page changes with this migration.
--
-- anon-exec: unchanged (fast_break_atlas_tick) — body splice through the function's own definition, same signature; ACL preserved, verified anon=false.
-- anon-exec: unchanged (topshot_market_summary_check_tick) — body splice through the function's own definition, same signature; ACL preserved, verified anon=false.
-- anon-exec: revoked (topshot_atlas_auctions_tick) — new fn; pg_cron (postgres) only.
-- anon-exec: revoked (check_edge_fn_http_failures) — unchanged ACL; anon EXECUTE asserted false in the block.
--
-- REVERT: C: the part C block with each (anchor, replacement) pair swapped and the premise md5 set to the
--            body it produced (the function's live md5 after this migration);
--         A: the same splice with each pair of strings swapped (md5 pairs reversed);
--            SELECT cron.schedule('rpc-topshot-market-summary-check', '23 10,11 * * *', 'SELECT public.topshot_market_summary_check_tick()');
--         B: SELECT cron.unschedule('rpc-topshot-atlas-auctions');
--            UPDATE public.pipeline_cadence_watchlist SET is_active = false WHERE pipeline = 'topshot-atlas-auctions';
--            DROP FUNCTION public.topshot_atlas_auctions_tick();
--            DROP TABLE public.topshot_atlas_auction_prices, public.topshot_atlas_auctions, public.topshot_atlas_auction_requests;

DO $splice$
DECLARE
  c_old   constant text := 'https://api.production.atlas.dapperlabs.com/public/atlas.v1.';
  c_new   constant text := 'https://nbatopshot.com/api/atlas/public/atlas.v1.';
  c_g_old constant text := 'now() - interval ''20 hours'') THEN';
  c_g_new constant text := 'now() - interval ''20 hours''' || E'\n' ||
                           '                      AND (q.collected_at IS NULL OR q.status_code = 200)) THEN';
  r     record;
  v_def text;
  v_md5 text;
BEGIN
  FOR r IN
    SELECT * FROM (VALUES
      ('public.fast_break_atlas_tick()', '24a5008381405140641182cf3910a4d1', 0, '4c026a7f5109dff69dabd9f77259f63b'),
      ('public.topshot_market_summary_check_tick()', '24fae4a63168b898b920fa2f32a74ad7', 1, 'c9fc2b3134afccd2de37807145fc0cca')
    ) AS v(fn, old_md5, n_guard, new_md5)
  LOOP
    SELECT md5(p.prosrc), pg_get_functiondef(p.oid) INTO v_md5, v_def
      FROM pg_proc p WHERE p.oid = r.fn::regprocedure;
    IF v_md5 = r.new_md5 THEN
      CONTINUE;
    END IF;
    IF v_md5 <> r.old_md5 THEN
      RAISE EXCEPTION '% is not the body 20261217033908 left (prosrc md5 %, expected %)', r.fn, v_md5, r.old_md5;
    END IF;
    IF (length(v_def) - length(replace(v_def, c_old, ''))) / length(c_old) <> 1
       OR (length(v_def) - length(replace(v_def, c_g_old, ''))) / length(c_g_old) <> r.n_guard THEN
      RAISE EXCEPTION '% does not hold the expected strings (host once, ask-guard % times)', r.fn, r.n_guard;
    END IF;
    v_def := replace(v_def, c_old, c_new);
    IF r.n_guard = 1 THEN
      v_def := replace(v_def, c_g_old, c_g_new);
    END IF;
    EXECUTE v_def;
    SELECT md5(p.prosrc) INTO v_md5 FROM pg_proc p WHERE p.oid = r.fn::regprocedure;
    IF v_md5 <> r.new_md5 THEN
      RAISE EXCEPTION '% spliced to md5 %, expected %', r.fn, v_md5, r.new_md5;
    END IF;
  END LOOP;
END
$splice$;

SELECT cron.schedule('rpc-topshot-market-summary-check', '23 10-13 * * *', $c$SELECT public.topshot_market_summary_check_tick()$c$);

-- ---------------------------------------------------------------------------------------------------------
-- PART B
-- ---------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.topshot_atlas_auction_requests (
  request_id   bigint PRIMARY KEY,
  kind         text NOT NULL CHECK (kind IN ('list', 'prices')),
  ref          text,
  requested_at timestamptz NOT NULL DEFAULT now(),
  collected_at timestamptz,
  status_code  integer,
  error        text
);
CREATE INDEX IF NOT EXISTS topshot_atlas_auction_requests_pending_idx
  ON public.topshot_atlas_auction_requests (requested_at) WHERE collected_at IS NULL;
ALTER TABLE public.topshot_atlas_auction_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.topshot_atlas_auction_requests FROM PUBLIC, anon, authenticated;
COMMENT ON TABLE public.topshot_atlas_auction_requests IS
  'pg_net request log of the topshot-atlas-auctions lane (topshot_atlas_auctions_tick). kind: list = AuctionService/ListAuctions, prices = GetAuctionEditionPrices (ref = auction id). collected_at NULL = not read back yet; status_code other than 200 with an error = a failed read, re-asked on a later tick.';

CREATE TABLE IF NOT EXISTS public.topshot_atlas_auctions (
  auction_id             text PRIMARY KEY,
  title                  text,
  state                  text,
  currency               text,
  hidden                 boolean,
  opens_at               timestamptz,
  scheduled_end_at       timestamptz,
  current_end_at         timestamptz,
  eligible_edition_count integer,
  lots                   jsonb,
  featured_prize         jsonb,
  detail                 jsonb,
  first_seen_at          timestamptz NOT NULL DEFAULT now(),
  last_seen_at           timestamptz NOT NULL DEFAULT now(),
  prices_fetched_at      timestamptz,
  prices_count           integer,
  prices_mapped          integer
);
ALTER TABLE public.topshot_atlas_auctions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.topshot_atlas_auctions FROM PUBLIC, anon, authenticated;
COMMENT ON TABLE public.topshot_atlas_auctions IS
  'Top Shot auctions as Atlas AuctionService/ListAuctions lists them (page 1, newest first; topshot_atlas_auctions_tick, hourly). state = open | settled | cancelled (Atlas AUCTION_STATE_*, lower-cased); currency = moment_asp (a trade-in auction: bids are Moments at their bid value) | tickets | points. hidden and cancelled rows include Top Shot''s own test auctions: never show them. last_seen_at = the last list read that still carried the auction. prices_fetched_at NULL = eligible values not read yet (or never, for non-Moment auctions), not "no eligible editions". lots / featured_prize / detail are Atlas''s objects as sent.';

CREATE TABLE IF NOT EXISTS public.topshot_atlas_auction_prices (
  auction_id       text NOT NULL REFERENCES public.topshot_atlas_auctions (auction_id) ON DELETE CASCADE,
  atlas_edition_id text NOT NULL,
  edition_id       uuid,
  asp_cents        bigint NOT NULL,
  first_asp_cents  bigint NOT NULL,
  prev_asp_cents   bigint,
  n_changes        integer NOT NULL DEFAULT 0,
  changed_at       timestamptz,
  first_seen_at    timestamptz NOT NULL DEFAULT now(),
  last_seen_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (auction_id, atlas_edition_id)
);
CREATE INDEX IF NOT EXISTS topshot_atlas_auction_prices_edition_idx
  ON public.topshot_atlas_auction_prices (edition_id) WHERE edition_id IS NOT NULL;
ALTER TABLE public.topshot_atlas_auction_prices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.topshot_atlas_auction_prices FROM PUBLIC, anon, authenticated;
COMMENT ON TABLE public.topshot_atlas_auction_prices IS
  'Top Shot''s OFFICIAL bid value (asp_cents, US cents) of each edition eligible for a trade-in auction (Atlas GetAuctionEditionPrices; topshot_atlas_auctions_tick). edition_id = the RPC edition through topshot_atlas_edition_map; NULL = not mapped, never guessed. first_asp_cents = the first value read, prev_asp_cents / changed_at / n_changes = the last time a read differed (n_changes 0 = the value has not moved since RPC first read it). A row whose last_seen_at is older than its auction''s prices_fetched_at was dropped from the eligible list. This is Top Shot''s number; topshot_trade_in_bid_values is RPC''s reconstruction of the rule.';

-- when-others-timeout-blind: intentional
CREATE OR REPLACE FUNCTION public.topshot_atlas_auctions_tick()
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
  v_req     record;
  v_resp    record;
  v_body    jsonb;
  v_id      bigint;
  v_a       record;
  v_n       integer;
  v_http_ok     integer := 0;
  v_http_failed integer := 0;
  v_pending     integer := 0;
  v_listed      integer := 0;
  v_price_reads integer := 0;
  v_price_rows  integer := 0;
  v_price_moved integer := 0;
  v_dispatched  integer := 0;
  v_error       text;
  v_extra       jsonb;
BEGIN
  BEGIN
    -- 1. read back what was asked
    FOR v_req IN
      SELECT q.request_id, q.kind, q.ref, q.requested_at
        FROM public.topshot_atlas_auction_requests q
       WHERE q.collected_at IS NULL
       ORDER BY q.request_id
       LIMIT 20
    LOOP
      SELECT r.status_code, r.content, r.error_msg INTO v_resp FROM net._http_response r WHERE r.id = v_req.request_id;
      IF NOT FOUND THEN
        IF v_req.requested_at < now() - interval '10 minutes' THEN
          UPDATE public.topshot_atlas_auction_requests
             SET collected_at = now(), error = 'no response row' WHERE request_id = v_req.request_id;
          v_http_failed := v_http_failed + 1;
          v_error := coalesce(v_error, v_req.kind || ': no response row');
        ELSE
          v_pending := v_pending + 1;
        END IF;
        CONTINUE;
      END IF;
      IF v_resp.status_code IS DISTINCT FROM 200 OR v_resp.content IS NULL OR left(ltrim(v_resp.content), 1) <> '{'
         OR NOT pg_input_is_valid(v_resp.content, 'jsonb') THEN
        UPDATE public.topshot_atlas_auction_requests
           SET collected_at = now(), status_code = v_resp.status_code,
               error = left(coalesce(v_resp.error_msg, v_resp.content, 'empty answer'), 200)
         WHERE request_id = v_req.request_id;
        v_http_failed := v_http_failed + 1;
        v_error := coalesce(v_error, format('%s: HTTP %s %s', v_req.kind, coalesce(v_resp.status_code::text, 'none'),
                                            left(coalesce(v_resp.error_msg, v_resp.content, 'empty answer'), 80)));
        CONTINUE;
      END IF;
      v_body := v_resp.content::jsonb;

      IF v_req.kind = 'list' THEN
        IF jsonb_typeof(v_body -> 'auctions') IS DISTINCT FROM 'array' THEN
          UPDATE public.topshot_atlas_auction_requests
             SET collected_at = now(), status_code = 200, error = 'answer has no auctions array'
           WHERE request_id = v_req.request_id;
          v_http_failed := v_http_failed + 1;
          v_error := coalesce(v_error, 'list: answer has no auctions array');
          CONTINUE;
        END IF;
        INSERT INTO public.topshot_atlas_auctions AS t
          (auction_id, title, state, currency, hidden, opens_at, scheduled_end_at, current_end_at,
           eligible_edition_count, lots, featured_prize, detail)
        SELECT DISTINCT ON (a ->> 'id')
               a ->> 'id', a ->> 'title',
               lower(regexp_replace(coalesce(a ->> 'state', ''), '^AUCTION_STATE_', '')),
               lower(regexp_replace(coalesce(a ->> 'currency', ''), '^AUCTION_CURRENCY_', '')),
               CASE WHEN jsonb_typeof(a -> 'hidden') = 'boolean' THEN (a ->> 'hidden')::boolean END,
               nullif(a ->> 'opensAt', '')::timestamptz, nullif(a ->> 'scheduledEndAt', '')::timestamptz,
               nullif(a ->> 'currentEndAt', '')::timestamptz,
               CASE WHEN a ->> 'eligibleEditionCount' ~ '^\d+$' THEN (a ->> 'eligibleEditionCount')::integer END,
               a -> 'lots', nullif(a -> 'featuredPrize', 'null'::jsonb),
               (a - 'lots'::text) - 'featuredPrize'::text
          FROM jsonb_array_elements(v_body -> 'auctions') a
         WHERE coalesce(a ->> 'id', '') <> ''
         ORDER BY a ->> 'id'
        ON CONFLICT (auction_id) DO UPDATE
          SET title = EXCLUDED.title, state = EXCLUDED.state, currency = EXCLUDED.currency, hidden = EXCLUDED.hidden,
              opens_at = EXCLUDED.opens_at, scheduled_end_at = EXCLUDED.scheduled_end_at,
              current_end_at = EXCLUDED.current_end_at, eligible_edition_count = EXCLUDED.eligible_edition_count,
              lots = EXCLUDED.lots, featured_prize = EXCLUDED.featured_prize, detail = EXCLUDED.detail,
              last_seen_at = now();
        GET DIAGNOSTICS v_n = ROW_COUNT;
        v_listed := v_listed + v_n;

      ELSIF v_req.kind = 'prices' THEN
        -- An auction with no eligible edition answers without the prices key (proto3 leaves an empty list out).
        IF v_body ? 'prices' AND jsonb_typeof(v_body -> 'prices') <> 'array' THEN
          UPDATE public.topshot_atlas_auction_requests
             SET collected_at = now(), status_code = 200, error = 'prices is not an array'
           WHERE request_id = v_req.request_id;
          v_http_failed := v_http_failed + 1;
          v_error := coalesce(v_error, 'prices: prices is not an array');
          CONTINUE;
        END IF;
        WITH p AS (
          SELECT DISTINCT ON (x ->> 'editionId') x ->> 'editionId' AS aid, (x ->> 'aspCents')::bigint AS cents
            FROM jsonb_array_elements(coalesce(v_body -> 'prices', '[]'::jsonb)) x
           WHERE coalesce(x ->> 'editionId', '') <> '' AND x ->> 'aspCents' ~ '^\d+$'
           ORDER BY x ->> 'editionId'
        )
        INSERT INTO public.topshot_atlas_auction_prices AS t
          (auction_id, atlas_edition_id, edition_id, asp_cents, first_asp_cents)
        SELECT v_req.ref, p.aid, m.rpc_edition_id, p.cents, p.cents
          FROM p
          LEFT JOIN public.topshot_atlas_edition_map m ON m.atlas_edition_id = p.aid
        ON CONFLICT (auction_id, atlas_edition_id) DO UPDATE
          SET edition_id     = coalesce(EXCLUDED.edition_id, t.edition_id),
              prev_asp_cents = CASE WHEN t.asp_cents <> EXCLUDED.asp_cents THEN t.asp_cents ELSE t.prev_asp_cents END,
              n_changes      = t.n_changes + CASE WHEN t.asp_cents <> EXCLUDED.asp_cents THEN 1 ELSE 0 END,
              changed_at     = CASE WHEN t.asp_cents <> EXCLUDED.asp_cents THEN now() ELSE t.changed_at END,
              asp_cents      = EXCLUDED.asp_cents,
              last_seen_at   = now();
        GET DIAGNOSTICS v_n = ROW_COUNT;
        v_price_rows := v_price_rows + v_n;
        v_price_reads := v_price_reads + 1;
        SELECT v_price_moved + count(*) INTO v_price_moved
          FROM public.topshot_atlas_auction_prices t
         WHERE t.auction_id = v_req.ref AND t.changed_at = now();
        UPDATE public.topshot_atlas_auctions a
           SET prices_fetched_at = now(),
               prices_count  = (SELECT count(*) FROM public.topshot_atlas_auction_prices t
                                 WHERE t.auction_id = a.auction_id AND t.last_seen_at = now()),
               prices_mapped = (SELECT count(*) FROM public.topshot_atlas_auction_prices t
                                 WHERE t.auction_id = a.auction_id AND t.last_seen_at = now() AND t.edition_id IS NOT NULL)
         WHERE a.auction_id = v_req.ref;
      END IF;

      UPDATE public.topshot_atlas_auction_requests
         SET collected_at = now(), status_code = 200 WHERE request_id = v_req.request_id;
      v_http_ok := v_http_ok + 1;
    END LOOP;

    -- 2. ask: the list every tick, and at most two eligible-value reads
    IF NOT EXISTS (SELECT 1 FROM public.topshot_atlas_auction_requests q WHERE q.collected_at IS NULL AND q.kind = 'list') THEN
      v_id := net.http_post(url := c_base || 'ListAuctions', body := '{"product":"nba"}'::jsonb,
                            headers := c_hdr, timeout_milliseconds := 10000);
      INSERT INTO public.topshot_atlas_auction_requests (request_id, kind) VALUES (v_id, 'list');
      v_dispatched := v_dispatched + 1;
    END IF;
    FOR v_a IN
      SELECT a.auction_id
        FROM public.topshot_atlas_auctions a
       WHERE a.currency = 'moment_asp'
         AND a.state IN ('open', 'settled')
         AND a.hidden IS NOT TRUE
         AND coalesce(a.eligible_edition_count, 0) > 0
         AND (a.prices_fetched_at IS NULL
              OR (a.state = 'open' AND a.prices_fetched_at < now() - interval '6 hours')
              OR (a.state = 'settled' AND a.current_end_at IS NOT NULL AND a.prices_fetched_at < a.current_end_at))
         AND NOT EXISTS (SELECT 1 FROM public.topshot_atlas_auction_requests q
                          WHERE q.collected_at IS NULL AND q.kind = 'prices' AND q.ref = a.auction_id)
       ORDER BY (a.state = 'open') DESC, a.prices_fetched_at NULLS FIRST, a.opens_at DESC NULLS LAST, a.auction_id
       LIMIT 2
    LOOP
      v_id := net.http_post(url := c_base || 'GetAuctionEditionPrices',
                            body := jsonb_build_object('product', 'nba', 'auctionId', v_a.auction_id),
                            headers := c_hdr, timeout_milliseconds := 10000);
      INSERT INTO public.topshot_atlas_auction_requests (request_id, kind, ref) VALUES (v_id, 'prices', v_a.auction_id);
      v_dispatched := v_dispatched + 1;
    END LOOP;

    v_extra := jsonb_build_object(
      'source', 'atlas_auction_service',
      'http_ok', v_http_ok, 'http_failed', v_http_failed, 'still_pending', v_pending,
      'auctions_listed', v_listed, 'price_reads', v_price_reads, 'price_rows', v_price_rows,
      'prices_moved', v_price_moved, 'dispatched', v_dispatched,
      'open_auctions', (SELECT count(*) FROM public.topshot_atlas_auctions a
                         WHERE a.state = 'open' AND a.hidden IS NOT TRUE AND a.last_seen_at > now() - interval '3 hours'),
      'awaiting_prices', (SELECT count(*) FROM public.topshot_atlas_auctions a
                           WHERE a.currency = 'moment_asp' AND a.state IN ('open', 'settled') AND a.hidden IS NOT TRUE
                             AND coalesce(a.eligible_edition_count, 0) > 0 AND a.prices_fetched_at IS NULL));
    IF v_error IS NOT NULL THEN
      v_extra := v_extra || jsonb_build_object('error', v_error);
    END IF;
    -- ok = nothing read back failed, or at least one answer landed beside the failures.
    PERFORM public.log_pipeline_run('topshot-atlas-auctions', v_http_failed = 0 OR v_http_ok > 0, v_extra);
    RETURN v_extra || jsonb_build_object('ok', v_http_failed = 0 OR v_http_ok > 0);
  EXCEPTION WHEN query_canceled OR OTHERS THEN
    PERFORM public.log_pipeline_run('topshot-atlas-auctions', false,
      jsonb_build_object('error', left(SQLERRM, 300), 'sqlstate', SQLSTATE));
    RETURN jsonb_build_object('ok', false, 'error', SQLERRM);
  END;
END
$function$;

REVOKE EXECUTE ON FUNCTION public.topshot_atlas_auctions_tick() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.topshot_atlas_auctions_tick() TO postgres, service_role;

SELECT cron.schedule('rpc-topshot-atlas-auctions', '56 * * * *', $c$SELECT public.topshot_atlas_auctions_tick()$c$);

INSERT INTO public.pipeline_cadence_watchlist (pipeline, max_silent_minutes, severity, notes, is_active, max_minutes_without_success)
VALUES ('topshot-atlas-auctions', 180, 'info',
        'pg_cron rpc-topshot-atlas-auctions (56 * * * *) since 2026-12-16. Top Shot auctions and the official bid value of each eligible edition from Atlas AuctionService (topshot_atlas_auctions_tick); logs every tick. Silence = 3 missed ticks. ok=false = every answer read back failed, or the tick raised. Nothing user-facing reads it yet.',
        true, 720)
ON CONFLICT (pipeline) DO NOTHING;

-- ---------------------------------------------------------------------------------------------------------
-- PART C
-- ---------------------------------------------------------------------------------------------------------
DO $mig$
DECLARE
  v_src text; v_new text; v_def text;
  c_fn constant regprocedure := 'public.check_edge_fn_http_failures(interval)'::regprocedure;
  c_u  constant text := '(SELECT collected_at, status_code FROM public.fast_break_atlas_requests'
                     || ' UNION ALL SELECT collected_at, status_code FROM public.topshot_market_summary_requests'
                     || ' UNION ALL SELECT collected_at, status_code FROM public.topshot_atlas_auction_requests) q';
  a1 constant text := 'WHEN (SELECT can_attribute FROM bounds) AND cdy.request_id IS NOT NULL THEN ''candy-owner-cards''';
  n1 constant text := a1 || E'\n             WHEN (SELECT can_attribute FROM bounds) AND (fba.request_id IS NOT NULL OR tms.request_id IS NOT NULL OR taa.request_id IS NOT NULL) THEN ''topshot-builder-api''';
  a2 constant text := 'LEFT JOIN public.big_spender_candy_owner_checks cdy ON cdy.request_id = r.id';
  n2 constant text := a2 || E'\n      LEFT JOIN public.fast_break_atlas_requests fba ON fba.request_id = r.id'
                         || E'\n      LEFT JOIN public.topshot_market_summary_requests tms ON tms.request_id = r.id'
                         || E'\n      LEFT JOIN public.topshot_atlas_auction_requests taa ON taa.request_id = r.id';
  a3 constant text := 'WHEN ''candy-owner-cards'' THEN 23 ELSE 0 END';
  n3 constant text := 'WHEN ''candy-owner-cards'' THEN 23 WHEN ''topshot-builder-api'' THEN 24 ELSE 0 END';
  a4 constant text := '(\n\s*)ELSE(\s+jsonb_build_object\(\s+''severity'', CASE WHEN g\.status_code IN \(401, 403\) THEN ''critical'')';
  n4 constant text :=
       '\1WHEN ''topshot-builder-api'' THEN'
    || '\1  jsonb_build_object('
    || '\1    ''severity'', CASE WHEN NOT EXISTS (SELECT 1 FROM ' || c_u || ' WHERE q.status_code = 200 AND q.collected_at > now() - interval ''6 hours'')'
    || '\1                      AND (SELECT count(*) FROM ' || c_u || ' WHERE q.collected_at > now() - interval ''6 hours'' AND q.status_code IS DISTINCT FROM 200) >= 3'
    || '\1                     THEN ''high'' ELSE ''info'' END,'
    || '\1    ''type'',     ''edge_fn_http_error'','
    || '\1    ''pipeline'', ''topshot-builder-api-upstream-'' || g.status_code::text,'
    || '\1    ''detail'',   g.n || '' read(s) of Top Shot''''s public Atlas API by the Fast Break lane (fast_break_atlas_tick), the daily ledger check '''
    || '\1                || ''(topshot_market_summary_check_tick) or the auction lane (topshot_atlas_auctions_tick) returned HTTP '''
    || '\1                || g.status_code || '' in the last '' || p_window::text'
    || '\1                || ''. ATTRIBUTED, NOT GUESSED: net._http_response.id joined to fast_break_atlas_requests / '''
    || '\1                || ''topshot_market_summary_requests / topshot_atlas_auction_requests .request_id, recorded at dispatch. '''
    || '\1                || ''NOTHING IS WRITTEN WRONG: a failed read writes nothing and is asked again on a later tick. A 403 is a Cloudflare '''
    || '\1                || ''challenge and a plain-text 404 a route miss; both are base rate on these hosts. '''
    || '\1                || ''THIS ROW ESCALATES TO high when none of the three lanes collected a 200 in 6 h AND 3+ of their reads failed in that time. '''
    || '\1                || ''200s collected in 6 h: '' || (SELECT count(*) FROM ' || c_u || ' WHERE q.status_code = 200 AND q.collected_at > now() - interval ''6 hours'')'
    || '\1                || ''. Body: '' || COALESCE(g.sample, ''(empty)'')'
    || '\1  )'
    || '\1ELSE\2';
BEGIN
  SELECT prosrc INTO v_src FROM pg_proc WHERE oid = c_fn;
  IF md5(v_src) <> '875af14c9d3b395d377ed7fb68109707' THEN
    IF position('''topshot-builder-api-upstream-''' in v_src) > 0 THEN
      RETURN;   -- already spliced: replay is a no-op
    END IF;
    RAISE EXCEPTION 'premise: check_edge_fn_http_failures changed since read (md5 %)', md5(v_src);
  END IF;
  IF (length(v_src) - length(replace(v_src, a1, ''))) / length(a1) <> 1
     OR (length(v_src) - length(replace(v_src, a2, ''))) / length(a2) <> 1
     OR (length(v_src) - length(replace(v_src, a3, ''))) / length(a3) <> 1
     OR regexp_count(v_src, a4) <> 1 THEN
    RAISE EXCEPTION 'an anchor is not unique';
  END IF;
  v_new := regexp_replace(replace(replace(replace(v_src, a1, n1), a2, n2), a3, n3), a4, n4);
  IF position('JOIN public.fast_break_atlas_requests fba ON fba.request_id = r.id' in v_new) = 0
     OR position('JOIN public.topshot_market_summary_requests tms ON tms.request_id = r.id' in v_new) = 0
     OR position('JOIN public.topshot_atlas_auction_requests taa ON taa.request_id = r.id' in v_new) = 0
     OR position('THEN ''topshot-builder-api''' in v_new) = 0
     OR position('''topshot-builder-api'' THEN 24' in v_new) = 0
     OR position('''topshot-builder-api-upstream-''' in v_new) = 0
     OR regexp_count(v_new, 'CASE WHEN g\.status_code IN \(401, 403\) THEN ''critical''') <> 1 THEN
    RAISE EXCEPTION 'transform did not land';
  END IF;
  v_def := pg_get_functiondef(c_fn);
  IF (length(v_def) - length(replace(v_def, v_src, ''))) / length(v_src) <> 1 THEN
    RAISE EXCEPTION 'def does not carry prosrc verbatim';
  END IF;
  EXECUTE replace(v_def, v_src, v_new);
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = c_fn) <> md5(v_new) THEN RAISE EXCEPTION 'post: body did not land'; END IF;
  IF has_function_privilege('anon', 'public.check_edge_fn_http_failures(interval)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.check_edge_fn_http_failures(interval)', 'EXECUTE') THEN
    RAISE EXCEPTION 'post: anon/authenticated EXECUTE leaked';
  END IF;
  -- smoke: the spliced body must still execute (a failure here rolls the whole migration back)
  PERFORM public.check_edge_fn_http_failures(interval '2 hours');
END
$mig$;
