-- audit_20261214_wallet_chain_mints_and_trade_ins — 2026-12-14 ~7:30 PM PT (Cowork cloud; Trevor: "Yes do it all", "Keep going").
--
-- WHY (measured on rigged's loaded ledger, 224,060 rows):
--   * Most 2021–23 Moments he no longer holds had no edition on record (`moments` / wmc know only held or
--     recently seen Moments): his custodial pack opens resolved 808 of 10,608 pulls in 2022, so 147 of
--     3,502 packs were valued, and the timeline titled those rows "Moment".
--   * 44,612 of his "transfers out" went to Top Shot's own system accounts (0xfa57101aa0d55954 pack /
--     buyback 2021–23: 24,120; TopShot_Buyback_2 0xe1f2a091f7bb5245 2025: 20,492) and 2,723 to the All Day
--     contract account (settled with a non-USD listing). Those are trade-ins, not gifts and not sales.
--
-- WHAT:
--   1. public.wallet_chain_mints — each Moment's mint from Dune query 9305074 (Top Shot set/play/subedition/
--      serial, All Day edition/serial), loaded by ?lane=mints; load_wallet_chain_mints() resolves edition_id
--      (Top Shot `set:play::sub` when that edition exists, else `set:play`; All Day `editionID`).
--   2. get_wallet_transaction_history — the chain arm takes edition + serial from wallet_chain_mints, and a
--      transfer out (or a non-USD settlement out) to a Top Shot / All Day system account
--      (flowty_excluded_addresses, or the three Dapper pack accounts) is kind moment_send, method trade_in
--      — never a sale, so never on the Sold tab.
--   3. rebuild_wallet_reconstructed_rips — names a pull through wallet_chain_mints when `moments` and wmc
--      cannot (pinned; supabase/tests/rebuild_wallet_reconstructed_rips.sql).
--
-- Revert: DROP FUNCTION public.load_wallet_chain_mints(integer); DROP TABLE public.wallet_chain_mints; re-apply
--         the function blocks of 20261215021521 (timeline) and 20261215021702 (rips rebuild).
-- anon-exec: revoked (load_wallet_chain_mints) — new function; REVOKE FROM PUBLIC, anon, authenticated below.
-- anon-exec: unchanged (get_wallet_transaction_history) — CREATE OR REPLACE of an existing fn; ACL preserved, verified anon=false, authenticated=false (2026-12-14).
-- anon-exec: unchanged (rebuild_wallet_reconstructed_rips) — CREATE OR REPLACE of an existing fn; ACL preserved, verified anon=false, authenticated=false (2026-12-14).

SET LOCAL lock_timeout = '3s';

CREATE TABLE IF NOT EXISTS public.wallet_chain_mints (
  collection_id     uuid        NOT NULL REFERENCES public.collections(id),
  nft_id            text        NOT NULL,
  set_id            integer,
  play_id           integer,
  subedition_id     integer,
  edition_key       text,
  serial_number     integer,
  edition_id        uuid,
  resolved_at       timestamptz,
  dune_query_id     text        NOT NULL,
  dune_execution_id text        NOT NULL,
  staged_at         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (collection_id, nft_id)
);

COMMENT ON TABLE public.wallet_chain_mints IS
  'Mint of each Moment in wallet_chain_history, from Dune query 9305074 (Top Shot set/play/subedition/serial, All Day editionID/serial). edition_id resolved by load_wallet_chain_mints(); NULL when RPC has no such edition.';

CREATE INDEX IF NOT EXISTS wallet_chain_mints_unresolved
  ON public.wallet_chain_mints (collection_id) WHERE resolved_at IS NULL;
CREATE INDEX IF NOT EXISTS wallet_chain_mints_exec
  ON public.wallet_chain_mints (dune_execution_id);

ALTER TABLE public.wallet_chain_mints ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wallet_chain_mints FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.wallet_chain_mints TO service_role;

CREATE OR REPLACE FUNCTION public.load_wallet_chain_mints(p_limit integer DEFAULT 20000)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
SET statement_timeout TO '120s'
AS $function$
DECLARE
  v_lim int := LEAST(GREATEST(COALESCE(p_limit, 20000), 1), 50000);
  v_ts uuid := '95f28a17-224a-4025-96ad-adf8a4c63bfd';
  v_checked int := 0;
  v_resolved int := 0;
BEGIN
  WITH todo AS (
    SELECT m.collection_id, m.nft_id, m.set_id, m.play_id, m.subedition_id, m.edition_key
    FROM public.wallet_chain_mints m
    WHERE m.resolved_at IS NULL
    LIMIT v_lim
  ), keyed AS (
    SELECT t.collection_id, t.nft_id,
      CASE
        WHEN t.collection_id = v_ts AND t.set_id IS NOT NULL AND t.play_id IS NOT NULL THEN
          CASE WHEN COALESCE(t.subedition_id, 0) > 0 AND EXISTS (
                 SELECT 1 FROM public.editions e
                 WHERE e.collection_id = v_ts
                   AND e.external_id = t.set_id || ':' || t.play_id || '::' || t.subedition_id)
               THEN t.set_id || ':' || t.play_id || '::' || t.subedition_id
               ELSE t.set_id || ':' || t.play_id END
        ELSE t.edition_key
      END AS key
    FROM todo t
  ), upd AS (
    UPDATE public.wallet_chain_mints m
       SET edition_key = k.key,
           edition_id = (SELECT e.id FROM public.editions e
                          WHERE e.collection_id = k.collection_id AND e.external_id = k.key
                          LIMIT 1),
           resolved_at = now()
      FROM keyed k
     WHERE m.collection_id = k.collection_id AND m.nft_id = k.nft_id
    RETURNING m.edition_id
  )
  SELECT count(*), count(edition_id) INTO v_checked, v_resolved FROM upd;

  RETURN jsonb_build_object('checked', v_checked, 'resolved', v_resolved,
    'remaining', (SELECT count(*) FROM public.wallet_chain_mints WHERE resolved_at IS NULL));
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.load_wallet_chain_mints(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.load_wallet_chain_mints(integer) TO postgres, service_role;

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
    -- the wallet no longer holds. X = settled in another currency: no USD amount is claimed. The Moment's
    -- edition + serial come from its mint (wallet_chain_mints, Dune 9305074). A transfer out, or a non-USD
    -- settlement out, to a Top Shot / All Day system account (sys) is a trade-in: moment_send, never a sale.
    SELECT CASE WHEN ch.direction = 'in' AND ch.kind = 'P' THEN 'moment_pull'
                WHEN ch.direction = 'in' THEN 'moment_buy'
                WHEN ch.kind = 'T' OR (ch.kind = 'X' AND sys.is_sys) THEN 'moment_send'
                ELSE 'moment_sell' END,
           ch.occurred_at, ch.collection_id,
           ch.nft_id, NULL::text, NULL::text,
           ch.price_usd, CASE WHEN ch.price_usd IS NOT NULL THEN 'USD' END, ch.counterparty, cm.edition_id,
           cm.serial_number,
           CASE WHEN ch.kind = 'P' THEN 'pack_pull'
                WHEN ch.direction = 'out' AND ch.kind IN ('T','X') AND sys.is_sys THEN 'trade_in'
                WHEN ch.kind = 'T' THEN 'transfer'
                WHEN ch.kind = 'X' THEN 'non_usd'
                WHEN ch.direction = 'in' THEN 'marketplace' END,
           NULL::int
    FROM public.wallet_chain_history ch
    LEFT JOIN public.wallet_chain_mints cm
      ON cm.collection_id = ch.collection_id AND cm.nft_id = ch.nft_id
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
