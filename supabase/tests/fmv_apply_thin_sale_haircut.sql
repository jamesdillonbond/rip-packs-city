-- DB invariant: public.fmv_apply_thin_sale_haircut(uuid,boolean) — an FMV-INTEGRITY
-- writer. For the LATEST snapshot per edition it haircuts fmv_usd on thin-liquidity
-- editions where FMV has collapsed onto the ask floor (fmv ~= floor within $0.01,
-- sales_count_30d <= 2, confidence LOW/ASK_ONLY) — the "an ask masquerading as a
-- sale-backed price" class. Pinned: the candidate gate (all four exclusions), the
-- liquidity-depth multiplier ladder (0.85/0.75/0.65/0.55 — and, since 2026-10-23, 0.75 for a
-- Top Shot LOW row whose depth is unknown, because `listing_count` is NULL on every haircut row
-- and the 0.55 cut backtested worst in both 30-day halves; other collections and ASK_ONLY keep
-- 0.55), latest-per-edition
-- selection, the collection scope, the dollars-removed accounting, the
-- algo_version '..._haircut' stamp, and above all the DRY-RUN contract (computes
-- the same counts but writes NOTHING — the operator preview).
--
-- The function DDL below is a VERBATIM copy of the committed migration
-- (supabase/migrations/20270101200039_audit_20270101_fmv_haircut_lists_editions_from_the_catalog.sql — the edition list comes from `editions`
-- instead of stepping through fmv_snapshots (planned on an index without the collection, a step walked every collection's history:
-- Top Shot over 125 s on 01-01); before that 20261219225227_audit_20261219_fmv_haircut_reads_latest_per_edition_by_skip_scan.sql — latest-per-edition
-- read by an index skip scan, not a DISTINCT ON over the collection's history (All Day 80 s -> 2.2 s per pass); before that
-- 20261212234232_audit_20261212_fmv_haircut_skips_offer_pulled_prices.sql — an offer-pulled (_bidpull)
-- price is never cut (the 12-12 recent-sale floor sets it AT the lowest recent sale, which the haircut gate read as
-- "an ask masquerading as a sale"); before that 20261128045155_audit_20261127_candy_fmv_haircut_exempt.sql — Candy MLB is never cut (its sales clear at or
-- above the ask); before that 20261122214417_audit_20261122_allday_haircut_stops_recutting_rows_its_bid_floor_holds.sql — All Day reads the bid its trigger holds a cut at, so a held row is not
-- re-cut; before that 20261105050000_audit_20261104_allday_low_haircut_075.sql — All Day LOW unknown depth 0.75 too; before that
-- 20261105044500_audit_20261104_fmv_haircut_stops_at_the_live_bid.sql — both writers, the Top
-- Shot cut stops at the best open edition offer; before that 20261023235545_audit_20261023_fmv_haircut_topshot_low_unknown_depth_is_075_not_055.sql;
-- previously 20260801230600_audit_20260801_snapshot_fmv_apply_thin_sale_haircut.sql);
-- __tests__/db-invariants-drift-guard.test.ts fails CI if this copy drifts, and the
-- md5 of pg_get_functiondef was confirmed byte-identical to LIVE prod on 2026-08-01
-- (67d33fe865c082fc6ca1b74a7a3dac14).
--
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE TABLE fmv_snapshots (
  id             bigint GENERATED ALWAYS AS IDENTITY,
  edition_id     uuid,
  collection_id  uuid,
  fmv_usd        numeric,
  floor_price_usd numeric,
  sales_count_30d int,
  listing_count  int,
  confidence     text,
  computed_at    timestamptz,
  algo_version   text
);
-- The haircut's Top Shot bid read (2026-11-04): only the columns it uses.
CREATE TABLE offers (
  collection_id uuid, edition_id uuid, offer_amount_usd numeric, status text, offer_type text, expires_at timestamptz);
-- The haircut's All Day bid read (2026-11-22): the same source its BEFORE UPDATE trigger reads.
CREATE TABLE editions (id uuid, collection_id uuid, external_id text);
CREATE TABLE allday_open_offers (offer_id text, edition_id text, amount numeric);

