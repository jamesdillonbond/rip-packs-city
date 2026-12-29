-- audit_20261228_wallet_purchase_history_from_atlas
--
-- 2026-12-28 (PT; Cowork cloud; Trevor 6:17 PM: "make sure we have the price paid and date acquired on this moment,
-- along with all others"). A collector who saved a wallet at 6:01 PM PT saw no paid price and no acquired date.
--
-- WHY THE GAP EXISTED. Prices for purchases made before our own sales ledger names buyers (2020-2023) came from Dune,
-- which is out of credits until Jan 13 and was only ever run for the wallets saved at the time. Items that were not
-- bought (packs, gifts) got a date from Dune or from atlas_ownership_stage, whose 41,740 answers (Nov 18-20) were
-- staged for review and never imported: 10,501 held Top Shot Moments had an answer waiting and no row.
--
-- THE FREE SOURCE. Atlas MarketplaceService/SearchMarketplaceTransactions takes `buyerAddress`: with completed + purchased,
-- oldest first, it returns a wallet's whole purchase history 200 at a time, with price, seller and time, back to
-- 2020-12. Measured 12-28 on one wallet: its newest 200 purchases against public.sales = 200 of 200 matched on price
-- AND seller, at most 10.3 s apart. `minCompletedAt` is the page cursor (an offset is used only inside one instant).
--
-- WHAT RUNS (one pg_cron job, every minute, rpc-atlas-wallet-purchases):
--   1. seed: a walk per saved wallet and product that holds something with no cost on record; re-opened weekly while
--      that is still true (it continues from its cursor);
--   2. collect and dispatch purchase pages, newest saved wallet first, 3 requests a minute at most;
--   3. a finished walk prices what the wallet still holds (apply_atlas_wallet_purchases), then queues what is left in
--      atlas_ownership_stage, the existing per-item history lane, which this job drives (job 894 stays off);
--   4. answered ownership rows become rows (apply_atlas_ownership_stage).
--
-- WHAT IS WRITTEN, and only for an item still held that has NO row, or one lone unpriced 'unknown' row:
--   * a purchase: price, date, seller ('marketplace', source atlas_purchase_history);
--   * a Top Shot delivery from one of Dapper's three delivery accounts: a pack pull at $0 with its date (the rule
--     apply_chain_arrival_pack_pulls has used since 2026-09-29). From 2026-12-11 1 PM PT those accounts also hand over
--     rewards-store purchases, so a later one is left to that lane;
--   * anything else: the date only ('unknown', no price). A gift has no price, and none is invented.
-- A priced row is never touched. Every row written is archived in flowty_archive.acq_own_history_backfill_20261114.
--
-- REVERT:
--   SELECT cron.unschedule('rpc-atlas-wallet-purchases');
--   DELETE FROM moment_acquisitions m USING flowty_archive.acq_own_history_backfill_20261114 a
--     WHERE a.acq_id = m.id AND a.arm IN ('D_atlas_buy','F_atlas_pull','G_atlas_date');
--   UPDATE moment_acquisitions m SET buy_price = NULL, acquisition_method = a.prior->>'acquisition_method',
--     source = a.prior->>'source', acquired_date = (a.prior->>'acquired_date')::timestamptz,
--     seller_address = a.prior->>'seller_address', acquisition_confidence = a.prior->>'acquisition_confidence'
--     FROM flowty_archive.acq_own_history_backfill_20261114 a WHERE a.acq_id = m.id AND a.arm IN ('E_atlas_buy_known','H_atlas_pull_known');
--   DROP FUNCTION run_atlas_wallet_purchase_lane(integer), apply_atlas_ownership_stage(integer),
--     apply_atlas_wallet_purchases(text, text), seed_atlas_wallet_purchase_walks(integer);
--   DROP TABLE atlas_wallet_purchases, atlas_wallet_purchase_walks;
--   DELETE FROM pipeline_cadence_watchlist WHERE pipeline = 'atlas-wallet-purchases';
--   DELETE FROM pipeline_zero_yield_suppressions WHERE pipeline = 'atlas-wallet-purchases';
--   DELETE FROM atlas_host_routing WHERE lane = 'run_atlas_wallet_purchase_lane';

