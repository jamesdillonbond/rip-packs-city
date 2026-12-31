-- audit_20261231_topshot_store_points_purchases_and_quiet_editions
--
-- Claude Code cloud, 2026-12-31 (Trevor: "Proceed with all that makes sense", on the 12-31 rewards store read-back).
--
-- Applied 11:47 AM PT as in-place edits of the live bodies, md5 asserted before and after; this file is the two literal bodies,
-- md5 3dc92fe21c9e85b856e25cc918e2faac and 3c8172f4d3e25c2b76d536ba751ef45f.
--
-- WHAT WAS WRONG:
--   1. 318 Moments that 33 saved wallets bought with POINTS in Top Shot's older rewards store (4-18 to 8-20) are filed as $0 pack
--      pulls, and each shows as a one-Moment pack opening. 20261225052340 moved only what the ticket store sold (since 12-11).
--      Matched one by one: same Moment, same buyer, delivered within 30 seconds of Top Shot's own sale time.
--   2. 99 of those deliveries are also in wallet_chain_history as pulls (kind P), which rebuild_wallet_reconstructed_rips() reads
--      by itself, so moving the rows alone would leave those openings in place.
--   3. The store recorder asks an edition with no sale in 7 days again only after 10 days, so the board's week is short: 15 of 201
--      purchases by saved wallets 12-26 to 12-31 were in an edition not read since. 14 of the 15 editions had sold for tickets before.
-- CHANGE:
--   1. The 318 rows become store_purchase with no dollar cost (points have none) and no pack link: 32 carried one, a guess by
--      time from backfill_pack_pull_source_rip_id(), up to 27 minutes away. Their wallets are queued for a rebuild (hourly, :41).
--   2. The rebuild leaves out a ledger pull that Top Shot's store sold to that wallet within the hour.
--   3. An edition that ever sold for tickets is asked daily (about 3,000 more reads a day; 8 a minute allows 11,520), and a store
--      purchase seen through a Moment brings its edition forward. Never sold for tickets: 10 days, as before. Editions already
--      waiting are spread over the next 24 hours, not all at once.
-- anon-exec: unchanged (run_topshot_store_sales_lane) - CREATE OR REPLACE of an existing function; anon and authenticated EXECUTE read false 12-31.
-- anon-exec: unchanged (rebuild_wallet_reconstructed_rips) - CREATE OR REPLACE of an existing function; anon and authenticated EXECUTE read false 12-31.
-- REVERT: re-run run_topshot_store_sales_lane from 20261225075636_* and rebuild_wallet_reconstructed_rips from 20261215031708_*; then
--   UPDATE public.moment_acquisitions a SET acquisition_method = 'pack_pull', buy_price = 0 FROM public.topshot_store_sales s
--    WHERE s.currency = 'points' AND s.nft_id = a.nft_id AND s.buyer_address = a.wallet AND a.acquisition_method = 'store_purchase'
--      AND a.source = 'chain_history'; (also takes 4 points rows filed right before this) and queue those wallets again. The pack
--   links were wrong and are not restored.

SET LOCAL lock_timeout = '5s';