-- >>> BEGIN verbatim fmv_apply_thin_sale_haircut (keep byte-identical to the migration) >>>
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
  -- Per collection, latest-per-edition is one LIMIT 1 probe for each edition in the catalog. The all-collections call
  -- (p_collection_id NULL) keeps the DISTINCT ON; each branch is empty for the other's case.
  -- 2027-01-01: the edition list comes from `editions`, not from stepping through fmv_snapshots one edition at a time.
  -- Each step could be planned on an index with no collection in it, and then walked every other collection's history.
  WITH ed AS (
    SELECT e.id AS edition_id FROM editions e WHERE e.collection_id = p_collection_id
  ),
  latest AS (
    SELECT l.* FROM ed
    CROSS JOIN LATERAL (
      SELECT * FROM fmv_snapshots s
       WHERE s.collection_id = p_collection_id AND s.edition_id = ed.edition_id
       ORDER BY s.computed_at DESC LIMIT 1) l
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
  -- The same latest-per-edition read as the count above (see the note there).
  WITH ed AS (
    SELECT e.id AS edition_id FROM editions e WHERE e.collection_id = p_collection_id
  ),
  latest AS (
    SELECT l.* FROM ed
    CROSS JOIN LATERAL (
      SELECT * FROM fmv_snapshots s
       WHERE s.collection_id = p_collection_id AND s.edition_id = ed.edition_id
       ORDER BY s.computed_at DESC LIMIT 1) l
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
-- <<< END verbatim fmv_apply_thin_sale_haircut <<<

-- >>> BEGIN verbatim fmv_apply_thin_sale_haircut_for_editions (keep byte-identical to the migration) >>>
CREATE OR REPLACE FUNCTION public.fmv_apply_thin_sale_haircut_for_editions(p_edition_ids uuid[], p_dry_run boolean DEFAULT false)
 RETURNS TABLE(rows_examined bigint, rows_haircut bigint, dollars_removed numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET statement_timeout TO '110s'
AS $function$
DECLARE
  v_examined bigint := 0;
  v_haircut  bigint := 0;
  v_dollars  numeric := 0;
BEGIN
  IF p_edition_ids IS NULL OR cardinality(p_edition_ids) = 0 THEN
    RETURN QUERY SELECT 0::bigint, 0::bigint, 0::numeric;
    RETURN;
  END IF;

  WITH ids AS (SELECT DISTINCT u.id FROM unnest(p_edition_ids) AS u(id)),
  latest AS (
    SELECT lf.*
    FROM ids
    JOIN LATERAL (
      SELECT fs.* FROM fmv_snapshots fs
      WHERE fs.edition_id = ids.id
      ORDER BY fs.computed_at DESC
      LIMIT 1
    ) lf ON true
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
  WITH ids AS (SELECT DISTINCT u.id FROM unnest(p_edition_ids) AS u(id)),
  latest AS (
    SELECT lf.*
    FROM ids
    JOIN LATERAL (
      SELECT fs.* FROM fmv_snapshots fs
      WHERE fs.edition_id = ids.id
      ORDER BY fs.computed_at DESC
      LIMIT 1
    ) lf ON true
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
-- <<< END verbatim fmv_apply_thin_sale_haircut_for_editions <<<

-- Collections: C = target, D = bystander. Editions e1..e9.
INSERT INTO fmv_snapshots (edition_id, collection_id, fmv_usd, floor_price_usd, sales_count_30d, listing_count, confidence, computed_at, algo_version) VALUES
  ('00000000-0000-0000-0000-0000000000e1','00000000-0000-0000-0000-00000000cccc', 100,100, 0,0,'LOW',     now(), 'v1'),  -- 0.55 -> 55, -45
  ('00000000-0000-0000-0000-0000000000e2','00000000-0000-0000-0000-00000000cccc', 100,100, 2,0,'ASK_ONLY', now(), 'v1'),  -- sale present -> 0.85 -> 85, -15
  ('00000000-0000-0000-0000-0000000000e3','00000000-0000-0000-0000-00000000cccc', 100,100, 0,5,'LOW',     now(), 'v1'),  -- 5 sellers -> 0.75 -> 75, -25
  ('00000000-0000-0000-0000-0000000000e4','00000000-0000-0000-0000-00000000cccc', 100,100, 0,3,'LOW',     now(), 'v1'),  -- 2-4 sellers -> 0.65 -> 65, -35
  ('00000000-0000-0000-0000-0000000000e5','00000000-0000-0000-0000-00000000cccc', 100,100, 0,0,'HIGH',    now(), 'v1'),  -- excluded: not LOW/ASK_ONLY
  ('00000000-0000-0000-0000-0000000000e6','00000000-0000-0000-0000-00000000cccc', 100, 90, 0,0,'LOW',     now(), 'v1'),  -- excluded: fmv != floor
  ('00000000-0000-0000-0000-0000000000e7','00000000-0000-0000-0000-00000000cccc', 100,100, 3,0,'LOW',     now(), 'v1'),  -- excluded: sales > 2
  ('00000000-0000-0000-0000-0000000000e8','00000000-0000-0000-0000-00000000cccc', 100,100, 0,0,'LOW',     now() - interval '2 days', 'v1'),  -- OLDER qualifying
  ('00000000-0000-0000-0000-0000000000e8','00000000-0000-0000-0000-00000000cccc', 100,100, 0,0,'HIGH',    now(), 'v1'),  -- NEWER, not qualifying -> latest wins -> excluded
  ('00000000-0000-0000-0000-0000000000e9','00000000-0000-0000-0000-00000000dddd', 100,100, 0,0,'LOW',     now(), 'v1'),  -- qualifies but OTHER collection
  -- Top Shot (the real collection uuid, 2026-10-23): LOW with unknown depth takes 0.75; ASK_ONLY still 0.55.
  ('00000000-0000-0000-0000-0000000000f1','95f28a17-224a-4025-96ad-adf8a4c63bfd', 100,100, 0,NULL,'LOW',     now(), 'v1'),  -- TS LOW, depth NULL -> 0.75 -> 75, -25
  ('00000000-0000-0000-0000-0000000000f2','95f28a17-224a-4025-96ad-adf8a4c63bfd', 100,100, 0,NULL,'ASK_ONLY', now(), 'v1'),  -- TS ASK_ONLY, depth NULL -> 0.55 -> 55, -45
  ('00000000-0000-0000-0000-0000000000f3','95f28a17-224a-4025-96ad-adf8a4c63bfd', 100,100, 1,NULL,'LOW',     now(), 'v1');  -- TS LOW with a sale -> 0.85 -> 85, -15 (the sale arm wins)
INSERT INTO editions SELECT DISTINCT f.edition_id, f.collection_id, NULL::text FROM fmv_snapshots f WHERE NOT EXISTS (SELECT 1 FROM editions e WHERE e.id = f.edition_id);

-- A catalog edition with no snapshot yet adds nothing (2027-01-01: the edition list is the catalog, not the history).
INSERT INTO editions VALUES ('00000000-0000-0000-0000-0000000000ee','00000000-0000-0000-0000-00000000cccc', NULL);

-- 1) DRY RUN over collection C: examines 4, haircuts 4, removes $120 — and writes NOTHING.
SELECT _assert_eq((SELECT rows_examined::text  FROM fmv_apply_thin_sale_haircut('00000000-0000-0000-0000-00000000cccc'::uuid, true)), '4', 'dry-run examines the 4 qualifying editions');
SELECT _assert_eq((SELECT rows_haircut::text   FROM fmv_apply_thin_sale_haircut('00000000-0000-0000-0000-00000000cccc'::uuid, true)), '4', 'dry-run counts 4 haircuts');
SELECT _assert((SELECT total_dollars_removed FROM fmv_apply_thin_sale_haircut('00000000-0000-0000-0000-00000000cccc'::uuid, true)) = 120, 'dry-run totals $120 removed');
-- A collection call reads one latest row per catalog edition; the NULL call keeps the DISTINCT ON branch.
-- Each branch must stay empty for the other's case: NULL sees every collection (4 C + 1 D + 3 Top Shot), not 0 and not 16.
SELECT _assert_eq((SELECT rows_examined::text FROM fmv_apply_thin_sale_haircut(NULL::uuid, true)), '8', 'dry-run with a NULL collection examines all 8 qualifying editions across collections');
SELECT _assert_eq((SELECT rows_examined::text FROM fmv_apply_thin_sale_haircut('00000000-0000-0000-0000-00000000dddd'::uuid, true)), '1', 'collection D alone: its 1 edition, none of C');
SELECT _assert_eq((SELECT sum(fmv_usd)::text FROM fmv_snapshots WHERE collection_id='00000000-0000-0000-0000-00000000cccc'), '900', 'dry-run wrote NOTHING (9 C-rows x 100 = 900)');

-- 2) LIVE over collection C (call ONCE, capture the return).
CREATE TEMP TABLE live_r AS SELECT * FROM fmv_apply_thin_sale_haircut('00000000-0000-0000-0000-00000000cccc'::uuid, false);
SELECT _assert_eq((SELECT rows_haircut::text FROM live_r), '4', 'live run reports 4 haircuts');
SELECT _assert((SELECT total_dollars_removed FROM live_r) = 120, 'live run reports $120 removed');
-- each multiplier applied exactly + algo_version stamped
SELECT _assert((SELECT fmv_usd FROM fmv_snapshots WHERE edition_id='00000000-0000-0000-0000-0000000000e1') = 55, 'e1 0.55 haircut');
SELECT _assert((SELECT fmv_usd FROM fmv_snapshots WHERE edition_id='00000000-0000-0000-0000-0000000000e2') = 85, 'e2 0.85 haircut (a sale present)');
SELECT _assert((SELECT fmv_usd FROM fmv_snapshots WHERE edition_id='00000000-0000-0000-0000-0000000000e3') = 75, 'e3 0.75 haircut (5 sellers)');
SELECT _assert((SELECT fmv_usd FROM fmv_snapshots WHERE edition_id='00000000-0000-0000-0000-0000000000e4') = 65, 'e4 0.65 haircut (few sellers)');
SELECT _assert_eq((SELECT algo_version FROM fmv_snapshots WHERE edition_id='00000000-0000-0000-0000-0000000000e1'), 'v1_haircut', 'haircut stamps algo_version');
-- non-qualifying rows untouched
SELECT _assert((SELECT fmv_usd FROM fmv_snapshots WHERE edition_id='00000000-0000-0000-0000-0000000000e5') = 100, 'HIGH confidence untouched');
SELECT _assert((SELECT fmv_usd FROM fmv_snapshots WHERE edition_id='00000000-0000-0000-0000-0000000000e6') = 100, 'fmv!=floor untouched');
SELECT _assert((SELECT fmv_usd FROM fmv_snapshots WHERE edition_id='00000000-0000-0000-0000-0000000000e7') = 100, 'sales>2 untouched');
-- latest-per-edition: e8 newest is HIGH -> whole edition skipped; the older qualifying snapshot is NOT haircut.
SELECT _assert_eq((SELECT count(*)::text FROM fmv_snapshots WHERE edition_id='00000000-0000-0000-0000-0000000000e8' AND fmv_usd = 100), '2', 'e8 both snapshots untouched (latest HIGH shadows the older qualifying one)');
-- collection scope: the C-run must not touch collection D's qualifying edition.
SELECT _assert((SELECT fmv_usd FROM fmv_snapshots WHERE edition_id='00000000-0000-0000-0000-0000000000e9') = 100, 'collection-scoped run leaves other collections untouched');

-- 3) TOP SHOT (2026-10-23): a LOW row with unknown depth takes 0.75, not the 0.55 "unknown" default;
--    ASK_ONLY and the sale arm are unchanged. Collection C's e1 (0.55 above) is the other-collection control.
SELECT _assert_eq((SELECT rows_haircut::text FROM fmv_apply_thin_sale_haircut('95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid, true)), '3', 'TS dry-run counts 3 haircuts');
SELECT _assert((SELECT total_dollars_removed FROM fmv_apply_thin_sale_haircut('95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid, true)) = 85, 'TS dry-run totals $85 removed (25 + 45 + 15)');
SELECT _assert_eq((SELECT sum(fmv_usd)::text FROM fmv_snapshots WHERE collection_id='95f28a17-224a-4025-96ad-adf8a4c63bfd'), '300', 'TS dry-run wrote NOTHING');
CREATE TEMP TABLE live_ts AS SELECT * FROM fmv_apply_thin_sale_haircut('95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid, false);
SELECT _assert((SELECT fmv_usd FROM fmv_snapshots WHERE edition_id='00000000-0000-0000-0000-0000000000f1') = 75, 'f1 Top Shot LOW with unknown depth takes 0.75 (2026-10-23)');
SELECT _assert((SELECT fmv_usd FROM fmv_snapshots WHERE edition_id='00000000-0000-0000-0000-0000000000f2') = 55, 'f2 Top Shot ASK_ONLY keeps 0.55');
SELECT _assert((SELECT fmv_usd FROM fmv_snapshots WHERE edition_id='00000000-0000-0000-0000-0000000000f3') = 85, 'f3 Top Shot LOW with a sale keeps 0.85');
SELECT _assert((SELECT total_dollars_removed FROM live_ts) = 85, 'TS live run reports $85 removed');
SELECT _assert((SELECT fmv_usd FROM fmv_snapshots WHERE edition_id='00000000-0000-0000-0000-0000000000e1') = 55, 'e1 (another collection, LOW, unknown depth) still 0.55 — the 0.75 arm is Top Shot only');

-- 2026-11-04: a Top Shot cut STOPS at the best open edition offer (<= 3x the cut), never raising the price.
--   a1 LOW 10.00 -> cut 7.50, open offer 9.00              -> 9.00, …_haircut_bidfloor
--   a2 LOW 10.00 -> cut 7.50, offer 12.00 (above the price) -> LEAST(bid, price) = 10.00 = unchanged -> NOT counted / stamped
--   a3 LOW 10.00 -> cut 7.50, offer 30.00 (> 3x the cut)    -> ignored, 7.50 …_haircut
--   a4 LOW 10.00 -> cut 7.50, offer 9.00 but CANCELLED      -> ignored, 7.50
--   a5 LOW 10.00 -> cut 7.50, offer 9.00 but EXPIRED        -> ignored, 7.50
--   a6 LOW 10.00 -> cut 7.50, a SERIAL offer 9.00           -> ignored, 7.50
--   a7 OTHER collection, 0.55 cut 5.50, open offer 9.00     -> the floor is Top Shot only: 5.50
--   a8 LOW 10.00 -> cut 7.50, offer 7.00 (under the cut)    -> 7.50
-- The twin (_for_editions) runs first on fresh editions b1..b3 mirroring a1 / a2 / a3 (the a* rows are a1..a8).
DELETE FROM fmv_snapshots;
INSERT INTO fmv_snapshots (edition_id, collection_id, fmv_usd, floor_price_usd, sales_count_30d, listing_count, confidence, computed_at, algo_version) VALUES
  ('00000000-0000-0000-0000-0000000000a1','95f28a17-224a-4025-96ad-adf8a4c63bfd', 10,10, 0,NULL,'LOW', now(), 'v2'),
  ('00000000-0000-0000-0000-0000000000a2','95f28a17-224a-4025-96ad-adf8a4c63bfd', 10,10, 0,NULL,'LOW', now(), 'v2'),
  ('00000000-0000-0000-0000-0000000000a3','95f28a17-224a-4025-96ad-adf8a4c63bfd', 10,10, 0,NULL,'LOW', now(), 'v2'),
  ('00000000-0000-0000-0000-0000000000a4','95f28a17-224a-4025-96ad-adf8a4c63bfd', 10,10, 0,NULL,'LOW', now(), 'v2'),
  ('00000000-0000-0000-0000-0000000000a5','95f28a17-224a-4025-96ad-adf8a4c63bfd', 10,10, 0,NULL,'LOW', now(), 'v2'),
  ('00000000-0000-0000-0000-0000000000a6','95f28a17-224a-4025-96ad-adf8a4c63bfd', 10,10, 0,NULL,'LOW', now(), 'v2'),
  ('00000000-0000-0000-0000-0000000000a7','00000000-0000-0000-0000-00000000cccc', 10,10, 0,NULL,'LOW', now(), 'v2'),
  ('00000000-0000-0000-0000-0000000000a8','95f28a17-224a-4025-96ad-adf8a4c63bfd', 10,10, 0,NULL,'LOW', now(), 'v2'),
  ('00000000-0000-0000-0000-0000000000b1','95f28a17-224a-4025-96ad-adf8a4c63bfd', 10,10, 0,NULL,'LOW', now(), 'v2'),
  ('00000000-0000-0000-0000-0000000000b2','95f28a17-224a-4025-96ad-adf8a4c63bfd', 10,10, 0,NULL,'LOW', now(), 'v2'),
  ('00000000-0000-0000-0000-0000000000b3','95f28a17-224a-4025-96ad-adf8a4c63bfd', 10,10, 0,NULL,'LOW', now(), 'v2');
INSERT INTO editions SELECT DISTINCT f.edition_id, f.collection_id, NULL::text FROM fmv_snapshots f WHERE NOT EXISTS (SELECT 1 FROM editions e WHERE e.id = f.edition_id);
INSERT INTO offers VALUES
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd','00000000-0000-0000-0000-0000000000a1', 9,'open','edition',NULL),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd','00000000-0000-0000-0000-0000000000a1', 6,'open','edition',NULL),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd','00000000-0000-0000-0000-0000000000a2',12,'open','edition',NULL),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd','00000000-0000-0000-0000-0000000000a3',30,'open','edition',NULL),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd','00000000-0000-0000-0000-0000000000a4', 9,'cancelled','edition',NULL),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd','00000000-0000-0000-0000-0000000000a5', 9,'open','edition', now() - interval '1 hour'),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd','00000000-0000-0000-0000-0000000000a6', 9,'open','serial',NULL),
  ('00000000-0000-0000-0000-00000000cccc','00000000-0000-0000-0000-0000000000a7', 9,'open','edition',NULL),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd','00000000-0000-0000-0000-0000000000a8', 7,'open','edition',NULL),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd','00000000-0000-0000-0000-0000000000b1', 9,'open','edition', now() + interval '1 day'),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd','00000000-0000-0000-0000-0000000000b2',12,'open','edition',NULL),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd','00000000-0000-0000-0000-0000000000b3',30,'open','edition',NULL);

-- dry run over Top Shot (a1..a6, a8 — b* belong to the twin below and are Top Shot too, so they count here):
-- a-candidates 7 + b 3 = 10 examined; changed = all but a2/b2 (held at price) = 8; removed = 6 rows x 2.50 + a1 1.00 + b1 1.00 = 17.00
SELECT _assert_eq((SELECT rows_examined::text||'|'||rows_haircut||'|'||total_dollars_removed FROM fmv_apply_thin_sale_haircut('95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid, true)),
  '10|8|17.00', 'bid-aware dry run: examined, changed (held-at-price rows not counted), dollars');
SELECT _assert_eq((SELECT sum(fmv_usd)::text FROM fmv_snapshots), '110', 'dry run wrote nothing');

-- the twin over b1..b3 only
SELECT _assert_eq((SELECT rows_examined::text||'|'||rows_haircut||'|'||dollars_removed FROM fmv_apply_thin_sale_haircut_for_editions(
    ARRAY['00000000-0000-0000-0000-0000000000b1','00000000-0000-0000-0000-0000000000b2','00000000-0000-0000-0000-0000000000b3']::uuid[], false)),
  '3|2|3.50', 'twin: 3 examined, b2 held at price, removed 1.00 + 2.50');
SELECT _assert_eq((SELECT string_agg(right(edition_id::text,2)||'='||fmv_usd||'|'||algo_version, ' ' ORDER BY edition_id) FROM fmv_snapshots WHERE edition_id::text LIKE '%0000b_'),
  'b1=9.00|v2_haircut_bidfloor b2=10|v2 b3=7.50|v2_haircut', 'twin: stops at a live unexpired bid, never raises, ignores > 3x');

-- the daily writer over Top Shot (b* already handled; b2 still held, so it is examined but not changed)
SELECT _assert_eq((SELECT rows_haircut::text FROM fmv_apply_thin_sale_haircut('95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid, false)), '6',
  'daily writer changes a1, a3, a4, a5, a6, a8');
SELECT _assert_eq((SELECT string_agg(right(edition_id::text,2)||'='||fmv_usd||'|'||algo_version, ' ' ORDER BY edition_id) FROM fmv_snapshots WHERE edition_id::text LIKE '%0000a_'),
  'a1=9.00|v2_haircut_bidfloor a2=10|v2 a3=7.50|v2_haircut a4=7.50|v2_haircut a5=7.50|v2_haircut a6=7.50|v2_haircut a7=10|v2 a8=7.50|v2_haircut',
  'best open edition bid; above-price, >3x, cancelled, expired, serial and under-cut offers ignored; other collection untouched by a Top Shot run');
SELECT fmv_apply_thin_sale_haircut('00000000-0000-0000-0000-00000000cccc'::uuid, false);
SELECT _assert_eq((SELECT fmv_usd::text||'|'||algo_version FROM fmv_snapshots WHERE edition_id='00000000-0000-0000-0000-0000000000a7'),
  '5.50|v2_haircut', 'the bid stop is Top Shot only (a7: 0.55 cut under a 9.00 offer)');

-- 2026-11-04: an All Day LOW row with unknown depth takes 0.75 (as Top Shot); All Day ASK_ONLY keeps 0.55; no bid stop
-- for All Day (no edition offers there).
DELETE FROM fmv_snapshots; DELETE FROM offers; DELETE FROM editions;
INSERT INTO fmv_snapshots (edition_id, collection_id, fmv_usd, floor_price_usd, sales_count_30d, listing_count, confidence, computed_at, algo_version) VALUES
  ('00000000-0000-0000-0000-0000000000d1','dee28451-5d62-409e-a1ad-a83f763ac070', 100,100, 0,NULL,'LOW',      now(), 'ad'),
  ('00000000-0000-0000-0000-0000000000d2','dee28451-5d62-409e-a1ad-a83f763ac070', 100,100, 0,NULL,'ASK_ONLY', now(), 'ad'),
  ('00000000-0000-0000-0000-0000000000d3','dee28451-5d62-409e-a1ad-a83f763ac070', 100,100, 1,NULL,'LOW',      now(), 'ad');
INSERT INTO editions SELECT DISTINCT f.edition_id, f.collection_id, NULL::text FROM fmv_snapshots f WHERE NOT EXISTS (SELECT 1 FROM editions e WHERE e.id = f.edition_id);
INSERT INTO offers VALUES ('dee28451-5d62-409e-a1ad-a83f763ac070','00000000-0000-0000-0000-0000000000d1', 90,'open','edition',NULL);
SELECT fmv_apply_thin_sale_haircut('dee28451-5d62-409e-a1ad-a83f763ac070'::uuid, false);
SELECT _assert_eq((SELECT string_agg(right(edition_id::text,2)||'='||fmv_usd||'|'||algo_version, ' ' ORDER BY edition_id) FROM fmv_snapshots),
  'd1=75.00|ad_haircut d2=55.00|ad_haircut d3=85.00|ad_haircut', 'All Day LOW unknown depth 0.75 (no bid stop off Top Shot); ASK_ONLY 0.55; a sale 0.85');

-- 2026-11-22: All Day reads the best open allday_open_offers bid (via editions.external_id) — the source its BEFORE
-- UPDATE trigger holds a cut at — so a row the trigger would put back at its price is neither written nor counted
-- (it used to be "cut" on every run: 171 of 177 on 11-22, algo_version growing `_haircut_bidfloor` each pass).
--   g1 LOW 100 -> cut 75, bid 120 (>= price)        -> held: NOT written, NOT counted, algo unchanged
--   g2 LOW 100 -> cut 75, bid 90 (between)          -> 90.00 …_haircut_bidfloor
--   g3 LOW 100 -> cut 75, bid 300 (> 3x the cut)    -> ignored, 75 …_haircut
--   g4 LOW 100 -> cut 75, no bid; a Top Shot-style `offers` row 99 for it is IGNORED (wrong source)
--   g5 LOW 100 -> cut 75, bid 100 (= price)         -> held: NOT written
DELETE FROM fmv_snapshots; DELETE FROM offers; DELETE FROM editions;
INSERT INTO fmv_snapshots (edition_id, collection_id, fmv_usd, floor_price_usd, sales_count_30d, listing_count, confidence, computed_at, algo_version) VALUES
  ('00000000-0000-0000-0000-0000000000c1','dee28451-5d62-409e-a1ad-a83f763ac070', 100,100, 0,NULL,'LOW', now(), 'ad'),
  ('00000000-0000-0000-0000-0000000000c2','dee28451-5d62-409e-a1ad-a83f763ac070', 100,100, 0,NULL,'LOW', now(), 'ad'),
  ('00000000-0000-0000-0000-0000000000c3','dee28451-5d62-409e-a1ad-a83f763ac070', 100,100, 0,NULL,'LOW', now(), 'ad'),
  ('00000000-0000-0000-0000-0000000000c4','dee28451-5d62-409e-a1ad-a83f763ac070', 100,100, 0,NULL,'LOW', now(), 'ad'),
  ('00000000-0000-0000-0000-0000000000c5','dee28451-5d62-409e-a1ad-a83f763ac070', 100,100, 0,NULL,'LOW', now(), 'ad');
INSERT INTO editions VALUES
  ('00000000-0000-0000-0000-0000000000c1','dee28451-5d62-409e-a1ad-a83f763ac070','ad-1'),
  ('00000000-0000-0000-0000-0000000000c2','dee28451-5d62-409e-a1ad-a83f763ac070','ad-2'),
  ('00000000-0000-0000-0000-0000000000c3','dee28451-5d62-409e-a1ad-a83f763ac070','ad-3'),
  ('00000000-0000-0000-0000-0000000000c4','dee28451-5d62-409e-a1ad-a83f763ac070','ad-4'),
  ('00000000-0000-0000-0000-0000000000c5','dee28451-5d62-409e-a1ad-a83f763ac070','ad-5'),
  -- same external_id under ANOTHER collection: its offers must not leak in (the join is collection-scoped)
  ('00000000-0000-0000-0000-00000000ffff','95f28a17-224a-4025-96ad-adf8a4c63bfd','ad-3');
INSERT INTO allday_open_offers VALUES
  ('o1','ad-1',120), ('o1b','ad-1',50),
  ('o2','ad-2',90),
  ('o3','ad-3',300),
  ('o5','ad-5',100);
INSERT INTO offers VALUES ('dee28451-5d62-409e-a1ad-a83f763ac070','00000000-0000-0000-0000-0000000000c4', 99,'open','edition',NULL);
SELECT _assert_eq((SELECT rows_examined::text||'|'||rows_haircut||'|'||total_dollars_removed FROM fmv_apply_thin_sale_haircut('dee28451-5d62-409e-a1ad-a83f763ac070'::uuid, true)),
  '5|3|60.00', 'All Day dry run: 5 examined, g1/g5 held at price not counted; removed 10 + 25 + 25');
-- the twin over c1, c2 only
SELECT _assert_eq((SELECT rows_examined::text||'|'||rows_haircut||'|'||dollars_removed FROM fmv_apply_thin_sale_haircut_for_editions(
    ARRAY['00000000-0000-0000-0000-0000000000c1','00000000-0000-0000-0000-0000000000c2']::uuid[], false)),
  '2|1|10.00', 'All Day twin: c1 held at price (not written), c2 stops at the bid');
CREATE TEMP TABLE live_ad AS SELECT * FROM fmv_apply_thin_sale_haircut('dee28451-5d62-409e-a1ad-a83f763ac070'::uuid, false);
SELECT _assert_eq((SELECT rows_examined::text||'|'||rows_haircut||'|'||total_dollars_removed FROM live_ad), '4|2|50.00',
  'All Day live run: c2 is off its floor now (not a candidate); c3/c4 cut; held rows not counted');
SELECT _assert_eq((SELECT string_agg(right(edition_id::text,2)||'='||fmv_usd||'|'||algo_version, ' ' ORDER BY edition_id) FROM fmv_snapshots),
  'c1=100|ad c2=90.00|ad_haircut_bidfloor c3=75.00|ad_haircut c4=75.00|ad_haircut c5=100|ad',
  'All Day: held rows untouched (no suffix growth), stop at the bid, > 3x ignored, Top Shot offers table ignored');
-- a second live run changes nothing on the held rows (the loop this closes)
SELECT _assert_eq((SELECT rows_haircut::text FROM fmv_apply_thin_sale_haircut('dee28451-5d62-409e-a1ad-a83f763ac070'::uuid, false)), '0',
  'second All Day run: nothing re-cut');

-- 2026-11-27: Candy MLB is EXEMPT — counted as examined, never cut, in both writers. Its sales clear at or above the ask
-- (60 d: cut rows 0.32x the sale, 0 % within ±25 %), and its listing_count is NULL on every row, so it always took 0.55.
--   k1 Candy LOW, depth NULL      -> examined, not cut
--   k2 Candy ASK_ONLY, 5 sellers  -> examined, not cut
--   k3 Candy LOW with a sale      -> examined, not cut (the 0.85 sale arm does not reach Candy either)
--   k4 OTHER collection LOW, depth NULL -> still 0.55 (the exemption is Candy only)
DELETE FROM fmv_snapshots; DELETE FROM offers; DELETE FROM editions;
INSERT INTO fmv_snapshots (edition_id, collection_id, fmv_usd, floor_price_usd, sales_count_30d, listing_count, confidence, computed_at, algo_version) VALUES
  ('00000000-0000-0000-0000-0000000000a1','209ade70-32c5-4470-bc7c-4793d660f713', 100,100, 0,NULL,'LOW',      now(), 'cy'),
  ('00000000-0000-0000-0000-0000000000a2','209ade70-32c5-4470-bc7c-4793d660f713', 100,100, 0,5,   'ASK_ONLY', now(), 'cy'),
  ('00000000-0000-0000-0000-0000000000a3','209ade70-32c5-4470-bc7c-4793d660f713', 100,100, 1,NULL,'LOW',      now(), 'cy'),
  ('00000000-0000-0000-0000-0000000000a4','00000000-0000-0000-0000-00000000cccc', 100,100, 0,NULL,'LOW',      now(), 'cy');
INSERT INTO editions SELECT DISTINCT f.edition_id, f.collection_id, NULL::text FROM fmv_snapshots f WHERE NOT EXISTS (SELECT 1 FROM editions e WHERE e.id = f.edition_id);
SELECT _assert_eq((SELECT rows_examined::text||'|'||rows_haircut||'|'||total_dollars_removed FROM fmv_apply_thin_sale_haircut('209ade70-32c5-4470-bc7c-4793d660f713'::uuid, false)),
  '3|0|0', 'Candy: 3 examined, 0 cut, $0 removed');
SELECT _assert_eq((SELECT rows_examined::text||'|'||rows_haircut FROM fmv_apply_thin_sale_haircut_for_editions(
    ARRAY['00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-0000000000a2','00000000-0000-0000-0000-0000000000a3','00000000-0000-0000-0000-0000000000a4']::uuid[], false)),
  '4|1', 'twin: the three Candy rows are examined and not cut; the other collection is');
SELECT _assert_eq((SELECT string_agg(right(edition_id::text,2)||'='||fmv_usd||'|'||algo_version, ' ' ORDER BY edition_id) FROM fmv_snapshots),
  'a1=100|cy a2=100|cy a3=100|cy a4=55.00|cy_haircut', 'Candy prices and algo_version untouched by both writers; other collection still cut 0.55');

-- 2026-12-12: an offer-pulled price (_bidpull) is not a candidate in either writer — the recent-sale floor puts it AT the
-- lowest recent sale, so fmv = floor no longer means "an ask masquerading as a sale". b1 pulled -> untouched; b2 the
-- same row without the suffix -> still cut (Top Shot LOW, depth NULL -> 0.75).
DELETE FROM fmv_snapshots; DELETE FROM offers; DELETE FROM editions;
INSERT INTO fmv_snapshots (edition_id, collection_id, fmv_usd, floor_price_usd, sales_count_30d, listing_count, confidence, computed_at, algo_version) VALUES
  ('00000000-0000-0000-0000-0000000000b1','95f28a17-224a-4025-96ad-adf8a4c63bfd', 7,7, 0,NULL,'LOW', now(), '1.8.3_bidpull'),
  ('00000000-0000-0000-0000-0000000000b2','95f28a17-224a-4025-96ad-adf8a4c63bfd', 7,7, 0,NULL,'LOW', now(), '1.8.3');
INSERT INTO editions SELECT DISTINCT f.edition_id, f.collection_id, NULL::text FROM fmv_snapshots f WHERE NOT EXISTS (SELECT 1 FROM editions e WHERE e.id = f.edition_id);
SELECT _assert_eq((SELECT rows_examined::text||'|'||rows_haircut FROM fmv_apply_thin_sale_haircut('95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid, false)),
  '1|1', 'only the unpulled row is a candidate, and it is cut');
UPDATE fmv_snapshots SET fmv_usd = 7, algo_version = '1.8.3' WHERE edition_id = '00000000-0000-0000-0000-0000000000b2';
SELECT _assert_eq((SELECT rows_examined::text||'|'||rows_haircut FROM fmv_apply_thin_sale_haircut_for_editions(
    ARRAY['00000000-0000-0000-0000-0000000000b1','00000000-0000-0000-0000-0000000000b2']::uuid[], false)),
  '1|1', 'twin: the same');
SELECT _assert_eq((SELECT string_agg(right(edition_id::text,2)||'='||fmv_usd||'|'||algo_version, ' ' ORDER BY edition_id) FROM fmv_snapshots),
  'b1=7|1.8.3_bidpull b2=5.25|1.8.3_haircut', 'the pulled price and its algo_version are untouched');

SELECT '✓ fmv_apply_thin_sale_haircut invariants pass' AS result;
ROLLBACK;
