-- DB invariant: public.atlas_pack_market_tick / atlas_pack_book — the Atlas DistributionService
-- walk that gives Top Shot ('nba') and All Day ('nfl') a live pack ask book while Dapper Studio's
-- pack index is frozen (known-issue #218). Pins:
--   · page 0 alone sizes a pass (pages_expected from totalCount); the rest dispatch after it;
--   · a 200 page upserts its dists with the market fields; a dist with no ask is stored but
--     never published by the reader;
--   · a transient refusal (403) is re-asked with attempt+1 and does not fail the run; a page on
--     its last attempt fails the run (ok=false);
--   · a pass is the book ONLY when every page landed: before that the reader returns
--     complete_at NULL and no rows (a partial walk is never the market);
--   · a late page from an OLDER pass does not roll back a newer observation;
--   · the reader carries Studio's newest listing so the app can tell a frozen Studio index.
--
-- The DDL below is a VERBATIM copy of the committed migration (tables + four functions,
-- supabase/migrations/20261101022135_audit_20261031_atlas_pack_market_book.sql, minus its cron.schedule);
-- __tests__/db-invariants-drift-guard.test.ts fails CI if a function copy drifts from it.
--
-- Runs inside a rolled-back transaction so it leaves no residue.
BEGIN;

CREATE SCHEMA IF NOT EXISTS net;
CREATE TABLE net._http_response (id bigint PRIMARY KEY, status_code integer, error_msg text, content text);
CREATE SEQUENCE net.req_seq START 9000;
CREATE FUNCTION net.http_post(url text, body jsonb, headers jsonb, timeout_milliseconds integer)
RETURNS bigint LANGUAGE sql AS $$ SELECT nextval('net.req_seq') $$;

CREATE TABLE public.pipeline_log (pipeline text, rows_found integer, rows_written integer, ok boolean, error text, extra jsonb);
CREATE FUNCTION public.log_pipeline_run(p_pipeline text, p_started_at timestamptz, p_rows_found integer, p_rows_written integer,
  p_rows_skipped integer, p_ok boolean, p_error text, p_collection_slug text, p_cursor_before text, p_cursor_after text, p_extra jsonb)
RETURNS bigint LANGUAGE sql AS $$ INSERT INTO public.pipeline_log VALUES (p_pipeline, p_rows_found, p_rows_written, p_ok, p_error, p_extra) RETURNING 1::bigint $$;

CREATE TABLE public.topshot_atlas_market_requests (dispatched_at timestamptz, drained_at timestamptz, error text);
CREATE TABLE public.topshot_pack_sales_history (tx_hash text NOT NULL, block_time timestamptz);
CREATE TABLE public.allday_pack_sales_history (tx_hash text NOT NULL, block_time timestamptz);
INSERT INTO public.topshot_pack_sales_history VALUES ('e286f76d', '2026-10-29T14:50:30Z');
-- 2026-11-18: an Atlas-sourced sale (run_atlas_pack_sales_lane) NEWER than Studio's newest. It is not
-- Studio's index, so studio_newest_listing_at must still read 10-29 (else a frozen Studio reads current).
INSERT INTO public.topshot_pack_sales_history VALUES ('atlas:252d9e55-bd4b-5de8-8c44-f9ee84bea041', '2026-11-19T05:41:35Z');
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role; END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.atlas_pack_market (
  product           text        NOT NULL CHECK (product IN ('nba', 'nfl')),
  dist_id           text        NOT NULL,
  dist_uuid         text,
  title             text,
  tier              text,
  image_url         text,
  pack_type         text,
  dist_type         text,
  slots             integer,
  retail_usd        numeric,
  start_time        timestamptz,
  end_time          timestamptz,
  low_ask_usd       numeric,
  num_listed        integer,
  latest_listed_at  timestamptz,
  last_purchase_usd numeric,
  avg_sale_usd      numeric,
  observed_at       timestamptz NOT NULL,
  pass_started_at   timestamptz NOT NULL,
  PRIMARY KEY (product, dist_id)
);

CREATE TABLE IF NOT EXISTS public.atlas_pack_market_state (
  product                       text PRIMARY KEY CHECK (product IN ('nba', 'nfl')),
  pass_started_at               timestamptz,
  next_offset                   integer NOT NULL DEFAULT 0,
  pages_expected                integer,
  last_complete_pass_started_at timestamptz,
  last_complete_at              timestamptz,
  updated_at                    timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.atlas_pack_market_state (product) VALUES ('nba'), ('nfl') ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS public.atlas_pack_market_requests (
  request_id      bigint      PRIMARY KEY,
  product         text        NOT NULL,
  offset_at       integer     NOT NULL,
  attempt         integer     NOT NULL DEFAULT 1,
  pass_started_at timestamptz NOT NULL,
  dispatched_at   timestamptz NOT NULL DEFAULT now(),
  drained_at      timestamptz,
  status_code     integer,
  rows_upserted   integer,
  error           text
);
CREATE INDEX IF NOT EXISTS idx_atlas_pack_market_requests_open
  ON public.atlas_pack_market_requests (product) WHERE drained_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_atlas_pack_market_requests_pass
  ON public.atlas_pack_market_requests (product, pass_started_at);

ALTER TABLE public.atlas_pack_market          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.atlas_pack_market_state    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.atlas_pack_market_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.atlas_pack_market, public.atlas_pack_market_state, public.atlas_pack_market_requests
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.atlas_pack_market_ingest_page(p_product text, p_body jsonb, p_pass timestamptz)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_n integer;
BEGIN
  INSERT INTO public.atlas_pack_market AS t
    (product, dist_id, dist_uuid, title, tier, image_url, pack_type, dist_type, slots, retail_usd,
     start_time, end_time, low_ask_usd, num_listed, latest_listed_at, last_purchase_usd, avg_sale_usd,
     observed_at, pass_started_at)
  SELECT DISTINCT ON (x->>'id')
         p_product, x->>'id', x->>'uuid', x->>'title', x->>'tier', CASE WHEN x->>'imageUrl' ~* '^https://' THEN x->>'imageUrl' END,
         x->>'packType', x->>'type',
         CASE WHEN x->>'numberOfPackSlots' ~ '^[0-9]+$' THEN (x->>'numberOfPackSlots')::integer END,
         CASE WHEN jsonb_typeof(x->'price') = 'number' THEN (x->>'price')::numeric END,
         CASE WHEN pg_input_is_valid(x->>'startTime', 'timestamptz') THEN (x->>'startTime')::timestamptz END,
         CASE WHEN pg_input_is_valid(x->>'endTime', 'timestamptz') THEN (x->>'endTime')::timestamptz END,
         CASE WHEN x->>'packLowAskCents' ~ '^[0-9]+$' THEN (x->>'packLowAskCents')::numeric / 100 END,
         CASE WHEN x->>'packNumListed' ~ '^[0-9]+$' THEN (x->>'packNumListed')::integer END,
         CASE WHEN pg_input_is_valid(x->>'packLatestListedAt', 'timestamptz') THEN (x->>'packLatestListedAt')::timestamptz END,
         CASE WHEN x->>'packLastPurchasePriceCents' ~ '^[0-9]+$' THEN (x->>'packLastPurchasePriceCents')::numeric / 100 END,
         CASE WHEN x->>'packAverageSalePriceCents' ~ '^[0-9]+$' THEN (x->>'packAverageSalePriceCents')::numeric / 100 END,
         clock_timestamp(), p_pass
    FROM jsonb_array_elements(p_body -> 'distributions') x
   WHERE x->>'id' ~ '^[0-9]+$'
   ORDER BY x->>'id'
  ON CONFLICT (product, dist_id) DO UPDATE
     SET dist_uuid = EXCLUDED.dist_uuid, title = EXCLUDED.title, tier = EXCLUDED.tier,
         image_url = EXCLUDED.image_url, pack_type = EXCLUDED.pack_type, dist_type = EXCLUDED.dist_type,
         slots = EXCLUDED.slots, retail_usd = EXCLUDED.retail_usd, start_time = EXCLUDED.start_time,
         end_time = EXCLUDED.end_time, low_ask_usd = EXCLUDED.low_ask_usd, num_listed = EXCLUDED.num_listed,
         latest_listed_at = EXCLUDED.latest_listed_at, last_purchase_usd = EXCLUDED.last_purchase_usd,
         avg_sale_usd = EXCLUDED.avg_sale_usd, observed_at = EXCLUDED.observed_at,
         pass_started_at = EXCLUDED.pass_started_at
   -- A retried page from an OLDER pass landing late must not roll a newer observation back.
   WHERE EXCLUDED.pass_started_at >= t.pass_started_at;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$function$;

-- 2026-12-18: the Atlas base (and, where the function used a literal, its headers) now come from the routing helpers
-- (public.atlas_host_routing); these stubs answer the original host.
CREATE FUNCTION public.atlas_public_base(text, text) RETURNS text LANGUAGE sql AS $$ SELECT 'https://api.production.atlas.dapperlabs.com/public/atlas.v1.'::text $$;
CREATE FUNCTION public.atlas_market_headers(text) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;
CREATE OR REPLACE FUNCTION public.atlas_pack_market_request_page(p_product text, p_offset integer, p_attempt integer, p_pass timestamp with time zone)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_req bigint;
  v_site text := CASE p_product WHEN 'nfl' THEN 'https://nflallday.com' ELSE 'https://nbatopshot.com' END;
BEGIN
  v_req := net.http_post(
    url     := public.atlas_public_base(p_product, 'atlas_pack_market_request_page') || 'DistributionService/SearchDistributions',
    body    := jsonb_build_object('product', p_product, 'limit', '100', 'offset', p_offset::text),
    headers := public.atlas_market_headers(p_product),
    timeout_milliseconds := 30000);
  INSERT INTO public.atlas_pack_market_requests (request_id, product, offset_at, attempt, pass_started_at)
  VALUES (v_req, p_product, p_offset, p_attempt, p_pass);
  RETURN v_req;
END;
$function$;

CREATE OR REPLACE FUNCTION public.atlas_pack_market_tick()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  MAX_ATTEMPTS  constant integer  := 3;
  PER_TICK      constant integer  := 4;   -- pages dispatched per product per minute
  MAX_INFLIGHT  constant integer  := 4;   -- undrained pages per product
  PASS_EVERY    constant interval := interval '15 minutes';
  PASS_ABANDON  constant interval := interval '60 minutes';
  -- 2026-11-30: a page that failed for good is re-asked IN THE SAME PASS after this cooldown,
  -- instead of stranding the pass until PASS_ABANDON. Measured that day: one page losing three
  -- consecutive 1-minute 403 challenges cost a whole nfl pass, three passes in a row (10:05 AM,
  -- 11:06 AM, 12:06 PM PT), so the All Day fallback book went 4 h without a complete walk --
  -- through a Studio HTTP 530 outage, when it was the only book there was.
  REASK_COOLDOWN constant interval := interval '5 minutes';
  v_started   timestamptz := clock_timestamp();
  r           record;
  s           record;
  v_body      jsonb;
  v_retry     boolean;
  v_n         integer;
  v_pages     integer := 0;
  v_failed    integer := 0;
  v_retried   integer := 0;
  v_written   integer := 0;
  v_sent      integer := 0;
  v_completed jsonb := '[]'::jsonb;
  v_errors    jsonb := '[]'::jsonb;
  v_market    integer;
  v_market403 integer;
  v_held      boolean;
  v_inflight  integer;
  v_k         integer;
  v_ok_pages  integer;
  v_reasked   integer := 0;
  q2          record;
BEGIN
  DELETE FROM public.atlas_pack_market_requests WHERE drained_at < now() - interval '2 days';

  -- ── drain ────────────────────────────────────────────────────────────────
  FOR r IN
    SELECT q.request_id, q.product, q.offset_at, q.attempt, q.pass_started_at,
           h.status_code, h.error_msg, h.content, (h.id IS NOT NULL) AS has_resp
      FROM public.atlas_pack_market_requests q
      LEFT JOIN net._http_response h ON h.id = q.request_id
     WHERE q.drained_at IS NULL
       AND (h.id IS NOT NULL OR q.dispatched_at < now() - interval '10 minutes')
     ORDER BY q.request_id
     LIMIT 60
  LOOP
    v_pages := v_pages + 1;
    v_body := CASE WHEN r.has_resp AND r.status_code = 200 AND r.content IS NOT NULL
                        AND pg_input_is_valid(r.content, 'jsonb') THEN r.content::jsonb END;
    IF v_body IS NULL OR jsonb_typeof(v_body -> 'distributions') IS DISTINCT FROM 'array' THEN
      v_retry := r.attempt < MAX_ATTEMPTS
                 AND (NOT r.has_resp OR r.status_code IS NULL
                      OR r.status_code IN (403, 408, 429) OR r.status_code >= 500);
      UPDATE public.atlas_pack_market_requests
         SET drained_at = clock_timestamp(), status_code = r.status_code,
             error = CASE WHEN v_retry THEN 'retried ' ELSE '' END
                  || CASE WHEN NOT r.has_resp THEN 'no-response'
                          ELSE coalesce(r.status_code::text, 'no-status') || ': ' || left(coalesce(r.error_msg, r.content, ''), 200) END
       WHERE request_id = r.request_id;
      IF v_retry THEN
        PERFORM public.atlas_pack_market_request_page(r.product, r.offset_at, r.attempt + 1, r.pass_started_at);
        v_retried := v_retried + 1;
      ELSE
        v_failed := v_failed + 1;
        v_errors := v_errors || jsonb_build_object('product', r.product, 'offset', r.offset_at,
                      'status', r.status_code, 'has_response', r.has_resp);
      END IF;
      CONTINUE;
    END IF;

    v_n := public.atlas_pack_market_ingest_page(r.product, v_body, r.pass_started_at);
    v_written := v_written + v_n;
    UPDATE public.atlas_pack_market_requests
       SET drained_at = clock_timestamp(), status_code = 200, rows_upserted = v_n
     WHERE request_id = r.request_id;
    -- The first page of a pass sizes it. totalCount is a string on the wire.
    IF r.offset_at = 0 AND v_body -> 'pagination' ->> 'totalCount' ~ '^[0-9]+$' THEN
      UPDATE public.atlas_pack_market_state
         SET pages_expected = greatest(1, ceil(((v_body -> 'pagination' ->> 'totalCount')::integer) / 100.0)::integer),
             updated_at = now()
       WHERE product = r.product AND pass_started_at = r.pass_started_at;
    END IF;
  END LOOP;

  -- ── completion: a pass is the book only when EVERY page of it landed ─────
  FOR s IN SELECT * FROM public.atlas_pack_market_state LOOP
    IF s.pass_started_at IS NOT NULL AND s.pages_expected IS NOT NULL
       AND s.last_complete_pass_started_at IS DISTINCT FROM s.pass_started_at THEN
      SELECT count(DISTINCT q.offset_at) INTO v_ok_pages
        FROM public.atlas_pack_market_requests q
       WHERE q.product = s.product AND q.pass_started_at = s.pass_started_at AND q.rows_upserted IS NOT NULL
         AND q.offset_at < s.pages_expected * 100;
      IF v_ok_pages >= s.pages_expected THEN
        UPDATE public.atlas_pack_market_state
           SET last_complete_pass_started_at = s.pass_started_at, last_complete_at = clock_timestamp(), updated_at = now()
         WHERE product = s.product;
        v_completed := v_completed || to_jsonb(s.product);
      END IF;
    END IF;
  END LOOP;

  -- ── dispatch ─────────────────────────────────────────────────────────────
  -- Hold while the Atlas market lane is being challenged (topshot_pack_supply_tick's rule):
  -- that lane is the one the moment Sniper reads, this one is the fallback book.
  SELECT count(*), count(*) FILTER (WHERE error LIKE 'atlas 403%')
    INTO v_market, v_market403
    FROM public.topshot_atlas_market_requests
   WHERE dispatched_at > now() - interval '10 minutes' AND drained_at IS NOT NULL;
  v_held := v_market >= 4 AND v_market403 * 2 > v_market;

  IF NOT v_held THEN
    FOR s IN SELECT * FROM public.atlas_pack_market_state ORDER BY product LOOP
      -- A new pass: none yet, the last one completed and is PASS_EVERY old, or it has
      -- been stuck for PASS_ABANDON (a page out of attempts never completes it).
      IF s.pass_started_at IS NULL
         OR (s.last_complete_pass_started_at = s.pass_started_at AND s.pass_started_at < now() - PASS_EVERY)
         OR s.pass_started_at < now() - PASS_ABANDON THEN
        UPDATE public.atlas_pack_market_state
           SET pass_started_at = clock_timestamp(), next_offset = 0, pages_expected = NULL, updated_at = now()
         WHERE product = s.product
        RETURNING * INTO s;
      END IF;
      SELECT count(*) INTO v_inflight FROM public.atlas_pack_market_requests
       WHERE product = s.product AND drained_at IS NULL;
      -- Re-ask (attempt 1) an offset of THIS incomplete pass whose every request has drained and
      -- none landed, once its last failure is REASK_COOLDOWN old. Page 0 included: an unsized pass
      -- dispatches nothing else, so a lost page 0 is the costliest page to strand.
      IF s.last_complete_pass_started_at IS DISTINCT FROM s.pass_started_at THEN
        FOR q2 IN
          SELECT q.offset_at
            FROM public.atlas_pack_market_requests q
           WHERE q.product = s.product AND q.pass_started_at = s.pass_started_at
             AND (s.pages_expected IS NULL OR q.offset_at < s.pages_expected * 100)
           GROUP BY q.offset_at
          HAVING bool_and(q.drained_at IS NOT NULL) AND bool_and(q.rows_upserted IS NULL)
             AND max(q.drained_at) < now() - REASK_COOLDOWN
           ORDER BY q.offset_at
           LIMIT greatest(MAX_INFLIGHT - v_inflight, 0)
        LOOP
          PERFORM public.atlas_pack_market_request_page(s.product, q2.offset_at, 1, s.pass_started_at);
          v_inflight := v_inflight + 1; v_sent := v_sent + 1; v_reasked := v_reasked + 1;
        END LOOP;
      END IF;
      v_k := 0;
      WHILE v_k < PER_TICK AND v_inflight < MAX_INFLIGHT
            -- Page 0 alone until it sizes the pass; then up to the last page.
            AND ((s.pages_expected IS NULL AND s.next_offset = 0)
                 OR (s.pages_expected IS NOT NULL AND s.next_offset < s.pages_expected * 100)) LOOP
        PERFORM public.atlas_pack_market_request_page(s.product, s.next_offset, 1, s.pass_started_at);
        UPDATE public.atlas_pack_market_state SET next_offset = next_offset + 100, updated_at = now()
         WHERE product = s.product RETURNING * INTO s;
        v_k := v_k + 1; v_inflight := v_inflight + 1; v_sent := v_sent + 1;
      END LOOP;
    END LOOP;
  END IF;

  IF v_pages > 0 THEN
    -- ok = no page failed for good AND the tick moved a walk forward (rows written, or a page
    -- re-asked that may still land). rows_written = dist rows actually upserted.
    PERFORM public.log_pipeline_run(
      'atlas-pack-market', v_started, v_pages, v_written, v_failed,
      v_failed = 0 AND (v_written > 0 OR v_retried > 0),
      CASE WHEN v_failed > 0 THEN v_failed || ' page(s) failed' END,
      NULL, NULL, NULL,
      jsonb_build_object('pages', v_pages, 'pages_failed', v_failed, 'pages_retried', v_retried,
                         'pages_reasked', v_reasked,
                         'rows_upserted', v_written, 'pages_sent', v_sent, 'held', v_held,
                         'passes_completed', v_completed, 'errors_sample', v_errors));
  END IF;
  RETURN jsonb_build_object('pages', v_pages, 'pages_failed', v_failed, 'pages_retried', v_retried,
                            'pages_reasked', v_reasked,
                            'rows_upserted', v_written, 'pages_sent', v_sent, 'held', v_held,
                            'passes_completed', v_completed);
END;
$function$;

CREATE OR REPLACE FUNCTION public.atlas_pack_book(p_product text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH st AS (
    SELECT * FROM public.atlas_pack_market_state WHERE product = p_product
  ), book AS (
    SELECT m.* FROM public.atlas_pack_market m, st
     WHERE m.product = p_product
       AND st.last_complete_pass_started_at IS NOT NULL
       AND m.pass_started_at >= st.last_complete_pass_started_at
  )
  SELECT jsonb_build_object(
    'product', p_product,
    'complete_at', (SELECT last_complete_at FROM st),
    'complete_pass_started_at', (SELECT last_complete_pass_started_at FROM st),
    'dists_in_book', (SELECT count(*) FROM book),
    'atlas_newest_listing_at', (SELECT max(latest_listed_at) FROM book),
    -- Studio's sales mirror stamps each row with the LISTING's creation block, so its max is the
    -- newest listing Studio has indexed — the like-for-like comparison with Atlas's.
    -- 2026-11-18: Atlas-sourced rows ('atlas:' tx_hash, run_atlas_pack_sales_lane) are excluded --
    -- they are not Studio's index, and counting them would call a frozen Studio current.
    'studio_newest_listing_at', CASE p_product
        WHEN 'nba' THEN (SELECT max(block_time) FROM public.topshot_pack_sales_history WHERE tx_hash NOT LIKE 'atlas:%')
        WHEN 'nfl' THEN (SELECT max(block_time) FROM public.allday_pack_sales_history WHERE tx_hash NOT LIKE 'atlas:%') END,
    'rows', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'dist_id', b.dist_id, 'dist_uuid', b.dist_uuid, 'title', b.title, 'tier', b.tier,
               'image_url', b.image_url, 'pack_type', b.pack_type, 'dist_type', b.dist_type,
               'slots', b.slots, 'retail_usd', b.retail_usd, 'start_time', b.start_time,
               'low_ask_usd', b.low_ask_usd, 'num_listed', b.num_listed,
               'latest_listed_at', b.latest_listed_at, 'observed_at', b.observed_at)
             ORDER BY b.dist_id)
        FROM book b WHERE b.num_listed > 0 AND b.low_ask_usd > 0), '[]'::jsonb)
  )