SET LOCAL lock_timeout = '3s';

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
COMMENT ON TABLE public.atlas_wallet_purchase_walks IS
  'One purchase-history walk per saved wallet and product (Atlas SearchMarketplaceTransactions by buyerAddress). Driven by run_atlas_wallet_purchase_lane.';
ALTER TABLE public.atlas_wallet_purchase_walks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.atlas_wallet_purchase_walks FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.atlas_wallet_purchase_walks TO service_role;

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
CREATE INDEX IF NOT EXISTS atlas_wallet_purchases_wallet_idx
  ON public.atlas_wallet_purchases (wallet, product, nft_id, completed_at DESC);
COMMENT ON TABLE public.atlas_wallet_purchases IS
  'Every marketplace purchase of a saved wallet as Atlas reports it, back to 2020-12. Service role only: it is a collector''s trading history.';
ALTER TABLE public.atlas_wallet_purchases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.atlas_wallet_purchases FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.atlas_wallet_purchases TO service_role;

ALTER TABLE public.atlas_ownership_stage ADD COLUMN IF NOT EXISTS applied_at timestamptz;
ALTER TABLE public.atlas_ownership_stage ADD COLUMN IF NOT EXISTS applied_result text;
CREATE INDEX IF NOT EXISTS atlas_ownership_stage_unapplied_idx
  ON public.atlas_ownership_stage (fetched_at) WHERE status = 'ok' AND applied_at IS NULL;

INSERT INTO public.atlas_host_routing (lane, product, base_url, named_ua, note)
VALUES ('run_atlas_wallet_purchase_lane', 'nba', 'https://nbatopshot.com/api/atlas/public/atlas.v1.', false,
        '2026-12-28: born on the documented mount')
ON CONFLICT DO NOTHING;

-- 1. Seed ---------------------------------------------------------------------------------------------------------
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
REVOKE EXECUTE ON FUNCTION public.seed_atlas_wallet_purchase_walks(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.seed_atlas_wallet_purchase_walks(integer) TO service_role;

-- 2. Price what a wallet still holds from its own purchases --------------------------------------------------------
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
REVOKE EXECUTE ON FUNCTION public.apply_atlas_wallet_purchases(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_atlas_wallet_purchases(text, text) TO service_role;

-- 3. Answered ownership rows: pack pulls at $0, dates for the rest ---------------------------------------------------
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
REVOKE EXECUTE ON FUNCTION public.apply_atlas_ownership_stage(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_atlas_ownership_stage(integer) TO service_role;

-- 4. The lane ------------------------------------------------------------------------------------------------------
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
REVOKE EXECUTE ON FUNCTION public.run_atlas_wallet_purchase_lane(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.run_atlas_wallet_purchase_lane(integer) TO service_role;

INSERT INTO public.pipeline_cadence_watchlist (pipeline, max_silent_minutes, max_minutes_without_success, severity, is_active, notes)
VALUES ('atlas-wallet-purchases', 180, 360, 'info', true,
  '2026-12-28: every minute while a saved wallet has purchases to read or items to date; one idle row an hour otherwise (extra.idle).')
ON CONFLICT (pipeline) DO NOTHING;
INSERT INTO public.pipeline_zero_yield_suppressions (pipeline, reason, added_by)
VALUES ('atlas-wallet-purchases',
  '2026-12-28: finishes. Once every saved wallet is walked it writes one idle row an hour (extra.idle = true) and rows only when a wallet is saved or re-opened weekly. PREDICATE: no atlas_wallet_purchase_walks row in pending or in_flight for more than 2 hours. A walk stuck there longer IS a finding.',
  'cowork-cloud 2026-12-28')
ON CONFLICT (pipeline) DO NOTHING;
UPDATE public.pipeline_zero_yield_suppressions
   SET reason = '2026-12-28: job 894 stays off; run_atlas_wallet_purchase_lane now drives run_atlas_ownership_stage_lane, and only while atlas_ownership_stage has pending or in_flight rows. A run that reads nothing is normal. PREDICATE: no row pending for more than a day.'
 WHERE pipeline = 'atlas-ownership-stage';

SELECT cron.schedule('rpc-atlas-wallet-purchases', '* * * * *', 'SELECT public.run_atlas_wallet_purchase_lane(3)');
