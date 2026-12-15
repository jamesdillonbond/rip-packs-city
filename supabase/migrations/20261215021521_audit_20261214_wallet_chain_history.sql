-- audit_20261214_wallet_chain_history — 2026-12-14 ~6:30 PM PT (Cowork cloud; Trevor: "Yes do it all").
--
-- WHY: RPC's `sales` holds 2020–23 Top Shot prices with almost no buyer or seller (2021: 1,211 of 167,152
-- rows name a buyer; All Day 2022: 0 of 23,014), and moment_acquisitions only knows Moments a wallet still
-- holds. So a collector's early buys, sells, pulls and transfers were missing from the history timeline,
-- the Sold tab and the reconstructed custodial pack opens. rigged: on chain 2021–23 ~33.7k Moment
-- arrivals and ~26.6k departures; RPC showed a small fraction.
--
-- WHAT:
--   1. public.wallet_chain_history — one row per TopShot / AllDay Deposit into or Withdraw out of a
--      wallet, from Dune query 9304903 (docs/integrations/dune-wallet-chain-history.sql) through
--      /api/cron/stage-topshot-acquisitions-dune?lane=history. Service role only.
--   2. public.load_wallet_chain_history() — the lane's loader: marks each new row `covered_by` when
--      `sales` (a sell with this wallet as seller, same tx + id) or moment_acquisitions (an arrival of
--      the same id within 3 days, or the same tx) already shows it. Readers add only uncovered rows.
--   3. public.get_wallet_transaction_history — adds the uncovered chain rows: buys (MP/LC/OC; X with no
--      USD price; T as method 'transfer'), pulls (P, `pulls` filter only), sells (MP/LC/OC; X with no
--      USD price) and, on the `all` timeline only, a new kind moment_send (a transfer out). A Moment
--      the wallet no longer holds and that never sold through `sales` now resolves its name through
--      `moments` (nft_id → edition, serial).
--
-- Never written by this migration: `sales` (its rows drive FMV and the stale-price cap) and
-- moment_acquisitions (cost basis has its own reviewed writers).
--
-- Revert: DROP FUNCTION public.load_wallet_chain_history(); DROP TABLE public.wallet_chain_history;
--         re-apply the function block of 20260926040921 for get_wallet_transaction_history.
-- anon-exec: revoked (load_wallet_chain_history) — new function; REVOKE FROM PUBLIC, anon, authenticated below.
-- anon-exec: unchanged (get_wallet_transaction_history) — CREATE OR REPLACE of an existing fn; ACL preserved, verified anon=false, authenticated=false (2026-12-14).

SET LOCAL lock_timeout = '3s';

CREATE TABLE IF NOT EXISTS public.wallet_chain_history (
  collection_id      uuid        NOT NULL REFERENCES public.collections(id),
  wallet             text        NOT NULL,
  nft_id             text        NOT NULL,
  direction          text        NOT NULL CHECK (direction IN ('in', 'out')),
  occurred_at        timestamptz NOT NULL,
  block_height       bigint,
  log_index          integer     NOT NULL,
  tx_hash            text        NOT NULL,
  kind               text        NOT NULL CHECK (kind IN ('MP', 'LC', 'OC', 'X', 'P', 'N', 'S', 'T')),
  price_usd          numeric(14,2),
  counterparty       text,
  covered_by         text,
  covered_checked_at timestamptz,
  dune_query_id      text        NOT NULL,
  dune_execution_id  text        NOT NULL,
  staged_at          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (collection_id, wallet, tx_hash, nft_id, direction, log_index),
  CONSTRAINT wallet_chain_history_price_only_when_settled
    CHECK (price_usd IS NULL OR kind IN ('MP', 'LC', 'OC'))
);

COMMENT ON TABLE public.wallet_chain_history IS
  'Every TopShot/AllDay Deposit into (direction in) or Withdraw out of (out) a saved wallet, from Dune query 9304903. kind: MP/LC/OC settled in USD (price_usd), X settled in another currency, P pack delivery, T transfer, S self, N no other side. covered_by = the own table that already shows the event (sales / moment_acquisitions); readers add only covered_by IS NULL rows.';

