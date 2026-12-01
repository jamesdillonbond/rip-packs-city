-- audit_20261130_repair_2_topshot_parallels_proven_on_topshot_and_unprice_124_4360_16
-- 2026-11-30 (~7:15 PM PT). Last two of the #264 wrong-base Moments, proven on Top Shot's own Moment pages
-- (nbatopshot.com/moment/<id>, read in Trevor's Chrome; no holder we could read on chain):
--   50633316 → 218:7592::16 (page: Cade Cunningham, Base Set (Series 2025-26), #33/99; table base 124:4360)
--   44802657 → 124:4360::1  (page: Cade Cunningham, Base Set (Series 2023-24), #98/500; table base 51:1885)
-- Same writes and audit shape as 20261201022856 / 20261201025329, src='repair_20261130c_<table>'.
-- Then 124:4360::16 (phantom: its 3 queue rows are now all on 218:7592::16) holds 0 sales / moments /
-- queue / cache rows and stops publishing its STALE $9: one NO_DATA fmv_snapshots row
-- (algo 'repair-20261130-phantom', as 20261201031147). Run refresh_edition_fmv_current() after.
-- NOT touched: 39192471 (26:690::3) — Top Shot answers "Moment not found" (likely burned); unproven.
-- Revert: per table from audit_20260704_subedition_split_remap src LIKE 'repair_20261130c_%' (statements in
--   20261201022856's header); DELETE FROM fmv_snapshots WHERE algo_version='repair-20261130-phantom'
--   AND edition_id=(SELECT id FROM editions WHERE external_id='124:4360::16' AND collection_id='95f28a17-224a-4025-96ad-adf8a4c63bfd').

SET LOCAL lock_timeout = '3s';

CREATE TEMP TABLE _fix(nft text PRIMARY KEY, truth text) ON COMMIT DROP;
INSERT INTO _fix VALUES ('50633316','218:7592::16'),('44802657','124:4360::1');

CREATE TEMP TABLE _fixe ON COMMIT DROP AS
SELECT f.nft, f.truth, split_part(f.truth,'::',1) AS base, te.id AS te_id, te.name AS te_name,
       te.circulation_count AS te_circ, efc.fmv_usd AS te_fmv, efc.confidence AS te_conf
FROM _fix f
JOIN editions te ON te.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd' AND te.external_id = f.truth
LEFT JOIN edition_fmv_current efc ON efc.edition_id = te.id;

DO $$ BEGIN
  IF (SELECT count(*) FROM _fixe) <> 2 THEN RAISE EXCEPTION 'expected 2 resolvable fixes, got %', (SELECT count(*) FROM _fixe); END IF;
END $$;

-- 1. the queue table's base
INSERT INTO audit_20260704_subedition_split_remap (src, nft_id, old_edition, new_edition, row_ref)
SELECT 'repair_20261130c_sub', t.nft_id, t.base_external_id, x.base, NULL
FROM topshot_moment_subeditions t JOIN _fixe x ON x.nft = t.nft_id
WHERE t.base_external_id IS DISTINCT FROM x.base;
UPDATE topshot_moment_subeditions t SET base_external_id = x.base
FROM _fixe x WHERE x.nft = t.nft_id AND t.base_external_id IS DISTINCT FROM x.base;

-- 2. wallet cache rows (edition-derived columns follow the true edition)
INSERT INTO audit_20260704_subedition_split_remap (src, nft_id, old_edition, new_edition, row_ref)
SELECT 'repair_20261130c_wmc', w.moment_id, w.edition_key, x.truth, w.wallet_address
FROM wallet_moments_cache w JOIN _fixe x ON x.nft = w.moment_id
WHERE w.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd' AND w.edition_key IS DISTINCT FROM x.truth;
UPDATE wallet_moments_cache w SET
  edition_key    = x.truth,
  mint_count     = COALESCE(x.te_circ, w.mint_count),
  edition_name   = COALESCE(x.te_name, w.edition_name),
  fmv_usd        = x.te_fmv,
  fmv_confidence = x.te_conf
FROM _fixe x
WHERE x.nft = w.moment_id AND w.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
  AND w.edition_key IS DISTINCT FROM x.truth;

-- 3. sales
INSERT INTO audit_20260704_subedition_split_remap (src, nft_id, old_edition, new_edition, row_ref)
SELECT 'repair_20261130c_sales', s.nft_id, s.edition_id::text, x.te_id::text, s.id::text
FROM sales s JOIN _fixe x ON x.nft = s.nft_id
WHERE s.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd' AND s.edition_id IS DISTINCT FROM x.te_id;
UPDATE sales s SET edition_id = x.te_id
FROM _fixe x
WHERE x.nft = s.nft_id AND s.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd' AND s.edition_id IS DISTINCT FROM x.te_id;

-- 4. moments
INSERT INTO audit_20260704_subedition_split_remap (src, nft_id, old_edition, new_edition, row_ref)
SELECT 'repair_20261130c_moments', m.nft_id, m.edition_id::text, x.te_id::text, m.nft_id
FROM moments m JOIN _fixe x ON x.nft = m.nft_id
WHERE m.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd' AND m.edition_id IS DISTINCT FROM x.te_id;
UPDATE moments m SET edition_id = x.te_id, updated_at = now()
FROM _fixe x
WHERE x.nft = m.nft_id AND m.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd' AND m.edition_id IS DISTINCT FROM x.te_id;

INSERT INTO public.fmv_snapshots (edition_id, collection_id, collection, fmv_usd, confidence, algo_version,
                                  sales_count_7d, sales_count_30d, computed_at)
SELECT e.id, e.collection_id, 'nba_top_shot', NULL, 'NO_DATA', 'repair-20261130-phantom', 0, 0, now()
FROM public.editions e
WHERE e.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd' AND e.external_id = '124:4360::16'
  AND NOT EXISTS (SELECT 1 FROM public.sales s WHERE s.edition_id = e.id)
  AND NOT EXISTS (SELECT 1 FROM public.moments m WHERE m.edition_id = e.id)
  AND NOT EXISTS (SELECT 1 FROM public.topshot_moment_subeditions t
                   WHERE t.base_external_id = '124:4360' AND t.subedition_id = 16)
  AND NOT EXISTS (SELECT 1 FROM public.wallet_moments_cache w
                   WHERE w.collection_id = e.collection_id AND w.edition_key = e.external_id);
