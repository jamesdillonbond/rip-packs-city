-- audit_20270101_topshot_custodial_deliveries_read_off_flow (2027-01-01, Cowork cloud; Trevor: "Yes dig deeper
-- and figure it out- even the single moment packs").
--
-- WHY: until late April 2026 most Top Shot packs were opened in Dapper custody with no PackNFT, so pack_rips
-- never saw them. RPC rebuilt them for saved wallets only. Ranked on pack_rips alone, the year's top opener
-- was 5th: 10,245 of Eduardo_Bean's January-April packs were missing.
--
-- WHAT:
--   1. public.topshot_custodial_deliveries: every delivery of Top Shot Moments from Dapper's delivery accounts
--      to a collector with no PackNFT.Opened in the transaction, Flow blocks 137,650,000-151,649,999
--      (Jan 1 to May 15 2026 PT), every wallet. Loaded once from
--      docs/research/topshot-custodial-opens-2026-01-to-05 (README there: method, checks, how to re-run).
--      kind: pack; auction (weekly Trade-In Auction batches); manual (hand-sent); bulk (a batch script, 11 rows).
--   2. rebuild_wallet_reconstructed_rips reads the packs, and stops counting the other three kinds as pulls.
--
-- Revert: re-apply the function from 20261231194739, then DROP TABLE public.topshot_custodial_deliveries;
--         the nightly rebuild (pg_cron 620) retires the rows it no longer finds.
-- anon-exec: unchanged (rebuild_wallet_reconstructed_rips) — CREATE OR REPLACE of an existing fn; ACL preserved, verified anon=false, authenticated=false (2027-01-01).

SET LOCAL lock_timeout = '3s';

CREATE TABLE IF NOT EXISTS public.topshot_custodial_deliveries (
  wallet       text        NOT NULL CHECK (wallet ~ '^0x[0-9a-f]{16}$'),
  block_height bigint      NOT NULL,
  delivered_at timestamptz NOT NULL,
  kind         text        NOT NULL CHECK (kind IN ('pack', 'auction', 'manual', 'bulk')),
  nft_ids      text[]      NOT NULL CHECK (cardinality(nft_ids) > 0),
  PRIMARY KEY (wallet, block_height, nft_ids)
);

COMMENT ON TABLE public.topshot_custodial_deliveries IS
  'Top Shot Moments Dapper delivered to a collector with no PackNFT.Opened in the transaction, Jan 1 to May 15 2026 PT, every wallet, read off Flow (docs/research/topshot-custodial-opens-2026-01-to-05). kind pack = one pack opened in custody, NOT in pack_rips: packs opened = pack_rips (less boxes and cases) + these. auction / manual / bulk are not packs. Loaded once; no writer.';

CREATE INDEX IF NOT EXISTS topshot_custodial_deliveries_time
  ON public.topshot_custodial_deliveries (delivered_at);
CREATE INDEX IF NOT EXISTS topshot_custodial_deliveries_not_packs
  ON public.topshot_custodial_deliveries (wallet) WHERE kind <> 'pack';

ALTER TABLE public.topshot_custodial_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.topshot_custodial_deliveries FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.topshot_custodial_deliveries TO service_role;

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
      UNION ALL
      -- 2027-01-01: every Dapper delivery of January to mid-May 2026, read off Flow for every wallet
      SELECT '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid, u.nft_id, d.delivered_at, 0 AS pri
      FROM public.topshot_custodial_deliveries d
      CROSS JOIN LATERAL unnest(d.nft_ids) AS u(nft_id)
      WHERE d.wallet = v_wallet AND d.kind = 'pack'
    ) x
    -- a Trade-In Auction win or a hand-sent Moment leaves the same Dapper account; it is not a pull
    WHERE NOT EXISTS (SELECT 1 FROM public.topshot_custodial_deliveries nd
                       WHERE nd.wallet = v_wallet AND nd.kind <> 'pack'
                         AND x.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
                         AND x.nft_id = ANY (nd.nft_ids)
                         AND x.acquired_date BETWEEN nd.delivered_at - interval '1 hour' AND nd.delivered_at + interval '1 hour')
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
