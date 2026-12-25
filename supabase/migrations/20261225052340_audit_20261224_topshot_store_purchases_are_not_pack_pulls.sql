-- audit_20261224_topshot_store_purchases_are_not_pack_pulls
--
-- claude.ai cloud chat, 2026-12-24. Needs audit_20261224_topshot_rewards_store_sales first.
--
-- Applied 9:24 PM PT (Trevor, 9:19 PM PT: "Yes do it all") as in-place edits of the live bodies, md5 asserted before and after; this file is
-- the two literal bodies, md5 35557bdc913ec7b6c72821c66602807f and 8918a4688377d9217288cc8edf0e4d40.
--
-- WHAT WAS WRONG: apply_chain_arrival_pack_pulls() files every Moment 0xe1f2a091f7bb5245 hands over as a $0 pack pull. Since
--   12-11 that account also hands over what the rewards store sells for Trade Tickets. Measured 12-24 against Top Shot's own
--   store sales: 686 of 716 such rows were ticket purchases (6,904 tickets, 32 wallets). Each also became a one-Moment "pack
--   opening" in wallet_reconstructed_rips (716 rows) on the pack history page.
-- CHANGE:
--   1. acquisition_method gains 'store_purchase'.
--   2. The lane waits until topshot_store_reads has an answer for a store arrival, then files a sale as store_purchase and
--      anything else as before. Rows already filed as pulls are moved the same way, and their wallets rebuilt.
--   3. Cost = tickets x the lowest price any Top Shot Moment is listed at when the row is written ($0.19 on 12-24): Trevor's
--      ticket value of 2026-11-14, the one pack history uses. A points purchase gets no dollar cost.
--   4. get_wallet_transaction_history() lists store purchases under Bought, with store_price / store_currency.
-- NOT CHANGED: the 30 arrivals with no store sale (Top Shot gives them no label) stay as they are.
-- anon-exec: unchanged (apply_chain_arrival_pack_pulls) - CREATE OR REPLACE of an existing function; ACL read back 12-24: postgres and service_role only.
-- anon-exec: unchanged (get_wallet_transaction_history) - CREATE OR REPLACE of an existing function; ACL read back 12-24: postgres and service_role only.
-- REVERT: re-run both functions from 20261009162222_* and 20261222052812_*; UPDATE public.moment_acquisitions SET
--   acquisition_method = 'pack_pull', buy_price = 0 WHERE acquisition_method = 'store_purchase' AND source = 'chain_history';
--   then queue those wallets: UPDATE public.chain_arrival_rebuild_queue SET rebuilt_at = NULL WHERE wallet IN (...).

SET LOCAL lock_timeout = '5s';

