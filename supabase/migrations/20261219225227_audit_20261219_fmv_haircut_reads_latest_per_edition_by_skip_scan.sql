-- 2026-12-19 — the thin-sale haircut reads each edition's latest snapshot by an index skip scan, not a DISTINCT ON
-- over the collection's whole snapshot history.
--
-- Why: apply-fmv-haircut (2:35 PM PT daily) logged ok=false on 12-17 (Top Shot leg: upstream request timeout at 125 s)
-- and 12-19 (All Day leg: the same, after which the 150 s leg-start deadline skipped ufc_strike and nba_top_shot).
-- The function computes latest-per-edition twice (count, then UPDATE), and each pass streamed every snapshot row of
-- the collection: All Day 813,352 rows, 819k buffers (86k read from disk), 80 s for ONE pass (EXPLAIN ANALYZE, 12-19
-- 2:47 PM PT). The skip scan (one probe per distinct edition_id on (collection_id, edition_id, computed_at DESC), then
-- one LIMIT 1 probe each) reads 95k buffers in 2.2 s for the same 6,190 editions and 197 candidates.
-- Equivalence: the same set by construction (every distinct edition_id of the collection, its max-computed_at row);
-- dry runs of the old and new bodies agreed on candy_mlb 546/0, laliga_golazos 0/0, nfl_all_day 196/0, ufc_strike
-- 0/0 and nba_top_shot 141/0. The all-collections call (p_collection_id NULL) keeps the old DISTINCT ON branch.
-- Tie on computed_at: both forms pick an arbitrary row, as before.
-- Revert: re-apply the fmv_apply_thin_sale_haircut body from 20261212234232 (CREATE OR REPLACE).
-- anon-exec: not granted, unchanged — fmv_apply_thin_sale_haircut stays service_role-only (live proacl {postgres=X,service_role=X},
-- read 12-19 2:55 PM PT); CREATE OR REPLACE keeps a function ACL, so this snapshot migration does not touch it.

SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public.fmv_apply_thin_sale_haircut(p_collection_id uuid DEFAULT NULL::uuid, p_dry_run boolean DEFAULT false)
 RETURNS TABLE(rows_examined bigint, rows_haircut bigint, total_dollars_removed numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '300s'
AS $function$
DECLARE
  v_examined bigint := 0;
  v_haircut  bigint := 0;
  v_dollars  numeric := 0;
BEGIN
  -- 2026-12-19: per collection, latest-per-edition is a skip scan (one index probe per edition on
  -- (collection_id, edition_id, computed_at DESC)) plus one LIMIT 1 probe each, not a DISTINCT ON that streamed the
  -- collection's whole snapshot history: All Day 819k buffers / 80 s -> 95k / 2.2 s, the same 6,190 editions and
  -- 197 candidates. The all-collections call (p_collection_id NULL) keeps the DISTINCT ON; each branch is
  -- empty for the other's case.
  WITH RECURSIVE ed AS (
    (SELECT s.edition_id FROM fmv_snapshots s
      WHERE s.collection_id = p_collection_id
      ORDER BY s.edition_id LIMIT 1)
    UNION ALL
    SELECT (SELECT s.edition_id FROM fmv_snapshots s
             WHERE s.collection_id = p_collection_id AND s.edition_id > ed.edition_id
             ORDER BY s.edition_id LIMIT 1)
    FROM ed WHERE ed.edition_id IS NOT NULL
  ),
  latest AS (
    SELECT l.* FROM ed
    CROSS JOIN LATERAL (
      SELECT * FROM fmv_snapshots s
       WHERE s.collection_id = p_collection_id AND s.edition_id = ed.edition_id
       ORDER BY s.computed_at DESC LIMIT 1) l
    WHERE ed.edition_id IS NOT NULL
    UNION ALL
    SELECT a.* FROM (
      SELECT DISTINCT ON (edition_id) *
      FROM fmv_snapshots
      WHERE p_collection_id IS NULL
      ORDER BY edition_id, computed_at DESC) a
  ),
  candidates AS (
    SELECT
      l.id AS snapshot_id,
      l.edition_id,
      l.fmv_usd AS old_fmv,
      CASE
        -- 2026-11-27: Candy MLB is never cut — its sales clear AT or ABOVE the ask (60 d: cut rows 0.32x the sale, 0 % within ±25 %).
        WHEN l.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'::uuid THEN 1.00
        WHEN COALESCE(l.sales_count_30d, 0) >= 3 THEN 1.00
        WHEN COALESCE(l.sales_count_30d, 0) >= 1 THEN 0.85
        WHEN COALESCE(l.listing_count, 0)  >= 5 THEN 0.75
        WHEN COALESCE(l.listing_count, 0)  >= 2 THEN 0.65
        WHEN l.collection_id IN ('95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid, 'dee28451-5d62-409e-a1ad-a83f763ac070'::uuid)
         AND l.confidence = 'LOW'                      THEN 0.75  -- Top Shot (2026-10-23) and All Day (2026-11-04) LOW, depth unknown: 0.75
        ELSE 0.55
      END AS haircut,
      -- 2026-11-04: Top Shot only — the best OPEN, unexpired edition-level offer; the cut never goes under it
      -- (bounded at 3x the cut price, the same bound as fmv_snapshots_floor_topshot_at_best_offer).
      CASE WHEN l.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid THEN (
        SELECT max(o.offer_amount_usd) FROM public.offers o
         WHERE o.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid
           AND o.edition_id = l.edition_id
           AND o.status = 'open'
           AND o.offer_type = 'edition'
           AND (o.expires_at IS NULL OR o.expires_at > now()))
      -- 2026-11-22: NFL All Day reads the SAME best open offer its BEFORE UPDATE trigger
      -- (fmv_snapshots_floor_allday_at_best_offer) holds a cut at, so `changed` is what actually lands.
      WHEN l.collection_id = 'dee28451-5d62-409e-a1ad-a83f763ac070'::uuid THEN (
        SELECT max(o.amount) FROM public.editions e
          JOIN public.allday_open_offers o ON o.edition_id = e.external_id
         WHERE e.id = l.edition_id
           AND e.collection_id = 'dee28451-5d62-409e-a1ad-a83f763ac070'::uuid) END AS bid
    FROM latest l
    WHERE l.fmv_usd IS NOT NULL
      AND l.floor_price_usd IS NOT NULL
      AND COALESCE(l.sales_count_30d, 0) <= 2
      AND ABS(l.fmv_usd - l.floor_price_usd) < 0.01
      -- 2026-12-12: an offer-pulled price (_bidpull) is never cut: it was already moved by the offer step, and since
      -- 12-12 that step can floor it AT the lowest recent sale, which equals floor_price_usd by construction.
      AND COALESCE(l.algo_version, '') !~ '_bidpull'
      AND l.confidence IN ('LOW','ASK_ONLY')
  ),
  cut AS (
    SELECT c.*, ROUND(c.old_fmv * c.haircut, 2) AS cut_fmv FROM candidates c WHERE c.haircut < 1.0
  ),
  to_apply AS (
    SELECT x.*,
      (x.bid IS NOT NULL AND x.bid > x.cut_fmv AND x.bid <= 3 * x.cut_fmv) AS floored,
      CASE WHEN x.bid IS NOT NULL AND x.bid > x.cut_fmv AND x.bid <= 3 * x.cut_fmv
           THEN ROUND(LEAST(x.bid, x.old_fmv), 2) ELSE x.cut_fmv END AS new_fmv
    FROM cut x
  ),
  changed AS (SELECT * FROM to_apply WHERE new_fmv < old_fmv)
  SELECT
    (SELECT COUNT(*) FROM candidates),
    (SELECT COUNT(*) FROM changed),
    (SELECT COALESCE(SUM(old_fmv - new_fmv), 0) FROM changed)
  INTO v_examined, v_haircut, v_dollars;

  IF NOT p_dry_run THEN
    -- in-place UPDATE of the latest snapshot (floor_price stays as-is for transparency); the rows and the
    -- prices are the ones counted above, recomputed in the same shape.
  -- 2026-12-19: the same latest-per-edition read as the count above (see the note there).
  WITH RECURSIVE ed AS (
    (SELECT s.edition_id FROM fmv_snapshots s
      WHERE s.collection_id = p_collection_id
      ORDER BY s.edition_id LIMIT 1)
    UNION ALL
    SELECT (SELECT s.edition_id FROM fmv_snapshots s
             WHERE s.collection_id = p_collection_id AND s.edition_id > ed.edition_id
             ORDER BY s.edition_id LIMIT 1)
    FROM ed WHERE ed.edition_id IS NOT NULL
  ),
  latest AS (
    SELECT l.* FROM ed
    CROSS JOIN LATERAL (
      SELECT * FROM fmv_snapshots s
       WHERE s.collection_id = p_collection_id AND s.edition_id = ed.edition_id
       ORDER BY s.computed_at DESC LIMIT 1) l
    WHERE ed.edition_id IS NOT NULL
    UNION ALL
    SELECT a.* FROM (
      SELECT DISTINCT ON (edition_id) *
      FROM fmv_snapshots
      WHERE p_collection_id IS NULL
      ORDER BY edition_id, computed_at DESC) a
  ),
  candidates AS (
    SELECT
      l.id AS snapshot_id,
      l.edition_id,
      l.fmv_usd AS old_fmv,
      CASE
        -- 2026-11-27: Candy MLB is never cut — its sales clear AT or ABOVE the ask (60 d: cut rows 0.32x the sale, 0 % within ±25 %).
        WHEN l.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'::uuid THEN 1.00
        WHEN COALESCE(l.sales_count_30d, 0) >= 3 THEN 1.00
        WHEN COALESCE(l.sales_count_30d, 0) >= 1 THEN 0.85
        WHEN COALESCE(l.listing_count, 0)  >= 5 THEN 0.75
        WHEN COALESCE(l.listing_count, 0)  >= 2 THEN 0.65
        WHEN l.collection_id IN ('95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid, 'dee28451-5d62-409e-a1ad-a83f763ac070'::uuid)
         AND l.confidence = 'LOW'                      THEN 0.75  -- Top Shot (2026-10-23) and All Day (2026-11-04) LOW, depth unknown: 0.75
        ELSE 0.55
      END AS haircut,
      -- 2026-11-04: Top Shot only — the best OPEN, unexpired edition-level offer; the cut never goes under it
      -- (bounded at 3x the cut price, the same bound as fmv_snapshots_floor_topshot_at_best_offer).
      CASE WHEN l.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid THEN (
        SELECT max(o.offer_amount_usd) FROM public.offers o
         WHERE o.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid
           AND o.edition_id = l.edition_id
           AND o.status = 'open'
           AND o.offer_type = 'edition'
           AND (o.expires_at IS NULL OR o.expires_at > now()))
      -- 2026-11-22: NFL All Day reads the SAME best open offer its BEFORE UPDATE trigger
      -- (fmv_snapshots_floor_allday_at_best_offer) holds a cut at, so `changed` is what actually lands.
      WHEN l.collection_id = 'dee28451-5d62-409e-a1ad-a83f763ac070'::uuid THEN (
        SELECT max(o.amount) FROM public.editions e
          JOIN public.allday_open_offers o ON o.edition_id = e.external_id
         WHERE e.id = l.edition_id
           AND e.collection_id = 'dee28451-5d62-409e-a1ad-a83f763ac070'::uuid) END AS bid
    FROM latest l
    WHERE l.fmv_usd IS NOT NULL
      AND l.floor_price_usd IS NOT NULL
      AND COALESCE(l.sales_count_30d, 0) <= 2
      AND ABS(l.fmv_usd - l.floor_price_usd) < 0.01
      -- 2026-12-12: an offer-pulled price (_bidpull) is never cut: it was already moved by the offer step, and since
      -- 12-12 that step can floor it AT the lowest recent sale, which equals floor_price_usd by construction.
      AND COALESCE(l.algo_version, '') !~ '_bidpull'
      AND l.confidence IN ('LOW','ASK_ONLY')
  ),
  cut AS (
    SELECT c.*, ROUND(c.old_fmv * c.haircut, 2) AS cut_fmv FROM candidates c WHERE c.haircut < 1.0
  ),
  to_apply AS (
    SELECT x.*,
      (x.bid IS NOT NULL AND x.bid > x.cut_fmv AND x.bid <= 3 * x.cut_fmv) AS floored,
      CASE WHEN x.bid IS NOT NULL AND x.bid > x.cut_fmv AND x.bid <= 3 * x.cut_fmv
           THEN ROUND(LEAST(x.bid, x.old_fmv), 2) ELSE x.cut_fmv END AS new_fmv
    FROM cut x
  ),
  changed AS (SELECT * FROM to_apply WHERE new_fmv < old_fmv)
    UPDATE fmv_snapshots fs
    SET fmv_usd = ch.new_fmv,
        algo_version = fs.algo_version || '_haircut' || CASE WHEN ch.floored THEN '_bidfloor' ELSE '' END
    FROM changed ch
    WHERE fs.id = ch.snapshot_id;
  END IF;

  RETURN QUERY SELECT v_examined, v_haircut, v_dollars;
END;
$function$;
