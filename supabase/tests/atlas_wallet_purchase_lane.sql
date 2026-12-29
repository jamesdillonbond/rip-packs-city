-- DB invariant: the wallet purchase-history lane (2026-12-28): run_atlas_wallet_purchase_lane,
-- apply_atlas_wallet_purchases, apply_atlas_ownership_stage, seed_atlas_wallet_purchase_walks.
--   * a held item with no row gets its own purchase: price, date, seller; the newest purchase wins
--   * a lone unpriced 'unknown' row gains the price; a PRICED row is never touched
--   * an item sold again after the purchase, not held, or bought from itself is left alone
--   * a delivery from a Dapper account is a $0 pull before the rewards store opened and is left alone after it
--   * a gift gets its date and NO price
--   * a page holding anyone else's row writes nothing (Atlas ignores a filter it does not know)
--   * paging moves by completedAt, and by offset only while one instant fills the page
--   * an unreadable answer is asked again and never ends the walk
-- Function bodies below are VERBATIM from
-- supabase/migrations/20261229023702_audit_20261228_wallet_purchase_history_from_atlas.sql.
BEGIN;
SET LOCAL client_min_messages = warning;
CREATE SCHEMA net; CREATE SCHEMA flowty_archive;
CREATE TABLE net._http_response (id bigint, status_code int, content text, timed_out boolean);
CREATE SEQUENCE net.rq START 100;
CREATE TABLE net.sent (id bigint, url text, body jsonb);
CREATE FUNCTION net.http_post(url text, body jsonb, headers jsonb, timeout_milliseconds int) RETURNS bigint LANGUAGE sql AS
$$ INSERT INTO net.sent VALUES (nextval('net.rq'), url, body) RETURNING id $$;
CREATE FUNCTION public.atlas_public_base(p_product text, p_lane text) RETURNS text LANGUAGE sql AS $$ SELECT 'https://x/' $$;
CREATE FUNCTION public.atlas_market_headers(p_product text) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;
CREATE TABLE public.atlas_ondemand_requests (request_id bigint PRIMARY KEY, fn text NOT NULL, dispatched_at timestamptz DEFAULT now());
CREATE TABLE public.runs (pipeline text, ok boolean, written int, err text, extra jsonb);
CREATE FUNCTION public.log_pipeline_run(p_pipeline text, p_started_at timestamptz, p_rows_found int, p_rows_written int, p_rows_skipped int,
  p_ok boolean, p_error text, p_collection_slug text, p_cursor_before text, p_cursor_after text, p_extra jsonb) RETURNS void LANGUAGE sql AS
$$ INSERT INTO public.runs VALUES (p_pipeline, p_ok, p_rows_written, p_error, p_extra) $$;
CREATE FUNCTION public.run_atlas_ownership_stage_lane(p_batch int) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;
CREATE TABLE public.collections (id uuid PRIMARY KEY, slug text);
INSERT INTO public.collections VALUES ('95f28a17-224a-4025-96ad-adf8a4c63bfd','nba_top_shot'), ('dee28451-5d62-409e-a1ad-a83f763ac070','nfl_all_day'),
  ('06248cc4-b85f-47cd-af67-1855d14acd75','laliga_golazos'), ('7dd9dd11-e8b6-45c4-ac99-71331f959714','disney_pinnacle');
CREATE TABLE public.saved_wallets (wallet_addr text, pinned_at timestamptz);
CREATE TABLE public.wallet_moments_cache (wallet_address text, collection_id uuid, moment_id text);
CREATE TABLE public.sales (nft_id text, collection_id uuid, sold_at timestamptz);
CREATE TABLE public.pinnacle_sales (nft_id text, sold_at timestamptz);
CREATE TABLE public.moment_acquisitions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), nft_id text NOT NULL, wallet text NOT NULL,
  buy_price numeric, acquired_date timestamptz, acquired_type int NOT NULL DEFAULT 1, seller_address text, transaction_hash text,
  source text NOT NULL DEFAULT 'flowty_ingest', created_at timestamptz NOT NULL DEFAULT now(), collection_id uuid,
  acquisition_method text NOT NULL DEFAULT 'unknown', acquisition_confidence text, source_address text,
  UNIQUE (nft_id, wallet, transaction_hash));