DO $assert$ BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.apply_chain_arrival_pack_pulls()'::regprocedure) <> 'ea128eac8a971e70ea5dc9a42c38571d'
     OR (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.get_wallet_transaction_history(text,integer,integer,text)'::regprocedure) <> 'a0b37325458f7d11d37e113d06adce9f' THEN
    RAISE EXCEPTION 'a function drifted: re-read the live body before replacing it';
  END IF;
END $assert$;

ALTER TABLE public.moment_acquisitions DROP CONSTRAINT IF EXISTS chk_acquisition_method;
ALTER TABLE public.moment_acquisitions ADD CONSTRAINT chk_acquisition_method CHECK (acquisition_method = ANY (ARRAY[
  'marketplace', 'pack_pull', 'loan_default', 'gift', 'challenge_reward', 'airdrop', 'unknown', 'flowty_purchase',
  'offer_accepted', 'mint', 'trade', 'store_purchase'])) NOT VALID;

CREATE OR REPLACE FUNCTION public.apply_chain_arrival_pack_pulls()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
SET statement_timeout TO '300s'
AS $function$
DECLARE
  v_started   timestamptz := clock_timestamp();
  v_ts        constant uuid := '95f28a17-224a-4025-96ad-adf8a4c63bfd';
  -- Dapper delivery accounts (evidence above); a collector wallet is never one
  -- 2026-09-30: + 0xfa57101aa0d55954, a Dapper-controlled source: its moments
  -- leave in txs signed ONLY by 0xe1f2... (Dapper's delivery script), 43 of
  -- its 60 beside 0xe1f2... moments in the same reveal
  v_dapper    constant text[] := ARRAY['0xe1f2a091f7bb5245', '0xb6f2481eba4df97b', '0xfa57101aa0d55954'];
  -- 2026-10-09: pg_cron runs this under the database's 120 s statement_timeout (the SET above is
  -- inert there). Check new probes for 45 s, rebuild queued wallets until 75 s, stop.
  CHECK_BUDGET   constant interval := '45 seconds';
  REBUILD_CUTOFF constant interval := '75 seconds';
  CHUNK          constant integer  := 2000;
  v_checked int := 0; v_inserted int := 0; v_wallets int := 0; v_rips int := 0;
  v_chunk int; v_n int; v_unchecked bigint; v_queued bigint;
  -- 2026-12-24: 0xe1f2... also hands over what its rewards store sells for Trade Tickets (opened 2026-12-11 1:24 PM PT).
  -- topshot_store_reads / topshot_store_sales (run_topshot_store_sales_lane) say which arrivals those were.
  c_store        constant text := '0xe1f2a091f7bb5245';
  c_store_opened constant timestamptz := '2026-12-11 21:00:00+00';
  v_ticket_usd numeric; v_store int := 0; v_moved int := 0; v_n2 int;
  w record; v_res jsonb;
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtext('apply_chain_arrival_pack_pulls')) THEN
    RETURN jsonb_build_object('ok', true, 'skipped', 'another run holds the lock');
  END IF;

  -- A ticket is worth the lowest price any Top Shot Moment is listed at (Trevor, 2026-11-14). No listing = no value.
  SELECT min(l.price_usd) INTO v_ticket_usd FROM public.ts_listings l WHERE l.price_usd > 0;

  -- 0. Pack pulls that were store purchases: same Moment, same buyer, within the hour. The wallet is rebuilt below, which
  --    retires the pack opening that was inferred from the row.
  WITH moved AS (
    UPDATE public.moment_acquisitions ma
       SET acquisition_method = 'store_purchase',
           buy_price = CASE WHEN s.currency = 'tickets' THEN round(s.price * v_ticket_usd, 2) END
      FROM public.topshot_store_reads q
      JOIN public.topshot_store_sales s ON s.nft_id = q.key
     WHERE q.kind = 'moment' AND q.read_at > now() - interval '7 days'
       AND ma.collection_id = v_ts AND ma.nft_id = s.nft_id AND ma.wallet = s.buyer_address
       AND ma.acquisition_method = 'pack_pull' AND ma.source = 'chain_history' AND ma.source_address = c_store
       AND ma.acquired_date BETWEEN s.sold_at - interval '1 hour' AND s.sold_at + interval '1 hour'
    RETURNING ma.wallet
  ), q AS (
    INSERT INTO public.chain_arrival_rebuild_queue AS q (wallet)
    SELECT DISTINCT wallet FROM moved
    ON CONFLICT (wallet) DO UPDATE
      SET queued_at = CASE WHEN q.rebuilt_at IS NULL THEN q.queued_at ELSE clock_timestamp() END,
          rebuilt_at = NULL
  )
  SELECT count(*) INTO v_moved FROM moved;

  -- 1. Probes that finished since this lane last checked them, a chunk at a time. One statement
  --    inserts the custodial pulls, queues their wallets and marks every probe it read.
  LOOP
    EXIT WHEN clock_timestamp() - v_started > CHECK_BUDGET;
    WITH c AS MATERIALIZED (
      SELECT p.wallet, p.nft_id, p.finished_at, p.arrived_at, p.tx_id, p.from_address
        FROM public.chain_arrival_probes p
       WHERE p.status = 'done'
         AND (NOT p.pack_pull_checked OR p.pack_pull_checked_finished_at IS DISTINCT FROM p.finished_at)
         -- a store arrival waits until Top Shot has said whether it was sold there
         AND NOT (p.from_address IS NOT DISTINCT FROM c_store AND p.arrived_at >= c_store_opened
                  AND NOT EXISTS (SELECT 1 FROM public.topshot_store_reads q
                                   WHERE q.kind = 'moment' AND q.key = p.nft_id::text AND q.read_at IS NOT NULL))
       ORDER BY p.wallet, p.nft_id
       LIMIT CHUNK
    ), sold AS MATERIALIZED (
      SELECT DISTINCT ON (c.wallet, c.nft_id) c.wallet, c.nft_id, c.arrived_at, c.tx_id, c.from_address, s.currency, s.price
        FROM c JOIN public.topshot_store_sales s
          ON s.nft_id = c.nft_id::text AND s.buyer_address = c.wallet
         AND c.arrived_at BETWEEN s.sold_at - interval '1 hour' AND s.sold_at + interval '1 hour'
       WHERE c.from_address = c_store AND c.tx_id IS NOT NULL
       ORDER BY c.wallet, c.nft_id, s.sold_at DESC
    ), store AS (
      INSERT INTO public.moment_acquisitions
        (nft_id, wallet, collection_id, acquired_date, acquired_type, transaction_hash,
         source, acquisition_method, acquisition_confidence, source_address, buy_price)
      SELECT d.nft_id::text, d.wallet, v_ts, d.arrived_at, 1, d.tx_id,
             'chain_history', 'store_purchase', 'verified', d.from_address,
             CASE WHEN d.currency = 'tickets' THEN round(d.price * v_ticket_usd, 2) END
        FROM sold d
      ON CONFLICT (nft_id, wallet, transaction_hash) DO NOTHING
      RETURNING 1
    ), ins AS (
      INSERT INTO public.moment_acquisitions
        (nft_id, wallet, collection_id, acquired_date, acquired_type, transaction_hash,
         source, acquisition_method, acquisition_confidence, source_address)
      SELECT c.nft_id::text, c.wallet, v_ts, c.arrived_at, 1, c.tx_id,
             'chain_history', 'pack_pull', 'verified', c.from_address
        FROM c
       WHERE c.from_address = ANY (v_dapper)
         AND c.arrived_at IS NOT NULL AND c.tx_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM public.moment_acquisitions m
                          WHERE m.wallet = c.wallet AND m.collection_id = v_ts
                            AND m.nft_id = c.nft_id::text AND m.acquisition_method = 'pack_pull')
         -- an NFT pack's pull (same delivery account) is that pack's, never custodial
         AND NOT EXISTS (SELECT 1 FROM public.pack_open_pulls o
                          WHERE o.collection_id = v_ts AND o.nft_id = c.nft_id::text)
         AND NOT EXISTS (SELECT 1 FROM sold d WHERE d.wallet = c.wallet AND d.nft_id = c.nft_id)
      ON CONFLICT (nft_id, wallet, transaction_hash) DO NOTHING
      RETURNING wallet
    ), q AS (
      -- a data-modifying CTE runs to completion whether or not it is read. A wallet already
      -- waiting keeps its place; a rebuilt one is queued again, at the back.
      INSERT INTO public.chain_arrival_rebuild_queue AS q (wallet)
      SELECT DISTINCT wallet FROM ins
      ON CONFLICT (wallet) DO UPDATE
        SET queued_at = CASE WHEN q.rebuilt_at IS NULL THEN q.queued_at ELSE clock_timestamp() END,
            rebuilt_at = NULL
    ), mark AS (
      -- the finished_at this check SAW: a probe re-finished meanwhile stays unchecked
      UPDATE public.chain_arrival_probes p
         SET pack_pull_checked = true, pack_pull_checked_finished_at = c.finished_at
        FROM c
       WHERE p.wallet = c.wallet AND p.nft_id = c.nft_id
      RETURNING 1
    )
    SELECT (SELECT count(*) FROM mark), (SELECT count(*) FROM ins), (SELECT count(*) FROM store) INTO v_chunk, v_n, v_n2;
    v_checked := v_checked + v_chunk;
    v_inserted := v_inserted + v_n;
    v_store := v_store + v_n2;
    EXIT WHEN v_chunk < CHUNK;
  END LOOP;

  -- 2. Rebuild queued wallets, oldest first; what the budget does not reach waits for the next run.
  FOR w IN SELECT wallet FROM public.chain_arrival_rebuild_queue WHERE rebuilt_at IS NULL
            ORDER BY queued_at, wallet LOOP
    EXIT WHEN clock_timestamp() - v_started > REBUILD_CUTOFF;
    v_res := public.rebuild_wallet_reconstructed_rips(w.wallet);
    UPDATE public.chain_arrival_rebuild_queue SET rebuilt_at = clock_timestamp() WHERE wallet = w.wallet;
    v_wallets := v_wallets + 1;
    v_rips := v_rips + coalesce((v_res->>'reconstructed')::int, 0);
  END LOOP;

  SELECT count(*) INTO v_unchecked FROM public.chain_arrival_probes p
   WHERE p.status = 'done'
     AND (NOT p.pack_pull_checked OR p.pack_pull_checked_finished_at IS DISTINCT FROM p.finished_at);
  SELECT count(*) INTO v_queued FROM public.chain_arrival_rebuild_queue WHERE rebuilt_at IS NULL;

  PERFORM public.log_pipeline_run('chain-arrival-pack-pulls', v_started, v_checked, v_inserted, 0, true, NULL,
    'nba_top_shot', NULL, NULL,
    jsonb_build_object('probes_checked', v_checked, 'pack_pulls_inserted', v_inserted,
                       'wallets_rebuilt', v_wallets, 'rips_reconstructed', v_rips,
                       'probes_unchecked', v_unchecked, 'wallets_queued', v_queued,
                       'store_purchases_inserted', v_store, 'pulls_moved_to_store', v_moved));
  RETURN jsonb_build_object('ok', true, 'probes_checked', v_checked, 'pack_pulls_inserted', v_inserted,
                            'wallets_rebuilt', v_wallets, 'rips_reconstructed', v_rips,
                            'probes_unchecked', v_unchecked, 'wallets_queued', v_queued,
                       'store_purchases_inserted', v_store, 'pulls_moved_to_store', v_moved);
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_wallet_transaction_history(p_wallet text, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0, p_kind text DEFAULT NULL::text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
SET statement_timeout TO '20s'
AS $function$
DECLARE
  v_wallet text := lower(coalesce(p_wallet, ''));
  v_limit  int  := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 200);
  v_offset int  := GREATEST(COALESCE(p_offset, 0), 0);
  v_kind   text := lower(coalesce(p_kind, 'all'));
  v_pack_buy  boolean;
  v_pack_open boolean;
  v_buys      boolean;
  v_sells     boolean;
  v_pulls     boolean;
  v_sends     boolean;
  v_total int;
  v_events jsonb;
