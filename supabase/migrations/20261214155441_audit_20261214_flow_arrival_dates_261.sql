-- audit_20261214_flow_arrival_dates_261
--
-- Known-issue #261 (2026-12-14, Cowork; Trevor: "Keep going and do all you can"). Held items on saved
-- wallets with NO acquisition row — re-measured 7:40 AM PT 12-14: All Day 11,491 (51 wallets), Pinnacle 7,768
-- (41), UFC 674 (36), Golazos 159 (9). The binder shows no "Acquired" date for any of them, and our own tables
-- cannot prove one (#261: Pinnacle pins predate the 2025-10-22 mint-event floor; the others have no sale,
-- pull or arrival record). Dune flow.cadence_events can: the item's LATEST <Contract>.Deposit is its arrival
-- in the wallet that holds it now.
--
-- WHAT.
--   * public.flow_arrival_stage — REVIEW stage, filled by /api/cron/stage-topshot-acquisitions-dune?lane=arrivals
--     from private temp Dune query 9301326 (one row per collection + wallet + nft). Service role only.
--   * public.apply_flow_arrival_dates(p_limit) — writes DATE-ONLY rows into moment_acquisitions:
--     acquisition_method 'unknown', buy_price NULL (no P&L; a date is not a price), transaction_hash = the
--     arrival tx, source 'chain_arrival_flow_dune_20261214', confidence 'verified'. Only when ALL hold:
--       - the wallet still holds the item (wallet_moments_cache, same collection — #142: ids are unique only
--         within a collection);
--       - NO moment_acquisitions row exists for (nft, wallet, collection) — this never re-dates or overwrites;
--       - no recorded sale of that item after the arrival (sales by collection_id; Pinnacle in pinnacle_sales):
--         a later sale means a later arrival exists that Dune (last day 2026-10-23 at the build) may not hold.
--     Marks each written stage row applied_at / applied_result.
--
-- Measured before building (12-14): query 9301326 for one wallet (0x8bc1…, 5,595 Pinnacle pins without a
-- row) returned 6,334 rows for 33.6 credits; a 40-row sample: 40/40 held now, 39/40 without a row; the one
-- with a row (pack_pull, own_history_backfill) carried 2024-02-16 07:34:17.070 UTC — Dune said
-- 2024-02-16 07:34:17.070 UTC.
--
-- anon-exec: revoked (apply_flow_arrival_dates) — writes moment_acquisitions; service_role only.
--
-- REVERT:
--   DELETE FROM moment_acquisitions WHERE source = 'chain_arrival_flow_dune_20261214';
--   UPDATE flow_arrival_stage SET applied_at = NULL, applied_result = NULL;
--   DROP FUNCTION public.apply_flow_arrival_dates(integer); DROP TABLE public.flow_arrival_stage;
set local lock_timeout = '3s';

CREATE TABLE IF NOT EXISTS public.flow_arrival_stage (
  collection_slug    text        NOT NULL,
  wallet             text        NOT NULL,
  nft_id             text        NOT NULL,
  arrived_at         timestamptz NOT NULL,
  arrival_tx         text        NOT NULL,
  dune_query_id      text        NOT NULL,
  dune_execution_id  text        NOT NULL,
  staged_at          timestamptz NOT NULL DEFAULT now(),
  applied_at         timestamptz,
  applied_result     text,
  PRIMARY KEY (collection_slug, wallet, nft_id),
  CONSTRAINT flow_arrival_stage_slug_chk
    CHECK (collection_slug IN ('nfl_all_day', 'disney_pinnacle', 'laliga_golazos', 'ufc_strike'))
);
CREATE INDEX IF NOT EXISTS flow_arrival_stage_execution_idx ON public.flow_arrival_stage (dune_execution_id);

ALTER TABLE public.flow_arrival_stage ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.flow_arrival_stage FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.flow_arrival_stage TO service_role;

COMMENT ON TABLE public.flow_arrival_stage IS
  '#261 review stage: latest Deposit into a saved wallet (Dune query 9301326) for All Day / Pinnacle / Golazos / '
  'UFC. Read by apply_flow_arrival_dates() only. Service role only.';

CREATE OR REPLACE FUNCTION public.apply_flow_arrival_dates(p_limit integer DEFAULT 5000)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
SET statement_timeout TO '300s'
AS $fn$
DECLARE
  v_out jsonb;
BEGIN
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 50000 THEN
    RAISE EXCEPTION 'p_limit must be between 1 and 50000 (got %)', p_limit;
  END IF;

  WITH cand AS (
    SELECT st.collection_slug, st.wallet, st.nft_id, st.arrived_at, st.arrival_tx, c.id AS collection_id
    FROM flow_arrival_stage st
    JOIN collections c ON c.slug = st.collection_slug
    WHERE st.applied_at IS NULL
      AND EXISTS (SELECT 1 FROM wallet_moments_cache w
                   WHERE w.wallet_address = st.wallet AND w.moment_id = st.nft_id AND w.collection_id = c.id)
      AND NOT EXISTS (SELECT 1 FROM moment_acquisitions ma
                       WHERE ma.nft_id = st.nft_id AND ma.wallet = st.wallet AND ma.collection_id = c.id)
      AND NOT EXISTS (SELECT 1 FROM sales s
                       WHERE s.collection_id = c.id AND s.nft_id = st.nft_id AND s.sold_at > st.arrived_at)
      AND NOT (st.collection_slug = 'disney_pinnacle'
               AND EXISTS (SELECT 1 FROM pinnacle_sales ps
                            WHERE ps.nft_id = st.nft_id AND ps.sold_at > st.arrived_at))
    ORDER BY st.collection_slug, st.wallet, st.nft_id
    LIMIT p_limit
  ), ins AS (
    INSERT INTO moment_acquisitions (nft_id, wallet, buy_price, acquired_date, acquired_type, transaction_hash,
      source, collection_id, acquisition_method, acquisition_confidence)
    SELECT c.nft_id, c.wallet, NULL, c.arrived_at, 1, c.arrival_tx,
           'chain_arrival_flow_dune_20261214', c.collection_id, 'unknown', 'verified'
    FROM cand c
    ON CONFLICT (nft_id, wallet, transaction_hash) DO NOTHING
    RETURNING nft_id, wallet, transaction_hash
  ), mark AS (
    UPDATE flow_arrival_stage st SET applied_at = now(), applied_result = 'arrival_insert'
    FROM ins i
    WHERE st.wallet = i.wallet AND st.nft_id = i.nft_id AND st.arrival_tx = i.transaction_hash
    RETURNING st.collection_slug
  )
  SELECT jsonb_build_object(
           'candidates', (SELECT count(*) FROM cand),
           'inserted', (SELECT count(*) FROM ins),
           'stage_marked', (SELECT count(*) FROM mark),
           'by_collection', (SELECT coalesce(jsonb_object_agg(collection_slug, n), '{}'::jsonb)
                               FROM (SELECT collection_slug, count(*) AS n FROM mark GROUP BY 1) x))
    INTO v_out;
  RETURN v_out;
END;
$fn$;

REVOKE ALL ON FUNCTION public.apply_flow_arrival_dates(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_flow_arrival_dates(integer) TO service_role;

COMMENT ON FUNCTION public.apply_flow_arrival_dates(integer) IS
  '#261: date-only moment_acquisitions rows (method unknown, no price) from flow_arrival_stage, for held items '
  'with no acquisition row and no sale after the arrival. Revert: delete source chain_arrival_flow_dune_20261214.';