CREATE TABLE flowty_archive.acq_own_history_backfill_20261114 (acq_id uuid NOT NULL, wallet text NOT NULL, collection_id uuid NOT NULL,
  nft_id text NOT NULL, arm text NOT NULL, price numeric, prior jsonb, written_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.atlas_ownership_stage (collection_id uuid NOT NULL, nft_id text NOT NULL, wallet text NOT NULL, product text NOT NULL,
  status text NOT NULL DEFAULT 'pending', fetched_at timestamptz, deposited_at timestamptz, acquisition_type text, prior_owner text,
  seeded_at timestamptz NOT NULL DEFAULT now(), applied_at timestamptz, applied_result text, PRIMARY KEY (collection_id, nft_id, wallet));

CREATE TABLE IF NOT EXISTS public.atlas_wallet_purchase_walks (
  product text NOT NULL CHECK (product IN ('nba', 'nfl', 'laliga', 'disney')),
  wallet text NOT NULL CHECK (wallet ~ '^0x[0-9a-f]{16}$'),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_flight', 'done', 'failed', 'not_needed')),
  next_min timestamptz,               -- minCompletedAt of the next page; NULL = from the beginning
  next_offset int NOT NULL DEFAULT 0, -- only non-zero while one instant fills a whole page
  attempts int NOT NULL DEFAULT 0,    -- consecutive unreadable answers
  request_id bigint,
  dispatched_at timestamptz,
  finished_at timestamptz,
  saved_at timestamptz,               -- newest wallets are walked first
  pages int NOT NULL DEFAULT 0,
  purchases int NOT NULL DEFAULT 0,
  last_result jsonb,
  last_error text,
  PRIMARY KEY (product, wallet)
);
CREATE TABLE IF NOT EXISTS public.atlas_wallet_purchases (
  product text NOT NULL,
  purchase_id text NOT NULL,          -- Atlas transaction uuid
  wallet text NOT NULL,
  nft_id text NOT NULL,
  price_usd numeric NOT NULL,
  seller text,
  is_offer boolean NOT NULL DEFAULT false,
  completed_at timestamptz NOT NULL,
  fetched_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (product, purchase_id)
);

CREATE OR REPLACE FUNCTION public.seed_atlas_wallet_purchase_walks(p_limit integer DEFAULT 6)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $f$
DECLARE r record; v_need boolean; v_n int := 0;
BEGIN
  FOR r IN
    WITH sw AS (
      SELECT lower(trim(wallet_addr)) AS wallet, max(pinned_at) AS saved_at
      FROM public.saved_wallets WHERE lower(trim(wallet_addr)) ~ '^0x[0-9a-f]{16}$' GROUP BY 1
    ), p AS (
      SELECT c.id AS collection_id,
             CASE c.slug WHEN 'nba_top_shot' THEN 'nba' WHEN 'nfl_all_day' THEN 'nfl'
                         WHEN 'laliga_golazos' THEN 'laliga' ELSE 'disney' END AS product
      FROM public.collections c
      WHERE c.slug IN ('nba_top_shot', 'nfl_all_day', 'laliga_golazos', 'disney_pinnacle')
    )
    SELECT sw.wallet, sw.saved_at, p.product, p.collection_id
    FROM sw CROSS JOIN p
    LEFT JOIN public.atlas_wallet_purchase_walks w ON w.wallet = sw.wallet AND w.product = p.product
    WHERE (w.wallet IS NULL
           OR (w.status IN ('done', 'not_needed', 'failed') AND w.finished_at < now() - interval '7 days'))
      AND EXISTS (SELECT 1 FROM public.wallet_moments_cache m
                   WHERE m.wallet_address = sw.wallet AND m.collection_id = p.collection_id)
    ORDER BY (w.wallet IS NOT NULL), sw.saved_at DESC NULLS LAST, sw.wallet, p.product
    LIMIT greatest(coalesce(p_limit, 6), 0)
  LOOP
    v_need := EXISTS (
      SELECT 1 FROM public.wallet_moments_cache m
      WHERE m.wallet_address = r.wallet AND m.collection_id = r.collection_id
        AND NOT EXISTS (SELECT 1 FROM public.moment_acquisitions a
                         WHERE a.nft_id = m.moment_id AND a.wallet = r.wallet AND a.collection_id = r.collection_id
                           AND a.buy_price IS NOT NULL));
    INSERT INTO public.atlas_wallet_purchase_walks (product, wallet, status, saved_at, finished_at)
    VALUES (r.product, r.wallet, CASE WHEN v_need THEN 'pending' ELSE 'not_needed' END, r.saved_at,
            CASE WHEN v_need THEN NULL ELSE clock_timestamp() END)
    ON CONFLICT (product, wallet) DO UPDATE
      SET status = EXCLUDED.status, finished_at = EXCLUDED.finished_at, saved_at = EXCLUDED.saved_at,
          attempts = 0, last_error = NULL;
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END $f$;

CREATE OR REPLACE FUNCTION public.apply_atlas_wallet_purchases(p_wallet text, p_product text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $f$
DECLARE
  v_coll uuid; v_pin uuid := '7dd9dd11-e8b6-45c4-ac99-71331f959714';
  v_new int; v_upd int; v_usd numeric;
BEGIN
  SELECT c.id INTO v_coll FROM public.collections c
   WHERE c.slug = CASE p_product WHEN 'nba' THEN 'nba_top_shot' WHEN 'nfl' THEN 'nfl_all_day'
                                 WHEN 'laliga' THEN 'laliga_golazos' WHEN 'disney' THEN 'disney_pinnacle' END;
  IF v_coll IS NULL OR p_wallet IS NULL THEN RAISE EXCEPTION 'unknown product % or no wallet', p_product; END IF;

  WITH last AS MATERIALIZED (
    SELECT DISTINCT ON (b.nft_id) b.nft_id, b.price_usd, b.seller, b.is_offer, b.completed_at, b.purchase_id
    FROM public.atlas_wallet_purchases b
    WHERE b.wallet = p_wallet AND b.product = p_product
    ORDER BY b.nft_id, b.completed_at DESC, b.purchase_id
  ), cand AS MATERIALIZED (
    SELECT l.*, a.id AS acq_id, a.prior
    FROM last l
    JOIN public.wallet_moments_cache m
      ON m.wallet_address = p_wallet AND m.collection_id = v_coll AND m.moment_id = l.nft_id
    LEFT JOIN LATERAL (
      SELECT count(*) AS n, min(x.id::text)::uuid AS id, min(to_jsonb(x)::text)::jsonb AS prior,
             bool_and(x.acquisition_method = 'unknown' AND x.buy_price IS NULL
                      -- a dated chain arrival is this purchase only when the days agree
                      AND (x.source NOT LIKE 'chain\_arrival%' OR x.acquired_date IS NULL
                           OR abs(x.acquired_date::date - l.completed_at::date) <= 1)) AS fillable
      FROM public.moment_acquisitions x
      WHERE x.nft_id = l.nft_id AND x.wallet = p_wallet AND x.collection_id = v_coll
    ) a ON true
    WHERE l.price_usd > 0 AND l.seller IS DISTINCT FROM p_wallet
      AND (a.n = 0 OR (a.n = 1 AND a.fillable))
      -- sold by anyone after this purchase = it came back some other way, so this is not how it was last acquired
      AND NOT EXISTS (SELECT 1 FROM public.sales s
                       WHERE v_coll <> v_pin AND s.nft_id = l.nft_id AND s.collection_id = v_coll
                         AND s.sold_at > l.completed_at + interval '2 minutes')
      AND NOT EXISTS (SELECT 1 FROM public.pinnacle_sales ps
                       WHERE v_coll = v_pin AND ps.nft_id = l.nft_id
                         AND ps.sold_at > l.completed_at + interval '2 minutes')
  ), ins AS (
    INSERT INTO public.moment_acquisitions (nft_id, wallet, buy_price, acquired_date, acquired_type, seller_address,
      transaction_hash, source, collection_id, acquisition_method, acquisition_confidence)
    SELECT c.nft_id, p_wallet, c.price_usd, c.completed_at, 1, c.seller, 'atlas:' || c.purchase_id,
           'atlas_purchase_history', v_coll, CASE WHEN c.is_offer THEN 'offer_accepted' ELSE 'marketplace' END, 'verified'
    FROM cand c WHERE c.acq_id IS NULL
    ON CONFLICT (nft_id, wallet, transaction_hash) DO NOTHING
    RETURNING id, nft_id, buy_price
  ), upd AS (
    UPDATE public.moment_acquisitions x
    SET buy_price = c.price_usd, acquired_date = c.completed_at, seller_address = c.seller,
        acquisition_method = CASE WHEN c.is_offer THEN 'offer_accepted' ELSE 'marketplace' END,
        acquisition_confidence = 'verified', source = 'atlas_purchase_history'
    FROM cand c WHERE x.id = c.acq_id
    RETURNING x.id, x.nft_id, x.buy_price
  ), rec AS (
    INSERT INTO flowty_archive.acq_own_history_backfill_20261114 (acq_id, wallet, collection_id, nft_id, arm, price, prior)
    SELECT i.id, p_wallet, v_coll, i.nft_id, 'D_atlas_buy', i.buy_price, NULL::jsonb FROM ins i
    UNION ALL
    SELECT u.id, p_wallet, v_coll, u.nft_id, 'E_atlas_buy_known', u.buy_price, c.prior
    FROM upd u JOIN cand c ON c.acq_id = u.id
    RETURNING arm, price
  )
  SELECT count(*) FILTER (WHERE arm = 'D_atlas_buy'), count(*) FILTER (WHERE arm = 'E_atlas_buy_known'),
         coalesce(sum(price), 0)
    INTO v_new, v_upd, v_usd FROM rec;
  RETURN jsonb_build_object('bought', v_new, 'price_added', v_upd, 'usd', v_usd);
END $f$;

CREATE OR REPLACE FUNCTION public.apply_atlas_ownership_stage(p_limit integer DEFAULT 1500)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $f$
DECLARE
  -- Dapper's delivery accounts: the list and its evidence are in apply_chain_arrival_pack_pulls.
  c_dapper constant text[] := ARRAY['0xe1f2a091f7bb5245', '0xb6f2481eba4df97b', '0xfa57101aa0d55954'];
  c_store_opened constant timestamptz := '2026-12-11 21:00:00+00';
  c_pin constant uuid := '7dd9dd11-e8b6-45c4-ac99-71331f959714';
  v_out jsonb;
BEGIN
  WITH s AS MATERIALIZED (
    SELECT t.collection_id, t.nft_id, t.wallet, t.product, t.deposited_at, t.acquisition_type, t.prior_owner
    FROM public.atlas_ownership_stage t
    WHERE t.status = 'ok' AND t.applied_at IS NULL
      -- a purchase waits for its wallet's purchase history, which carries the price
      AND (t.acquisition_type <> 'ACQUISITION_TYPE_PURCHASE'
           OR EXISTS (SELECT 1 FROM public.atlas_wallet_purchase_walks w
                       WHERE w.wallet = t.wallet AND w.product = t.product
                         AND w.status IN ('done', 'not_needed', 'failed') AND w.finished_at > t.seeded_at))
    ORDER BY t.fetched_at
    LIMIT greatest(coalesce(p_limit, 1500), 0)
  ), d AS MATERIALIZED (
    SELECT s.*, a.n, a.id AS acq_id, a.prior,
      CASE
        WHEN NOT EXISTS (SELECT 1 FROM public.wallet_moments_cache m WHERE m.wallet_address = s.wallet
                          AND m.collection_id = s.collection_id AND m.moment_id = s.nft_id) THEN 'not_held'
        WHEN s.deposited_at IS NULL THEN 'no_date'
        WHEN a.n > 1 OR (a.n = 1 AND NOT a.fillable) THEN 'already_known'
        WHEN EXISTS (SELECT 1 FROM public.sales x WHERE s.collection_id <> c_pin AND x.nft_id = s.nft_id
                      AND x.collection_id = s.collection_id AND x.sold_at > s.deposited_at + interval '2 minutes')
          OR EXISTS (SELECT 1 FROM public.pinnacle_sales x WHERE s.collection_id = c_pin AND x.nft_id = s.nft_id
                      AND x.sold_at > s.deposited_at + interval '2 minutes') THEN 'sold_since'
        WHEN s.product = 'nba' AND s.prior_owner = ANY (c_dapper) AND s.acquisition_type <> 'ACQUISITION_TYPE_PURCHASE'
          THEN CASE WHEN s.deposited_at < c_store_opened THEN 'pull' ELSE 'left_to_store_lane' END
        WHEN a.n = 1 THEN 'already_dated'
        ELSE 'date'
      END AS act
    FROM s
    LEFT JOIN LATERAL (
      SELECT count(*) AS n, min(x.id::text)::uuid AS id, min(to_jsonb(x)::text)::jsonb AS prior,
             bool_and(x.acquisition_method = 'unknown' AND x.buy_price IS NULL) AS fillable
      FROM public.moment_acquisitions x
      WHERE x.nft_id = s.nft_id AND x.wallet = s.wallet AND x.collection_id = s.collection_id
    ) a ON true
  ), ins AS (
    INSERT INTO public.moment_acquisitions (nft_id, wallet, buy_price, acquired_date, acquired_type, seller_address,
      source_address, transaction_hash, source, collection_id, acquisition_method, acquisition_confidence)
    SELECT d.nft_id, d.wallet, CASE WHEN d.act = 'pull' THEN 0 END, d.deposited_at, 1, d.prior_owner,
           CASE WHEN d.act = 'pull' THEN d.prior_owner END,
           'atlas_own:' || d.nft_id || ':' || extract(epoch FROM d.deposited_at)::bigint,
           CASE WHEN d.act = 'pull' THEN 'atlas_ownership_pull' ELSE 'atlas_ownership_arrival' END,
           d.collection_id, CASE WHEN d.act = 'pull' THEN 'pack_pull' ELSE 'unknown' END, 'verified'
    FROM d WHERE d.act IN ('pull', 'date') AND d.n = 0
    ON CONFLICT (nft_id, wallet, transaction_hash) DO NOTHING
    RETURNING id, nft_id, wallet, collection_id, acquisition_method, buy_price
  ), upd AS (
    UPDATE public.moment_acquisitions x
    SET acquisition_method = 'pack_pull', buy_price = 0, acquired_date = d.deposited_at, seller_address = d.prior_owner,
        source_address = d.prior_owner, source = 'atlas_ownership_pull', acquisition_confidence = 'verified'
    FROM d WHERE d.act = 'pull' AND d.n = 1 AND x.id = d.acq_id
    RETURNING x.id, x.nft_id, x.wallet, x.collection_id
  ), rec AS (
    INSERT INTO flowty_archive.acq_own_history_backfill_20261114 (acq_id, wallet, collection_id, nft_id, arm, price, prior)
    SELECT i.id, i.wallet, i.collection_id, i.nft_id,
           CASE WHEN i.acquisition_method = 'pack_pull' THEN 'F_atlas_pull' ELSE 'G_atlas_date' END, i.buy_price, NULL::jsonb
    FROM ins i
    UNION ALL
    SELECT u.id, u.wallet, u.collection_id, u.nft_id, 'H_atlas_pull_known', 0, d.prior
    FROM upd u JOIN d ON d.acq_id = u.id
    RETURNING arm
  ), mark AS (
    UPDATE public.atlas_ownership_stage t SET applied_at = clock_timestamp(), applied_result = d.act
    FROM d WHERE t.collection_id = d.collection_id AND t.nft_id = d.nft_id AND t.wallet = d.wallet
    RETURNING 1
  )
  SELECT jsonb_build_object(
      'read', (SELECT count(*) FROM mark),
      'pulls', (SELECT count(*) FROM rec WHERE arm IN ('F_atlas_pull', 'H_atlas_pull_known')),
      'dates', (SELECT count(*) FROM rec WHERE arm = 'G_atlas_date'))
    INTO v_out;
  RETURN v_out;
END $f$;

CREATE OR REPLACE FUNCTION public.run_atlas_wallet_purchase_lane(p_batch integer DEFAULT 3)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'net', 'pg_temp' AS $f$
DECLARE
  v_started timestamptz := clock_timestamp();
  r record; j jsonb; v_res jsonb; v_own jsonb := '{}'::jsonb; v_stage jsonb := '{}'::jsonb;
  v_rows int; v_wrong int; v_max timestamptz; v_more boolean; v_ins int; v_req bigint; v_coll uuid;
  v_seeded int := 0; v_pages int := 0; v_found int := 0; v_retry int := 0; v_failed int := 0; v_done int := 0;
  v_bought int := 0; v_priced int := 0; v_sent int := 0; v_queued int := 0; v_inflight int;
  v_err text; v_work boolean;
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtext('run_atlas_wallet_purchase_lane')) THEN
    RETURN jsonb_build_object('skipped', 'concurrent');
  END IF;

  v_seeded := public.seed_atlas_wallet_purchase_walks(4);

  -- (1) Collect.
  FOR r IN
    SELECT w.*, h.status_code, h.content, h.timed_out
    FROM public.atlas_wallet_purchase_walks w JOIN net._http_response h ON h.id = w.request_id
    WHERE w.status = 'in_flight'
  LOOP
    j := NULL;
    IF r.status_code = 200 AND NOT coalesce(r.timed_out, false) AND pg_input_is_valid(r.content, 'jsonb') THEN
      j := r.content::jsonb;
    END IF;
    IF j IS NULL OR jsonb_typeof(j->'transactions') IS DISTINCT FROM 'array' THEN
      -- A challenge page, a 5xx, a timeout: ask again, up to 8 times in a row.
      v_err := 'HTTP ' || coalesce(r.status_code::text, 'none') || ': ' || left(regexp_replace(coalesce(r.content, ''), '\s+', ' ', 'g'), 80);
      UPDATE public.atlas_wallet_purchase_walks
         SET status = CASE WHEN r.attempts >= 8 THEN 'failed' ELSE 'pending' END, request_id = NULL, last_error = v_err,
             finished_at = CASE WHEN r.attempts >= 8 THEN clock_timestamp() END
       WHERE product = r.product AND wallet = r.wallet;
      IF r.attempts >= 8 THEN v_failed := v_failed + 1; ELSE v_retry := v_retry + 1; END IF;
      CONTINUE;
    END IF;

    SELECT count(*), count(*) FILTER (WHERE lower(x->>'buyerAddress') IS DISTINCT FROM substr(r.wallet, 3)
                                         OR x->>'purchased' IS DISTINCT FROM 'true'),
           max((x->>'completedAt')::timestamptz)
      INTO v_rows, v_wrong, v_max FROM jsonb_array_elements(j->'transactions') x;
    -- Atlas ignores a field it does not know and answers with the whole market: write nothing from such a page.
    IF v_wrong > 0 THEN
      v_err := 'filter not applied: ' || v_wrong || ' of ' || v_rows || ' rows are not this buyer''s purchases';
      UPDATE public.atlas_wallet_purchase_walks SET status = 'failed', request_id = NULL, last_error = v_err, finished_at = clock_timestamp()
       WHERE product = r.product AND wallet = r.wallet;
      v_failed := v_failed + 1;
      CONTINUE;
    END IF;

    INSERT INTO public.atlas_wallet_purchases (product, purchase_id, wallet, nft_id, price_usd, seller, is_offer, completed_at)
    SELECT r.product, x->>'uuid', r.wallet, x->>'nftId', round((x->>'priceCents')::numeric / 100, 2),
           '0x' || lower(nullif(x->>'sellerAddress', '')), coalesce(nullif(x->>'offerType', ''), 'none') <> 'none',
           (x->>'completedAt')::timestamptz
    FROM jsonb_array_elements(j->'transactions') x
    WHERE x->>'uuid' IS NOT NULL AND x->>'nftId' ~ '^[0-9]{1,20}$' AND x->>'priceCents' ~ '^[0-9]+$'
      AND x->>'completedAt' IS NOT NULL AND coalesce(x->>'nftType', '') NOT LIKE '%PackNFT%'
    ON CONFLICT (product, purchase_id) DO NOTHING;
    GET DIAGNOSTICS v_ins = ROW_COUNT;
    v_pages := v_pages + 1; v_found := v_found + v_ins;
    v_more := coalesce((j->'pagination'->>'hasMore')::boolean, false) AND v_rows > 0;

    UPDATE public.atlas_wallet_purchase_walks w
       SET status = CASE WHEN v_more THEN 'pending' ELSE 'done' END, request_id = NULL, attempts = 0, last_error = NULL,
           pages = w.pages + 1, purchases = w.purchases + v_ins,
           next_offset = CASE WHEN v_max > coalesce(w.next_min, '-infinity') THEN 0 ELSE w.next_offset + v_rows END,
           next_min = greatest(w.next_min, v_max),
           finished_at = CASE WHEN v_more THEN NULL ELSE clock_timestamp() END
     WHERE w.product = r.product AND w.wallet = r.wallet;

    IF NOT v_more THEN
      v_done := v_done + 1;
      v_res := public.apply_atlas_wallet_purchases(r.wallet, r.product);
      v_bought := v_bought + (v_res->>'bought')::int; v_priced := v_priced + (v_res->>'price_added')::int;
      SELECT c.id INTO v_coll FROM public.collections c
       WHERE c.slug = CASE r.product WHEN 'nba' THEN 'nba_top_shot' WHEN 'nfl' THEN 'nfl_all_day'
                                     WHEN 'laliga' THEN 'laliga_golazos' ELSE 'disney_pinnacle' END;
      INSERT INTO public.atlas_ownership_stage (collection_id, nft_id, wallet, product)
      SELECT v_coll, m.moment_id, r.wallet, r.product
      FROM public.wallet_moments_cache m
      WHERE m.wallet_address = r.wallet AND m.collection_id = v_coll AND m.moment_id ~ '^[0-9]{1,20}$'
        AND NOT EXISTS (SELECT 1 FROM public.moment_acquisitions a
                         WHERE a.nft_id = m.moment_id AND a.wallet = r.wallet AND a.collection_id = v_coll)
      ON CONFLICT (collection_id, nft_id, wallet) DO NOTHING;
      GET DIAGNOSTICS v_ins = ROW_COUNT;
      v_queued := v_queued + v_ins;
      UPDATE public.atlas_wallet_purchase_walks SET last_result = v_res || jsonb_build_object('queued_for_ownership', v_ins)
       WHERE product = r.product AND wallet = r.wallet;
    END IF;
  END LOOP;

  -- (2) No answer in 10 minutes: ask again.
  UPDATE public.atlas_wallet_purchase_walks w
     SET status = CASE WHEN w.attempts >= 8 THEN 'failed' ELSE 'pending' END, request_id = NULL, last_error = 'no response in 10 min',
         finished_at = CASE WHEN w.attempts >= 8 THEN clock_timestamp() END
   WHERE w.status = 'in_flight' AND w.dispatched_at < now() - interval '10 minutes'
     AND NOT EXISTS (SELECT 1 FROM net._http_response h WHERE h.id = w.request_id);

  -- (3) Dispatch: at most p_batch requests open at once.
  SELECT count(*) INTO v_inflight FROM public.atlas_wallet_purchase_walks WHERE status = 'in_flight';
  FOR r IN
    SELECT * FROM public.atlas_wallet_purchase_walks WHERE status = 'pending'
     ORDER BY attempts, saved_at DESC NULLS LAST, wallet, product
     LIMIT greatest(least(coalesce(p_batch, 3), 6) - v_inflight, 0)
     FOR UPDATE SKIP LOCKED
  LOOP
    v_req := net.http_post(
      url := public.atlas_public_base(r.product, 'run_atlas_wallet_purchase_lane') || 'MarketplaceService/SearchMarketplaceTransactions',
      body := jsonb_strip_nulls(jsonb_build_object('product', r.product, 'buyerAddress', substr(r.wallet, 3),
        'completed', true, 'purchased', true, 'limit', 200, 'offset', nullif(r.next_offset, 0),
        'minCompletedAt', to_char(r.next_min AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
        'sortByOption', 'COMPLETED_AT', 'sortByDirection', 'ASC')),
      headers := public.atlas_market_headers(r.product),
      timeout_milliseconds := 30000);
    INSERT INTO public.atlas_ondemand_requests (request_id, fn) VALUES (v_req, 'wallet_purchases:' || r.product)
    ON CONFLICT (request_id) DO NOTHING;
    UPDATE public.atlas_wallet_purchase_walks
       SET status = 'in_flight', request_id = v_req, dispatched_at = now(), attempts = attempts + 1
     WHERE product = r.product AND wallet = r.wallet;
    v_sent := v_sent + 1;
  END LOOP;

  -- (4) The per-item history lane, only while it has something to do, and what it has answered.
  IF EXISTS (SELECT 1 FROM public.atlas_ownership_stage WHERE status IN ('pending', 'in_flight')) THEN
    v_stage := public.run_atlas_ownership_stage_lane(15);
  END IF;
  v_own := public.apply_atlas_ownership_stage(1500);

  v_work := v_seeded + v_pages + v_retry + v_failed + v_sent + coalesce((v_own->>'read')::int, 0) > 0;
  -- An idle minute writes no run row; an idle hour writes one, so a stopped job is still seen.
  IF v_work OR extract(minute FROM v_started)::int = 0 THEN
    PERFORM public.log_pipeline_run('atlas-wallet-purchases', v_started, v_found,
      v_bought + v_priced + coalesce((v_own->>'pulls')::int, 0) + coalesce((v_own->>'dates')::int, 0), v_retry + v_failed,
      v_failed = 0, v_err, NULL, NULL, NULL,
      jsonb_build_object('idle', NOT v_work, 'seeded', v_seeded, 'pages', v_pages, 'purchases_found', v_found, 'walks_done', v_done,
        'bought', v_bought, 'price_added', v_priced, 'queued_for_ownership', v_queued, 'dispatched', v_sent,
        'retry', v_retry, 'failed', v_failed, 'ownership', v_own, 'ownership_lane', v_stage));
  END IF;
  RETURN jsonb_build_object('seeded', v_seeded, 'pages', v_pages, 'found', v_found, 'done', v_done, 'bought', v_bought,
    'price_added', v_priced, 'queued', v_queued, 'dispatched', v_sent, 'retry', v_retry, 'failed', v_failed, 'ownership', v_own);
END $f$;

-- Fixtures: one saved wallet; ids 1-9 held, 10 not held.
INSERT INTO public.saved_wallets VALUES ('0x10c3e0e964452821', now()), ('0x00000000000000aa', now() - interval '9 days');
INSERT INTO public.wallet_moments_cache SELECT '0x10c3e0e964452821', '95f28a17-224a-4025-96ad-adf8a4c63bfd', g::text FROM generate_series(1, 9) g;
INSERT INTO public.wallet_moments_cache VALUES ('0x10c3e0e964452821', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '11');
INSERT INTO public.moment_acquisitions (nft_id, wallet, collection_id, buy_price, acquisition_method, transaction_hash, source, acquired_date) VALUES
  ('3', '0x10c3e0e964452821', '95f28a17-224a-4025-96ad-adf8a4c63bfd', NULL, 'unknown', 't3', 'cache_refresh', '2026-01-05'),
  ('4', '0x10c3e0e964452821', '95f28a17-224a-4025-96ad-adf8a4c63bfd', 7.00, 'marketplace', 't4', 'arrival_fill', '2024-01-01'),
  ('11', '0x10c3e0e964452821', '95f28a17-224a-4025-96ad-adf8a4c63bfd', 3.00, 'unknown', 't11', 'cache_refresh', '2026-01-05'),
  ('7', '0x10c3e0e964452821', '95f28a17-224a-4025-96ad-adf8a4c63bfd', NULL, 'unknown', 't7', 'chain_arrival_transfer', '2025-06-01');
INSERT INTO public.sales VALUES ('5', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '2025-03-01');   -- 5 changed hands after the purchase below

-- Tick 1 seeds the wallet (Top Shot only: it holds nothing else) and asks for the first page.
SELECT public.run_atlas_wallet_purchase_lane(3);
SELECT _assert_eq((SELECT count(*)::text FROM public.atlas_wallet_purchase_walks), '1', 'one walk: only a product the wallet holds is seeded');
SELECT _assert_eq((SELECT body->>'buyerAddress' FROM net.sent), '10c3e0e964452821', 'asks by buyer, without the 0x');
SELECT _assert_eq((SELECT coalesce(body->>'minCompletedAt', 'none') FROM net.sent), 'none', 'the first page starts at the beginning');

-- A challenge page is asked again.
INSERT INTO net._http_response SELECT request_id, 403, '<!DOCTYPE html>Just a moment...', false FROM public.atlas_wallet_purchase_walks;
SELECT public.run_atlas_wallet_purchase_lane(3);
SELECT _assert_eq((SELECT status || attempts FROM public.atlas_wallet_purchase_walks), 'in_flight2', 'an unreadable answer is asked again, not the end');
SELECT _assert_eq((SELECT count(*)::text FROM public.atlas_wallet_purchases), '0', 'and writes nothing');

CREATE FUNCTION pg_temp.tx(id text, nft text, cents text, seller text, at text, buyer text DEFAULT '10c3e0e964452821') RETURNS jsonb LANGUAGE sql AS
$$ SELECT jsonb_build_object('uuid', id, 'nftId', nft, 'priceCents', cents, 'sellerAddress', seller, 'buyerAddress', buyer, 'purchased', true, 'completedAt', at, 'nftType', 'TopShot.NFT') $$;
CREATE FUNCTION pg_temp.answer(tx jsonb, more boolean) RETURNS void LANGUAGE sql AS
$$ INSERT INTO net._http_response SELECT request_id, 200, jsonb_build_object('transactions', tx, 'pagination', jsonb_build_object('hasMore', more))::text, false
   FROM public.atlas_wallet_purchase_walks WHERE status = 'in_flight' $$;

-- Page 1: every row at one instant, and there is more.
SELECT pg_temp.answer(jsonb_build_array(pg_temp.tx('u1', '1', '500', 'aaaaaaaaaaaaaaaa', '2021-02-01T00:00:00.123456Z'), pg_temp.tx('u2', '10', '900', 'aaaaaaaaaaaaaaaa', '2021-02-01T00:00:00.123456Z')), true);
SELECT public.run_atlas_wallet_purchase_lane(3);
SELECT _assert_eq((SELECT body->>'minCompletedAt' FROM net.sent ORDER BY id DESC LIMIT 1), '2021-02-01T00:00:00.123456Z', 'the next page starts at the last sale time, to the microsecond');
SELECT _assert_eq((SELECT coalesce(body->>'offset', 'none') FROM net.sent ORDER BY id DESC LIMIT 1), 'none', 'with no offset');
-- Page 2 repeats that instant only: the offset has to move or the walk never ends.
SELECT pg_temp.answer(jsonb_build_array(pg_temp.tx('u1', '1', '500', 'aaaaaaaaaaaaaaaa', '2021-02-01T00:00:00.123456Z'), pg_temp.tx('u2', '10', '900', 'aaaaaaaaaaaaaaaa', '2021-02-01T00:00:00.123456Z')), true);
SELECT public.run_atlas_wallet_purchase_lane(3);
SELECT _assert_eq((SELECT body->>'offset' FROM net.sent ORDER BY id DESC LIMIT 1), '2', 'an instant that fills a page is paged by offset');
SELECT _assert_eq((SELECT count(*)::text FROM public.moment_acquisitions), '4', 'nothing is priced before the walk is finished');
-- Last page.
SELECT pg_temp.answer(jsonb_build_array(
  pg_temp.tx('u3', '1', '30', 'bbbbbbbbbbbbbbbb', '2026-06-19T22:06:44.67Z'),   -- a later purchase of the same item
  pg_temp.tx('u4', '2', '1234', 'bbbbbbbbbbbbbbbb', '2022-01-01T00:00:00Z'),
  pg_temp.tx('u5', '3', '88', 'bbbbbbbbbbbbbbbb', '2026-01-01T00:00:00Z'),
  pg_temp.tx('u6', '4', '1', 'bbbbbbbbbbbbbbbb', '2026-02-01T00:00:00Z'),
  pg_temp.tx('u7', '5', '600', 'bbbbbbbbbbbbbbbb', '2024-01-01T00:00:00Z'),
  pg_temp.tx('u8', '6', '700', '10c3e0e964452821', '2024-01-01T00:00:00Z'),
  pg_temp.tx('u11', '11', '88', 'bbbbbbbbbbbbbbbb', '2026-01-01T00:00:00Z'),
  pg_temp.tx('u9', '7', '700', 'bbbbbbbbbbbbbbbb', '2024-01-01T00:00:00Z')), false);
SELECT public.run_atlas_wallet_purchase_lane(3);
CREATE FUNCTION pg_temp.row_of(n text) RETURNS text LANGUAGE sql AS
$$ SELECT coalesce((SELECT string_agg(acquisition_method || '|' || coalesce(buy_price::text, '-') || '|' || (acquired_date AT TIME ZONE 'UTC')::date, ';') FROM public.moment_acquisitions WHERE nft_id = n), 'none') $$;
SELECT _assert_eq((SELECT status FROM public.atlas_wallet_purchase_walks), 'done', 'the walk ends on the last page');
SELECT _assert_eq(pg_temp.row_of('1'), 'marketplace|0.30|2026-06-19', 'the newest purchase is the price paid');
SELECT _assert_eq((SELECT seller_address FROM public.moment_acquisitions WHERE nft_id = '1'), '0xbbbbbbbbbbbbbbbb', 'with its seller');
SELECT _assert_eq(pg_temp.row_of('2'), 'marketplace|12.34|2022-01-01', 'a pre-2023 purchase is priced');
SELECT _assert_eq(pg_temp.row_of('3'), 'marketplace|0.88|2026-01-01', 'a lone unpriced unknown row gains the price');
SELECT _assert_eq(pg_temp.row_of('4'), 'marketplace|7.00|2024-01-01', 'a priced row is never touched');
SELECT _assert_eq(pg_temp.row_of('11'), 'unknown|3.00|2026-01-05', 'whatever its method says');
SELECT _assert_eq(pg_temp.row_of('5'), 'none', 'sold again since: that purchase is not how it was last acquired');
SELECT _assert_eq(pg_temp.row_of('6'), 'none', 'a purchase from itself is not a cost');
SELECT _assert_eq(pg_temp.row_of('7'), 'unknown|-|2025-06-01', 'a dated chain arrival on another day keeps its own date and gets no price');
SELECT _assert_eq(pg_temp.row_of('10'), 'none', 'an item no longer held is not written');
SELECT _assert_eq((SELECT string_agg(nft_id, ',' ORDER BY nft_id) FROM public.atlas_ownership_stage), '5,6,8,9', 'what is left is queued for its own history');
SELECT _assert_eq((SELECT string_agg(arm || nft_id, ',' ORDER BY nft_id) FROM flowty_archive.acq_own_history_backfill_20261114), 'D_atlas_buy1,D_atlas_buy2,E_atlas_buy_known3', 'every write is archived');
SELECT _assert_eq((SELECT prior->>'source' FROM flowty_archive.acq_own_history_backfill_20261114 WHERE nft_id = '3'), 'cache_refresh', 'with what it replaced');

-- Ownership answers.
UPDATE public.atlas_ownership_stage SET status = 'ok', fetched_at = now(), acquisition_type = 'ACQUISITION_TYPE_UNSPECIFIED',
  prior_owner = CASE nft_id WHEN '5' THEN '0xcccccccccccccccc' WHEN '6' THEN '0xe1f2a091f7bb5245' WHEN '8' THEN '0xe1f2a091f7bb5245' ELSE '0xdddddddddddddddd' END,
  deposited_at = CASE nft_id WHEN '5' THEN '2025-04-01'::timestamptz WHEN '6' THEN '2022-05-05' WHEN '8' THEN '2026-12-20' ELSE '2023-07-07' END;
UPDATE public.atlas_ownership_stage SET acquisition_type = 'ACQUISITION_TYPE_PURCHASE', seeded_at = now() + interval '1 day' WHERE nft_id = '9';
SELECT public.run_atlas_wallet_purchase_lane(3);
SELECT _assert_eq(pg_temp.row_of('6'), 'pack_pull|0|2022-05-05', 'a Dapper delivery is a $0 pull with its date');
SELECT _assert_eq(pg_temp.row_of('8'), 'none', 'a delivery after the rewards store opened is left to the store lane');
SELECT _assert_eq(pg_temp.row_of('5'), 'unknown|-|2025-04-01', 'a gift gets its date and no price');
SELECT _assert_eq(pg_temp.row_of('9'), 'none', 'a purchase waits for a purchase history read after it');
UPDATE public.atlas_ownership_stage SET seeded_at = now() - interval '1 day' WHERE nft_id = '9';
SELECT public.run_atlas_wallet_purchase_lane(3);
SELECT _assert_eq(pg_temp.row_of('9'), 'unknown|-|2023-07-07', 'and is dated without a price when that history does not carry it');
SELECT _assert_eq((SELECT count(*)::text FROM public.atlas_ownership_stage WHERE applied_at IS NULL), '0', 'every answer is settled once');

-- Someone else's row on the page: nothing is written and the run is not ok.
UPDATE public.atlas_wallet_purchase_walks SET status = 'pending';
SELECT public.run_atlas_wallet_purchase_lane(3);
SELECT pg_temp.answer(jsonb_build_array(pg_temp.tx('z1', '8', '99999', 'bbbbbbbbbbbbbbbb', '2026-12-28T00:00:00Z', 'eeeeeeeeeeeeeeee')), false);
TRUNCATE public.runs;
SELECT public.run_atlas_wallet_purchase_lane(3);
SELECT _assert_eq((SELECT count(*)::text FROM public.atlas_wallet_purchases WHERE purchase_id = 'z1'), '0', 'a page that is not this buyer''s writes nothing');
SELECT _assert_eq((SELECT ok::text FROM public.runs), 'false', 'and the run is not ok');
SELECT _assert_eq((SELECT status FROM public.atlas_wallet_purchase_walks), 'failed', 'and the walk stops');

-- A weekly re-open continues from the cursor; a wallet with nothing missing is not walked.
UPDATE public.atlas_wallet_purchase_walks SET finished_at = now() - interval '8 days';
DELETE FROM public.wallet_moments_cache WHERE moment_id IN ('5', '7', '8', '9');
SELECT public.seed_atlas_wallet_purchase_walks(6);
SELECT _assert_eq((SELECT status FROM public.atlas_wallet_purchase_walks), 'not_needed', 'everything held has a cost: no walk');
INSERT INTO public.wallet_moments_cache VALUES ('0x10c3e0e964452821', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '9');
UPDATE public.atlas_wallet_purchase_walks SET finished_at = now() - interval '8 days';
SELECT public.seed_atlas_wallet_purchase_walks(6);
SELECT _assert_eq((SELECT status || coalesce(next_min::date::text, '-') FROM public.atlas_wallet_purchase_walks), 'pending2026-06-19', 're-opened from its cursor');
ROLLBACK;