BEGIN
  IF v_wallet = '' THEN
    RETURN jsonb_build_object('error', 'wallet required');
  END IF;
  IF v_kind NOT IN ('all','packs','buys','sells','pulls') THEN
    RETURN jsonb_build_object('error', 'invalid kind: ' || v_kind);
  END IF;

  v_pack_buy  := v_kind IN ('all','packs');
  v_pack_open := v_kind IN ('all','packs');
  v_buys      := v_kind IN ('all','buys');
  v_sells     := v_kind IN ('all','sells');
  v_pulls     := v_kind = 'pulls';
  -- 2026-12-14: a transfer OUT is not a sale, so it never reaches the Sold tab (kind=sells).
  v_sends     := v_kind = 'all';

  WITH unioned AS (
    SELECT 'pack_buy'::text AS kind, pp.sealed_at AS occurred_at, pp.collection_id,
           NULL::text AS nft_id, pp.pack_nft_id, pp.pack_dist_id AS dist_id,
           pp.sale_price AS amount_usd, pp.sale_currency AS currency,
           pp.seller_address AS counterparty, NULL::uuid AS edition_id,
           NULL::int AS serial_number, pp.event_kind AS method, NULL::int AS moments_pulled
    FROM public.pack_purchases pp
    WHERE v_pack_buy AND pp.buyer_address = v_wallet
    UNION ALL
    -- 2026-12-21: only the newest rows that could reach this page (each open sits on its own heap block: 517 opens,
    -- 513 blocks on one wallet); the rest are counted from the index below (rips_counted).
    (SELECT 'pack_open', pr.sealed_at, pr.collection_id,
           NULL::text, pr.pack_nft_id, pr.dist_id,
           pr.pull_value_usd, NULL::text, NULL::text, NULL::uuid,
           NULL::int, NULL::text, pr.moments_pulled
    FROM public.pack_rips pr
    WHERE v_pack_open AND pr.opener_address = v_wallet AND pr.sealed_at IS NOT NULL
    ORDER BY pr.sealed_at DESC
    LIMIT v_limit + v_offset)
    UNION ALL
    -- 2026-09-25: packs the wallet SOLD — on-chain first, then the Dapper
    -- marketplace index for sales the worker never ingested (never both).
    SELECT 'pack_sell', pp.sealed_at, pp.collection_id,
           NULL::text, pp.pack_nft_id, pp.pack_dist_id,
           pp.sale_price, pp.sale_currency, pp.buyer_address, NULL::uuid,
           NULL::int, pp.event_kind, NULL::int
    FROM public.pack_purchases pp
    WHERE v_sells AND pp.seller_address = v_wallet
    UNION ALL
    SELECT 'pack_sell', COALESCE(h.sold_at, h.block_time), '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid,
           NULL::text, h.pack_nft_id, h.dist_id,
           h.sale_price_usd, 'USD', h.buyer_address, NULL::uuid,
           NULL::int, 'marketplace', NULL::int
    FROM public.topshot_pack_sales_history h
    WHERE v_sells AND h.storefront_address = v_wallet AND h.purchased
      AND NOT EXISTS (SELECT 1 FROM public.pack_purchases q
                       WHERE q.pack_nft_id = h.pack_nft_id AND q.seller_address = v_wallet)
    UNION ALL
    SELECT 'pack_sell', COALESCE(h.sold_at, h.block_time), 'dee28451-5d62-409e-a1ad-a83f763ac070'::uuid,
           NULL::text, h.pack_nft_id, h.dist_id,
           h.sale_price_usd, 'USD', h.buyer_address, NULL::uuid,
           NULL::int, 'marketplace', NULL::int
    FROM public.allday_pack_sales_history h
    WHERE v_sells AND h.storefront_address = v_wallet AND h.purchased
      AND NOT EXISTS (SELECT 1 FROM public.pack_purchases q
                       WHERE q.pack_nft_id = h.pack_nft_id AND q.seller_address = v_wallet)
    UNION ALL
    -- marketplace pack BUYS the on-chain table missed.
    SELECT 'pack_buy', COALESCE(h.sold_at, h.block_time), '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid,
           NULL::text, h.pack_nft_id, h.dist_id,
           h.sale_price_usd, 'USD', h.storefront_address, NULL::uuid,
           NULL::int, 'marketplace', NULL::int
    FROM public.topshot_pack_sales_history h
    WHERE v_pack_buy AND h.buyer_address = v_wallet AND h.purchased
      AND NOT EXISTS (SELECT 1 FROM public.pack_purchases q
                       WHERE q.pack_nft_id = h.pack_nft_id AND q.buyer_address = v_wallet)
    UNION ALL
    SELECT 'pack_buy', COALESCE(h.sold_at, h.block_time), 'dee28451-5d62-409e-a1ad-a83f763ac070'::uuid,
           NULL::text, h.pack_nft_id, h.dist_id,
           h.sale_price_usd, 'USD', h.storefront_address, NULL::uuid,
           NULL::int, 'marketplace', NULL::int
    FROM public.allday_pack_sales_history h
    WHERE v_pack_buy AND h.buyer_address = v_wallet AND h.purchased
      AND NOT EXISTS (SELECT 1 FROM public.pack_purchases q
                       WHERE q.pack_nft_id = h.pack_nft_id AND q.buyer_address = v_wallet)
    UNION ALL
    -- 2026-09-25: Golazos + Pinnacle opens live in their own tables
    -- (pack_rips holds neither), and Golazos marketplace sales too.
    SELECT 'pack_open', go.opened_at, '06248cc4-b85f-47cd-af67-1855d14acd75'::uuid,
           NULL::text, go.pack_nft_id, go.dist_id,
           go.pull_value_usd, NULL::text, NULL::text, NULL::uuid,
           NULL::int, NULL::text, go.moments_pulled
    FROM public.golazos_pack_opens go
    WHERE v_pack_open AND go.opener_address = v_wallet
    UNION ALL
    SELECT 'pack_open', po.opened_at, '7dd9dd11-e8b6-45c4-ac99-71331f959714'::uuid,
           NULL::text, po.pack_nft_id, po.dist_id,
           po.pull_value_usd, NULL::text, NULL::text, NULL::uuid,
           NULL::int, NULL::text, po.moments_pulled
    FROM public.pinnacle_pack_opens po
    WHERE v_pack_open AND po.opener_address = v_wallet
    UNION ALL
    SELECT 'pack_sell', h.block_time, '06248cc4-b85f-47cd-af67-1855d14acd75'::uuid,
           NULL::text, h.pack_nft_id, h.dist_id,
           h.sale_price_usd, 'USD', h.buyer_address, NULL::uuid,
           NULL::int, 'marketplace', NULL::int
    FROM public.golazos_pack_sales_history h
    WHERE v_sells AND h.storefront_address = v_wallet AND h.purchased
      AND NOT EXISTS (SELECT 1 FROM public.pack_purchases q
                       WHERE q.pack_nft_id = h.pack_nft_id AND q.seller_address = v_wallet)
    UNION ALL
    SELECT 'pack_buy', h.block_time, '06248cc4-b85f-47cd-af67-1855d14acd75'::uuid,
           NULL::text, h.pack_nft_id, h.dist_id,
           h.sale_price_usd, 'USD', h.storefront_address, NULL::uuid,
           NULL::int, 'marketplace', NULL::int
    FROM public.golazos_pack_sales_history h
    WHERE v_pack_buy AND h.buyer_address = v_wallet AND h.purchased
      AND NOT EXISTS (SELECT 1 FROM public.pack_purchases q
                       WHERE q.pack_nft_id = h.pack_nft_id AND q.buyer_address = v_wallet)
    UNION ALL
    SELECT 'moment_buy', COALESCE(ma.acquired_date, ma.created_at), ma.collection_id,
           ma.nft_id, NULL::text, NULL::text,
           ma.buy_price, NULL::text, ma.seller_address, NULL::uuid,
           NULL::int, ma.acquisition_method, NULL::int
    FROM public.moment_acquisitions ma
    WHERE v_buys AND ma.wallet = v_wallet
      AND ma.acquisition_method IN ('marketplace','gift','challenge_reward','loan_default','store_purchase')
    UNION ALL
    SELECT 'moment_pull', COALESCE(ma.acquired_date, ma.created_at), ma.collection_id,
           ma.nft_id, NULL::text, NULL::text,
           COALESCE(ma.fmv_at_receipt, ma.fmv_at_acquisition), NULL::text, NULL::text, NULL::uuid,
           NULL::int, 'pack_pull'::text, NULL::int
    FROM public.moment_acquisitions ma
    WHERE v_pulls AND ma.wallet = v_wallet AND ma.acquisition_method = 'pack_pull'
    UNION ALL
    SELECT 'moment_sell', s.sold_at, s.collection_id,
           s.nft_id::text, NULL::text, NULL::text,
           s.price_usd, s.currency::text, s.buyer_address::text, s.edition_id,
           s.serial_number, NULL::text, NULL::int
    FROM public.sales s
    WHERE v_sells AND s.seller_address = v_wallet
  ),
  chain_rows(kind, occurred_at, collection_id, nft_id, pack_nft_id, dist_id, amount_usd, currency, counterparty,
             edition_id, serial_number, method, moments_pulled) AS (
    -- 2026-12-14: the wallet's on-chain ledger (wallet_chain_history, Dune 9304903) adds what neither
    -- `sales` nor moment_acquisitions shows (covered_by IS NULL), chiefly 2020–23 trading and Moments
    -- the wallet no longer holds. X = settled in another currency: no USD amount is claimed. The Moment's
    -- edition + serial come from its mint (wallet_chain_mints, Dune 9305074). A transfer out, or a non-USD
    -- settlement out, to a Top Shot / All Day system account (sys) is a trade-in: moment_send, never a sale.
    SELECT CASE WHEN ch.direction = 'in' AND ch.kind = 'P' THEN 'moment_pull'
                WHEN ch.direction = 'in' THEN 'moment_buy'
                WHEN ch.kind = 'T' OR (ch.kind = 'X' AND sys.is_sys) THEN 'moment_send'
                ELSE 'moment_sell' END,
           ch.occurred_at, ch.collection_id,
           ch.nft_id, NULL::text, NULL::text,
           ch.price_usd, CASE WHEN ch.price_usd IS NOT NULL THEN 'USD' END, ch.counterparty, NULL::uuid,
           NULL::int,
           CASE WHEN ch.kind = 'P' THEN 'pack_pull'
                WHEN ch.direction = 'out' AND ch.kind IN ('T','X') AND sys.is_sys THEN 'trade_in'
                WHEN ch.kind = 'T' THEN 'transfer'
                WHEN ch.kind = 'X' THEN 'non_usd'
                WHEN ch.direction = 'in' THEN 'marketplace' END,
           NULL::int
    FROM public.wallet_chain_history ch
    CROSS JOIN LATERAL (
      SELECT COALESCE(ch.counterparty IN ('0xfa57101aa0d55954', '0xe1f2a091f7bb5245', '0xb6f2481eba4df97b')
                      OR EXISTS (SELECT 1 FROM public.flowty_excluded_addresses x WHERE x.address = ch.counterparty),
                      false) AS is_sys
    ) sys
    WHERE ch.wallet = v_wallet AND ch.covered_by IS NULL
      AND (   (ch.direction = 'in'  AND ch.kind IN ('MP','LC','OC','X','T') AND v_buys)
           OR (ch.direction = 'in'  AND ch.kind = 'P' AND v_pulls)
           OR (ch.direction = 'out' AND (ch.kind IN ('MP','LC','OC') OR (ch.kind = 'X' AND NOT sys.is_sys)) AND v_sells)
           OR (ch.direction = 'out' AND (ch.kind = 'T' OR (ch.kind = 'X' AND sys.is_sys)) AND v_sends))
  ),
  filtered AS (
    SELECT u.*, false AS from_chain FROM unioned u WHERE u.occurred_at IS NOT NULL
    UNION ALL
    SELECT r.*, true FROM chain_rows r WHERE r.occurred_at IS NOT NULL
  ),
  -- the opens past the arm's LIMIT, so total_count still counts every one
  rips_counted AS (
    SELECT GREATEST(count(*) - (v_limit + v_offset), 0) AS beyond
    FROM public.pack_rips pr
    WHERE v_pack_open AND pr.opener_address = v_wallet AND pr.sealed_at IS NOT NULL
  ),
  page_rows AS (
    SELECT * FROM filtered
    ORDER BY occurred_at DESC
    LIMIT v_limit OFFSET v_offset
  ),
  -- 2026-12-21: a ledger row's mint (edition + serial) is looked up for the rows on the page only. Joined inside the
  -- union it probed wallet_chain_mints once per ledger row (6,254 on one wallet, ~25k buffers) to show 50.
  page AS (
    SELECT p.kind, p.occurred_at, p.collection_id, p.nft_id, p.pack_nft_id, p.dist_id, p.amount_usd, p.currency,
           p.counterparty, COALESCE(p.edition_id, cm.edition_id) AS edition_id,
           COALESCE(p.serial_number, cm.serial_number) AS serial_number, p.method, p.moments_pulled
    FROM page_rows p
    LEFT JOIN public.wallet_chain_mints cm
      ON p.from_chain AND cm.collection_id = p.collection_id AND cm.nft_id = p.nft_id
  ),
  built AS (
    SELECT
      pg.*,
      c.slug AS collection_slug,
      c.name AS collection_name,
      -- wmc resolves moment_buy/moment_pull (currently-held); editions resolves
      -- moment_sell (sales carries edition_id+serial); pack rows use pack_*.
      COALESCE(w.player_name, w.character_name, ed.player_name, ed.team_name) AS r_player,
      COALESCE(w.set_name, ed.set_name) AS r_set,
      COALESCE(pg.serial_number, w.serial_number, sx.serial_number, mo.serial_number) AS r_serial,
      COALESCE(w.image_url, ed.thumbnail_url) AS r_thumb,
      pd.title AS pack_title, pd.image_url AS pack_image,
      st.price AS store_price, st.currency AS store_currency
    FROM page pg
    JOIN public.collections c ON c.id = pg.collection_id
    LEFT JOIN public.wallet_moments_cache w
      ON pg.nft_id IS NOT NULL
     AND w.wallet_address = v_wallet
     AND w.collection_id = pg.collection_id
     AND w.moment_id = pg.nft_id
    -- 2026-09-25: a moment the wallet no longer holds (no wmc row) and
    -- no edition on the event resolves through its newest sale.
    LEFT JOIN LATERAL (
      SELECT s2.edition_id, s2.serial_number
      FROM public.sales s2
      WHERE pg.nft_id IS NOT NULL AND pg.edition_id IS NULL AND w.moment_id IS NULL
        AND s2.collection_id = pg.collection_id AND s2.nft_id = pg.nft_id
      ORDER BY s2.sold_at DESC
      LIMIT 1
    ) sx ON true
    -- 2026-12-14: …and one that never sold through `sales` resolves through `moments`.
    LEFT JOIN LATERAL (
      SELECT m2.edition_id, m2.serial_number
      FROM public.moments m2
      WHERE pg.nft_id IS NOT NULL AND pg.edition_id IS NULL AND w.moment_id IS NULL AND sx.edition_id IS NULL
        AND m2.nft_id = pg.nft_id AND m2.collection_id = pg.collection_id
      LIMIT 1
    ) mo ON true
    LEFT JOIN public.editions ed ON ed.id = COALESCE(pg.edition_id, sx.edition_id, mo.edition_id)
    LEFT JOIN public.pack_distributions pd
      ON pd.dist_id = pg.dist_id AND pd.collection_id = pg.collection_id
    -- 2026-12-24: what a rewards store purchase was paid with (a count of Trade Tickets or points, never dollars)
    LEFT JOIN LATERAL (
      SELECT ss.price, ss.currency
      FROM public.topshot_store_sales ss
      WHERE pg.method = 'store_purchase' AND ss.nft_id = pg.nft_id AND ss.buyer_address = v_wallet
      ORDER BY abs(extract(epoch FROM ss.sold_at - pg.occurred_at))
      LIMIT 1
    ) st ON true
  )
  SELECT
    (SELECT COUNT(*) FROM filtered) + (SELECT beyond FROM rips_counted),
    COALESCE(jsonb_agg(
      jsonb_build_object(
        'kind', kind,
        'occurred_at', occurred_at,
        'collection_id', collection_id,
        'collection_slug', collection_slug,
        'collection_name', collection_name,
        'title', CASE
          WHEN kind IN ('pack_buy','pack_open','pack_sell') THEN COALESCE(pack_title, 'Pack')
          ELSE COALESCE(r_player, 'Moment')
                 || CASE WHEN r_serial IS NOT NULL THEN ' #' || r_serial ELSE '' END
        END,
        'subtitle', CASE WHEN kind IN ('pack_buy','pack_open','pack_sell') THEN NULL ELSE r_set END,
        'thumbnail_url', CASE WHEN kind IN ('pack_buy','pack_open','pack_sell') THEN pack_image ELSE r_thumb END,
        'amount_usd', CASE WHEN amount_usd IS NULL THEN NULL ELSE ROUND(amount_usd::numeric, 2) END,
        'currency', currency,
        'counterparty', counterparty,
        'method', method,
        'moments_pulled', moments_pulled,
        'serial_number', r_serial,
        'nft_id', nft_id,
        'pack_nft_id', pack_nft_id,
        'dist_id', dist_id,
        'store_price', store_price,
        'store_currency', store_currency
      ) ORDER BY occurred_at DESC
    ), '[]'::jsonb)
  INTO v_total, v_events
  FROM built;

  RETURN jsonb_build_object(
    'wallet', v_wallet,
    'kind_filter', v_kind,
    'limit', v_limit,
    'offset', v_offset,
    'total_count', v_total,
    'events', v_events,
    'computed_at', now()
  );
END;
$function$;