DO $assert$ BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.run_topshot_store_sales_lane(integer)'::regprocedure) <> '620562e2c9d29ccd54ae7f822fb7798d'
     OR (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.rebuild_wallet_reconstructed_rips(text)'::regprocedure) <> '51aafb057262310efc50bf47afa174f5' THEN
    RAISE EXCEPTION 'a function drifted: re-read the live body before replacing it';
  END IF;
END $assert$;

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

CREATE OR REPLACE FUNCTION public.rebuild_wallet_reconstructed_rips(p_wallet text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
SET statement_timeout TO '110s'
SET plan_cache_mode TO 'force_custom_plan'
AS $function$
DECLARE
  v_wallet text := lower(trim(coalesce(p_wallet, '')));
  v_started timestamptz := clock_timestamp();
  v_written int := 0;
  v_deleted int := 0;
  v_valued int := 0;
BEGIN
  IF v_wallet = '' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'wallet required');
  END IF;

  WITH pulls AS (
    -- one delivery per moment. 2026-12-14: the wallet's on-chain ledger (wallet_chain_history, kind P)
    -- comes first: exact block times, and it also holds pulls the wallet has since sold or moved, which
    -- moment_acquisitions (held moments only) never saw. Then the earliest pack-pull row for this wallet.
    SELECT DISTINCT ON (x.collection_id, x.nft_id) x.collection_id, x.nft_id, x.acquired_date
    FROM (
      SELECT ch.collection_id, ch.nft_id, ch.occurred_at AS acquired_date, 0 AS pri
      FROM public.wallet_chain_history ch
      WHERE ch.wallet = v_wallet
        AND ch.direction = 'in'
        AND ch.kind = 'P'
        -- 2026-12-31: Top Shot's rewards store delivers from the same account; a Moment sold there is not a pull
        AND NOT EXISTS (SELECT 1 FROM public.topshot_store_sales ss
                         WHERE ss.nft_id = ch.nft_id AND ss.buyer_address = v_wallet
                           AND ch.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
                           AND ch.occurred_at BETWEEN ss.sold_at - interval '1 hour' AND ss.sold_at + interval '1 hour')
      UNION ALL
      SELECT ma.collection_id, ma.nft_id, ma.acquired_date, 1 AS pri
      FROM public.moment_acquisitions ma
      WHERE ma.wallet = v_wallet
        AND ma.acquisition_method = 'pack_pull'
        AND ma.acquired_date IS NOT NULL
        AND ma.collection_id IS NOT NULL
    ) x
    ORDER BY x.collection_id, x.nft_id, x.pri, x.acquired_date
  ), gapped AS (
    SELECT p.*,
           p.acquired_date - lag(p.acquired_date) OVER (PARTITION BY p.collection_id ORDER BY p.acquired_date, p.nft_id) AS gap
    FROM pulls p
  ), numbered AS (
    SELECT g.*,
           sum(CASE WHEN g.gap IS NULL OR g.gap > interval '3 seconds' THEN 1 ELSE 0 END)
             OVER (PARTITION BY g.collection_id ORDER BY g.acquired_date, g.nft_id) AS burst
    FROM gapped g
  ), bursts AS (
    SELECT n.collection_id, n.burst,
           min(n.acquired_date) AS opened_at,
           array_agg(n.nft_id ORDER BY n.acquired_date, n.nft_id) AS nft_ids
    FROM numbered n
    GROUP BY n.collection_id, n.burst
  ), fresh AS (
    -- not already a row: no moment of the burst is in a known pack's pull list,
    -- and none arrived through the on-chain rip ingest
    SELECT b.*
    FROM bursts b
    WHERE NOT EXISTS (SELECT 1 FROM public.pack_open_pulls o
                       WHERE o.collection_id = b.collection_id AND o.nft_id = ANY (b.nft_ids))
      AND NOT EXISTS (SELECT 1 FROM public.moment_acquisitions m2
                       WHERE m2.wallet = v_wallet AND m2.collection_id = b.collection_id
                         AND m2.nft_id = ANY (b.nft_ids) AND m2.source = 'flowty_ingest')
  ), priced AS (
    SELECT f.collection_id, f.opened_at, f.nft_ids,
           f.nft_ids[1] AS first_nft,
           cardinality(f.nft_ids) AS n_pulls,
           count(ed.edition_id) AS n_resolved,
           count(fv.fmv_usd) AS n_priced,
           sum(fv.fmv_usd) AS total
    FROM fresh f
    CROSS JOIN LATERAL unnest(f.nft_ids) AS u(nft_id)
    LEFT JOIN LATERAL (
      SELECT coalesce(
        (SELECT mo.edition_id FROM public.moments mo
          WHERE mo.nft_id = u.nft_id AND mo.collection_id = f.collection_id AND mo.edition_id IS NOT NULL LIMIT 1),
        (SELECT e.id FROM public.wallet_moments_cache w
           JOIN public.editions e ON e.collection_id = w.collection_id AND e.external_id = w.edition_key
          WHERE w.moment_id = u.nft_id AND w.collection_id = f.collection_id AND w.edition_key IS NOT NULL LIMIT 1),
        -- 2026-12-14: a pull the wallet has since sold is named by its mint (wallet_chain_mints, Dune).
        (SELECT cm.edition_id FROM public.wallet_chain_mints cm
          WHERE cm.collection_id = f.collection_id AND cm.nft_id = u.nft_id AND cm.edition_id IS NOT NULL)
      ) AS edition_id
    ) ed ON true
    LEFT JOIN LATERAL (
      SELECT CASE WHEN s.fmv_usd > 0 THEN s.fmv_usd END AS fmv_usd
      FROM public.fmv_snapshots s
      WHERE ed.edition_id IS NOT NULL
        AND s.collection_id = f.collection_id AND s.edition_id = ed.edition_id
      ORDER BY s.computed_at DESC
      LIMIT 1
    ) fv ON true
    GROUP BY f.collection_id, f.opened_at, f.nft_ids
  ), ins AS (
    INSERT INTO public.wallet_reconstructed_rips
      (wallet, collection_id, burst_id, opened_at, moments_pulled, nft_ids, n_resolved, n_priced, pull_value_usd, computed_at)
    SELECT v_wallet, p.collection_id, 'burst:' || p.first_nft, p.opened_at, p.n_pulls, p.nft_ids,
           p.n_resolved, p.n_priced,
           CASE WHEN p.n_priced = p.n_pulls THEN round(p.total, 2) END,
           v_started
    FROM priced p
    ON CONFLICT (wallet, collection_id, burst_id) DO UPDATE
      SET opened_at = EXCLUDED.opened_at, moments_pulled = EXCLUDED.moments_pulled,
          nft_ids = EXCLUDED.nft_ids, n_resolved = EXCLUDED.n_resolved, n_priced = EXCLUDED.n_priced,
          pull_value_usd = EXCLUDED.pull_value_usd, computed_at = EXCLUDED.computed_at
    RETURNING pull_value_usd
  )
  SELECT count(*), count(pull_value_usd) INTO v_written, v_valued FROM ins;

  -- write first, then delete only this wallet's rows this run did not write
  DELETE FROM public.wallet_reconstructed_rips
   WHERE wallet = v_wallet AND computed_at < v_started;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;

  RETURN jsonb_build_object('ok', true, 'wallet', v_wallet, 'reconstructed', v_written,
                            'valued', v_valued, 'retired', v_deleted);
END;
$function$;

WITH moved AS (
  UPDATE public.moment_acquisitions a
     SET acquisition_method = 'store_purchase', buy_price = NULL, source_pack_rip_id = NULL
    FROM public.topshot_store_sales s
   WHERE s.currency = 'points' AND a.nft_id = s.nft_id AND a.wallet = s.buyer_address
     AND a.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
     AND a.acquisition_method = 'pack_pull' AND a.source = 'chain_history' AND a.source_address = '0xe1f2a091f7bb5245'
     AND a.acquired_date BETWEEN s.sold_at - interval '1 hour' AND s.sold_at + interval '1 hour'
  RETURNING a.wallet
)
INSERT INTO public.chain_arrival_rebuild_queue AS q (wallet)
SELECT DISTINCT wallet FROM moved
ON CONFLICT (wallet) DO UPDATE
  SET queued_at = CASE WHEN q.rebuilt_at IS NULL THEN q.queued_at ELSE clock_timestamp() END, rebuilt_at = NULL;

-- editions that sold for tickets and are waiting out the old 10 days: over the next 24 hours, in no particular order
UPDATE public.topshot_store_reads r
   SET due_at = now() + random() * interval '24 hours'
 WHERE r.kind = 'edition' AND r.request_id IS NULL AND r.due_at > now() + interval '24 hours'
   AND EXISTS (SELECT 1 FROM public.topshot_store_sales s WHERE s.atlas_edition_id = r.key AND s.currency = 'tickets');
