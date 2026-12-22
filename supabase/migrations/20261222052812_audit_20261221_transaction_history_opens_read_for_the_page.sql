-- audit_20261221_transaction_history_opens_read_for_the_page
--
-- Second half of 20261222051310: /dashboard/history still hit its 20 s limit for Trevor (~9:18 PM PT 2026-12-21, IO
-- spell, 4-5 ms per block). The pack-opens arm fetched every open (517 rows on 513 heap blocks) to show 50. It now reads
-- the newest limit + offset and counts the rest from idx_pack_rips_opener. Ten pages over two wallets, totals included,
-- were identical old vs new in a rolled-back transaction.
-- Two covering indexes ship beside it (built CONCURRENTLY by one-off pg_cron jobs, so not in this transaction):
-- 20261222053233_audit_20261221_transaction_history_covering_indexes.sql.
-- Applied as a DO block (replace() on the live prosrc, md5 asserted before and after); this file is the literal body.
--
-- anon-exec: unchanged (get_wallet_transaction_history) — CREATE OR REPLACE of an existing fn; ACL preserved, verified has_function_privilege anon=false 2026-12-21.
-- Revert: re-apply get_wallet_transaction_history from 20261222051310_audit_20261221_transaction_history_mints_after_paging.sql without its md5 assert.

DO $assert$ BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE proname = 'get_wallet_transaction_history' AND pronamespace = 'public'::regnamespace)
     NOT IN ('9193d81eb002294589866eaa61ff3f26', 'a0b37325458f7d11d37e113d06adce9f') THEN
    RAISE EXCEPTION 'get_wallet_transaction_history drifted -- re-read the live body before replacing';
  END IF;
END $assert$;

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
      AND ma.acquisition_method IN ('marketplace','gift','challenge_reward','loan_default')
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
      pd.title AS pack_title, pd.image_url AS pack_image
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
        'dist_id', dist_id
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