$function$;

REVOKE ALL ON FUNCTION public.atlas_pack_market_ingest_page(text, jsonb, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.atlas_pack_market_request_page(text, integer, integer, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.atlas_pack_market_tick() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.atlas_pack_book(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.atlas_pack_book(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.atlas_pack_market_tick() TO service_role;


-- ── helpers ────────────────────────────────────────────────────────────────
CREATE FUNCTION pg_temp.page(p_ids text[], p_total integer, p_ask text DEFAULT '1500', p_listed text DEFAULT '3')
RETURNS text LANGUAGE sql AS $$
  SELECT jsonb_build_object(
    'distributions', (SELECT jsonb_agg(jsonb_build_object(
        'id', i, 'uuid', 'u-' || i, 'title', 'Pack ' || i, 'tier', 'common', 'price', 10,
        'numberOfPackSlots', '3', 'packLowAskCents', p_ask, 'packNumListed', p_listed,
        'packLatestListedAt', '2026-10-31T22:54:03.302869Z', 'packLastPurchasePriceCents', '1400'))
      FROM unnest(p_ids) i),
    'pagination', jsonb_build_object('totalCount', p_total::text, 'hasMore', true))::text
$$;
-- Answer every undrained request for a product with the given status/body.
CREATE FUNCTION pg_temp.answer(p_product text, p_offset integer, p_status integer, p_body text)
RETURNS void LANGUAGE sql AS $$
  INSERT INTO net._http_response (id, status_code, content)
  SELECT q.request_id, p_status, p_body FROM public.atlas_pack_market_requests q
   WHERE q.product = p_product AND q.offset_at = p_offset AND q.drained_at IS NULL
  ON CONFLICT (id) DO NOTHING
$$;

DO $$
DECLARE v jsonb; b jsonb; n integer;
BEGIN
  -- Tick 1: a fresh pass dispatches page 0 ONLY per product (it sizes the pass).
  v := public.atlas_pack_market_tick();
  SELECT count(*) INTO n FROM public.atlas_pack_market_requests;
  ASSERT n = 2, format('tick 1 should send page 0 for nba and nfl only, sent %s', n);

  -- Page 0 lands for nba: 150 dists => 2 pages. nfl stays unanswered.
  PERFORM pg_temp.answer('nba', 0, 200, pg_temp.page(ARRAY['8911','8905','8783'], 150));
  v := public.atlas_pack_market_tick();
  ASSERT (SELECT pages_expected FROM public.atlas_pack_market_state WHERE product = 'nba') = 2, 'page 0 sizes the pass';
  ASSERT (SELECT count(*) FROM public.atlas_pack_market WHERE product = 'nba') = 3, 'page 0 rows upserted';
  ASSERT (SELECT low_ask_usd FROM public.atlas_pack_market WHERE dist_id = '8905') = 15.00, 'cents -> dollars';
  ASSERT (SELECT count(*) FROM public.atlas_pack_market_requests WHERE product = 'nba' AND offset_at = 100) = 1,
    'page 1 dispatched once the pass is sized';

  -- Before page 1 lands the pass is PARTIAL: the reader publishes nothing.
  b := public.atlas_pack_book('nba');
  ASSERT b->>'complete_at' IS NULL, 'a partial pass has no complete_at';
  ASSERT jsonb_array_length(b->'rows') = 0, 'a partial pass publishes no rows';

  -- Page 1 is challenged (403): re-asked, run still ok.
  PERFORM pg_temp.answer('nba', 100, 403, '<html>Just a moment</html>');
  v := public.atlas_pack_market_tick();
  ASSERT (v->>'pages_retried')::integer = 1, format('403 should be re-asked: %s', v);
  ASSERT (SELECT ok FROM public.pipeline_log ORDER BY ctid DESC LIMIT 1), 'a re-asked page does not fail the run';
  ASSERT (SELECT count(*) FROM public.atlas_pack_market_requests WHERE product = 'nba' AND offset_at = 100 AND attempt = 2) = 1,
    'retry carries attempt 2';

  -- The retry lands with a dist that has NO ask: stored, never published. The pass completes.
  PERFORM pg_temp.answer('nba', 100, 200, pg_temp.page(ARRAY['709'], 150, '0', '0'));
  v := public.atlas_pack_market_tick();
  ASSERT v->'passes_completed' ? 'nba', format('the pass completes when every page landed: %s', v);
  b := public.atlas_pack_book('nba');
  ASSERT b->>'complete_at' IS NOT NULL, 'complete pass stamps complete_at';
  ASSERT (b->>'dists_in_book')::integer = 4, 'all four dists are in the book';
  ASSERT jsonb_array_length(b->'rows') = 3, 'only dists with a real ask are published';
  ASSERT NOT EXISTS (SELECT 1 FROM jsonb_array_elements(b->'rows') r WHERE r->>'dist_id' = '709'), 'no-ask dist withheld';
  ASSERT (b->>'studio_newest_listing_at')::timestamptz = '2026-10-29T14:50:30Z', 'studio newest listing carried -- and an atlas: row newer than it is NOT counted';
  ASSERT (b->>'atlas_newest_listing_at')::timestamptz = '2026-10-31T22:54:03.302869Z', 'atlas newest listing carried';

  -- A late page from an OLDER pass must not roll back a newer observation.
  UPDATE public.atlas_pack_market SET pass_started_at = now() + interval '1 hour', low_ask_usd = 99 WHERE dist_id = '8911';
  n := public.atlas_pack_market_ingest_page('nba', pg_temp.page(ARRAY['8911'], 150, '100')::jsonb, now());
  ASSERT n = 0 AND (SELECT low_ask_usd FROM public.atlas_pack_market WHERE dist_id = '8911') = 99, 'older pass cannot overwrite';

  -- 2026-12-04: imageUrl is stored only when it is an https:// URL (Atlas sends placeholder TEXT for some dists).
  n := public.atlas_pack_market_ingest_page('nba',
         '{"distributions":[{"id":"7871","imageUrl":"Add a pack art to the Packs tab!"},{"id":"7872","imageUrl":"https://x.test/a.png"},{"id":"7873","imageUrl":""}]}'::jsonb,
         now() + interval '2 hours');
  ASSERT n = 3, format('three placeholder-image dists ingested: %s', n);
  ASSERT (SELECT image_url FROM public.atlas_pack_market WHERE dist_id = '7871') IS NULL, 'placeholder text is not stored as an image';
  ASSERT (SELECT image_url FROM public.atlas_pack_market WHERE dist_id = '7872') = 'https://x.test/a.png', 'a real https image is kept';
  ASSERT (SELECT image_url FROM public.atlas_pack_market WHERE dist_id = '7873') IS NULL, 'empty imageUrl stays NULL';

  -- nfl page 0 fails on its last attempt: the run is NOT ok.
  UPDATE public.atlas_pack_market_requests SET attempt = 3 WHERE product = 'nfl' AND drained_at IS NULL;
  PERFORM pg_temp.answer('nfl', 0, 500, 'boom');
  v := public.atlas_pack_market_tick();
  ASSERT (v->>'pages_failed')::integer = 1, format('last-attempt failure counted: %s', v);
  ASSERT NOT (SELECT ok FROM public.pipeline_log ORDER BY ctid DESC LIMIT 1), 'a page out of attempts fails the run';
  ASSERT (public.atlas_pack_book('nfl')->>'complete_at') IS NULL, 'nfl never completed';

  -- 2026-11-30: a page out of attempts is RE-ASKED in the same pass once REASK_COOLDOWN has passed --
  -- not stranded until PASS_ABANDON. Inside the cooldown nothing is re-sent.
  v := public.atlas_pack_market_tick();
  ASSERT (v->>'pages_reasked')::integer = 0, format('no re-ask inside the cooldown: %s', v);
  ASSERT (SELECT count(*) FROM public.atlas_pack_market_requests WHERE product = 'nfl' AND drained_at IS NULL) = 0,
    'nothing nfl in flight inside the cooldown';
  UPDATE public.atlas_pack_market_requests SET drained_at = now() - interval '6 minutes' WHERE product = 'nfl';
  v := public.atlas_pack_market_tick();
  ASSERT (v->>'pages_reasked')::integer = 1, format('the failed page 0 is re-asked after the cooldown: %s', v);
  ASSERT (SELECT count(*) FROM public.atlas_pack_market_requests
           WHERE product = 'nfl' AND offset_at = 0 AND attempt = 1 AND drained_at IS NULL) = 1,
    're-ask is a fresh attempt 1 of the SAME pass';
  ASSERT (SELECT count(DISTINCT pass_started_at) FROM public.atlas_pack_market_requests WHERE product = 'nfl') = 1,
    'the pass was not thrown away';
  -- The re-asked page 0 lands: the pass sizes and proceeds.
  PERFORM pg_temp.answer('nfl', 0, 200, pg_temp.page(ARRAY['1201'], 50));
  v := public.atlas_pack_market_tick();
  ASSERT v->'passes_completed' ? 'nfl', format('a re-asked page completes the pass: %s', v);
  -- A page that already LANDED is never re-asked, however old.
  UPDATE public.atlas_pack_market_requests SET drained_at = now() - interval '6 minutes' WHERE product = 'nba';
  v := public.atlas_pack_market_tick();
  ASSERT (SELECT count(*) FROM public.atlas_pack_market_requests WHERE product = 'nba' AND drained_at IS NULL) = 0,
    'a completed pass re-asks nothing';

  -- The reader is not callable by anon.
  ASSERT NOT has_function_privilege('anon', 'public.atlas_pack_book(text)', 'EXECUTE'), 'anon cannot read the book';
  ASSERT NOT has_function_privilege('anon', 'public.atlas_pack_market_tick()', 'EXECUTE'), 'anon cannot tick';
END $$;

ROLLBACK;