CREATE INDEX IF NOT EXISTS wallet_chain_history_wallet_time
  ON public.wallet_chain_history (wallet, occurred_at DESC);
CREATE INDEX IF NOT EXISTS wallet_chain_history_unchecked
  ON public.wallet_chain_history (wallet) WHERE covered_checked_at IS NULL;
CREATE INDEX IF NOT EXISTS wallet_chain_history_exec
  ON public.wallet_chain_history (dune_execution_id);

ALTER TABLE public.wallet_chain_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wallet_chain_history FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.wallet_chain_history TO service_role;

CREATE OR REPLACE FUNCTION public.load_wallet_chain_history(p_limit integer DEFAULT 20000)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
SET statement_timeout TO '120s'
AS $function$
DECLARE
  v_lim int := LEAST(GREATEST(COALESCE(p_limit, 20000), 1), 50000);
  v_checked int := 0;
  v_covered int := 0;
BEGIN
  WITH todo AS (
    SELECT h.collection_id, h.wallet, h.tx_hash, h.nft_id, h.direction, h.log_index, h.kind, h.occurred_at
    FROM public.wallet_chain_history h
    WHERE h.covered_checked_at IS NULL
    LIMIT v_lim
  ), judged AS (
    SELECT t.*,
      CASE
        WHEN t.direction = 'out' AND t.kind IN ('MP', 'LC', 'OC', 'X') AND EXISTS (
          SELECT 1 FROM public.sales s
          WHERE s.transaction_hash = t.tx_hash AND s.nft_id = t.nft_id
            AND s.collection_id = t.collection_id AND s.seller_address = t.wallet)
          THEN 'sales'
        WHEN t.direction = 'in' AND t.kind = 'P' AND EXISTS (
          SELECT 1 FROM public.moment_acquisitions ma
          WHERE ma.wallet = t.wallet AND ma.collection_id = t.collection_id AND ma.nft_id = t.nft_id
            AND ma.acquisition_method = 'pack_pull')
          THEN 'moment_acquisitions'
        WHEN t.direction = 'in' AND t.kind IN ('MP', 'LC', 'OC', 'X', 'T', 'N') AND EXISTS (
          SELECT 1 FROM public.moment_acquisitions ma
          WHERE ma.wallet = t.wallet AND ma.collection_id = t.collection_id AND ma.nft_id = t.nft_id
            AND ma.acquisition_method IS DISTINCT FROM 'pack_pull'
            AND (ma.transaction_hash = t.tx_hash
                 OR ma.acquired_date BETWEEN t.occurred_at - interval '3 days' AND t.occurred_at + interval '3 days'))
          THEN 'moment_acquisitions'
      END AS cov
    FROM todo t
  ), upd AS (
    UPDATE public.wallet_chain_history h
       SET covered_by = j.cov, covered_checked_at = now()
      FROM judged j
     WHERE h.collection_id = j.collection_id AND h.wallet = j.wallet AND h.tx_hash = j.tx_hash
       AND h.nft_id = j.nft_id AND h.direction = j.direction AND h.log_index = j.log_index
    RETURNING h.covered_by
  )
  SELECT count(*), count(covered_by) INTO v_checked, v_covered FROM upd;

  RETURN jsonb_build_object('checked', v_checked, 'covered', v_covered,
    'remaining', (SELECT count(*) FROM public.wallet_chain_history WHERE covered_checked_at IS NULL));
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.load_wallet_chain_history(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.load_wallet_chain_history(integer) TO postgres, service_role;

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
    SELECT 'pack_open', pr.sealed_at, pr.collection_id,
           NULL::text, pr.pack_nft_id, pr.dist_id,
           pr.pull_value_usd, NULL::text, NULL::text, NULL::uuid,
           NULL::int, NULL::text, pr.moments_pulled
    FROM public.pack_rips pr
    WHERE v_pack_open AND pr.opener_address = v_wallet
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
    SELECT 'pack_sell', h.block_time, '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid,
           NULL::text, h.pack_nft_id, h.dist_id,
           h.sale_price_usd, 'USD', h.buyer_address, NULL::uuid,
           NULL::int, 'marketplace', NULL::int
    FROM public.topshot_pack_sales_history h
    WHERE v_sells AND h.storefront_address = v_wallet AND h.purchased
      AND NOT EXISTS (SELECT 1 FROM public.pack_purchases q
                       WHERE q.pack_nft_id = h.pack_nft_id AND q.seller_address = v_wallet)
    UNION ALL
    SELECT 'pack_sell', h.block_time, 'dee28451-5d62-409e-a1ad-a83f763ac070'::uuid,
           NULL::text, h.pack_nft_id, h.dist_id,
           h.sale_price_usd, 'USD', h.buyer_address, NULL::uuid,
           NULL::int, 'marketplace', NULL::int
    FROM public.allday_pack_sales_history h
    WHERE v_sells AND h.storefront_address = v_wallet AND h.purchased
      AND NOT EXISTS (SELECT 1 FROM public.pack_purchases q
                       WHERE q.pack_nft_id = h.pack_nft_id AND q.seller_address = v_wallet)
    UNION ALL
    -- marketplace pack BUYS the on-chain table missed.
    SELECT 'pack_buy', h.block_time, '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid,
           NULL::text, h.pack_nft_id, h.dist_id,
           h.sale_price_usd, 'USD', h.storefront_address, NULL::uuid,
           NULL::int, 'marketplace', NULL::int
    FROM public.topshot_pack_sales_history h
    WHERE v_pack_buy AND h.buyer_address = v_wallet AND h.purchased
      AND NOT EXISTS (SELECT 1 FROM public.pack_purchases q
                       WHERE q.pack_nft_id = h.pack_nft_id AND q.buyer_address = v_wallet)
    UNION ALL
    SELECT 'pack_buy', h.block_time, 'dee28451-5d62-409e-a1ad-a83f763ac070'::uuid,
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
    UNION ALL
    -- 2026-12-14: the wallet's on-chain ledger (wallet_chain_history, Dune 9304903) adds what neither
    -- `sales` nor moment_acquisitions shows (covered_by IS NULL), chiefly 2020–23 trading and Moments
    -- the wallet no longer holds. X = settled in another currency: no USD amount is claimed.
    SELECT CASE WHEN ch.direction = 'in' AND ch.kind = 'P' THEN 'moment_pull'
                WHEN ch.direction = 'in' THEN 'moment_buy'
                WHEN ch.kind = 'T' THEN 'moment_send'
                ELSE 'moment_sell' END,
           ch.occurred_at, ch.collection_id,
           ch.nft_id, NULL::text, NULL::text,
           ch.price_usd, CASE WHEN ch.price_usd IS NOT NULL THEN 'USD' END, ch.counterparty, NULL::uuid,
           NULL::int,
           CASE WHEN ch.kind = 'P' THEN 'pack_pull'
                WHEN ch.kind = 'T' THEN 'transfer'
                WHEN ch.kind = 'X' THEN 'non_usd'
                WHEN ch.direction = 'in' THEN 'marketplace' END,
           NULL::int
    FROM public.wallet_chain_history ch
    WHERE ch.wallet = v_wallet AND ch.covered_by IS NULL
      AND (   (ch.direction = 'in'  AND ch.kind IN ('MP','LC','OC','X','T') AND v_buys)
           OR (ch.direction = 'in'  AND ch.kind = 'P' AND v_pulls)
           OR (ch.direction = 'out' AND ch.kind IN ('MP','LC','OC','X') AND v_sells)
           OR (ch.direction = 'out' AND ch.kind = 'T' AND v_sends))
  ),
  filtered AS (
    SELECT * FROM unioned WHERE occurred_at IS NOT NULL
  ),
  page AS (
    SELECT * FROM filtered
    ORDER BY occurred_at DESC
    LIMIT v_limit OFFSET v_offset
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
    (SELECT COUNT(*) FROM filtered),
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
