-- audit_20261130_repair_21_more_topshot_parallels_with_wrong_base
-- 2026-11-30 (~6:55 PM PT). Data repair, chain-verified, 21 more Top Shot Moments — same class as
-- 20261201022856 (topshot_moment_subeditions rows from the 2026-06/07 backfill with the right
-- subedition number on the WRONG base: the same player's Base Set from another series).
--
-- Found working known-issue #264 (editions whose on-chain parallel mint counter reads 0). For every
-- #264 edition with queue rows, each Moment was read at its last buyer's collection (sealed block,
-- wallet-search metadata script + TopShot.getMomentsSubedition). 21 of 23 are held there; all 21
-- carry the chain subedition we stored and a DIFFERENT set:play:
--    2 → 218:7592::16 (Cade Cunningham, table base 124:4360)
--    3 → 218:7615::16 (Paolo Banchero, 124:4905)
--    8 → 218:7589::16 (Brandon Williams, 171:6496)
--    1 → 218:7500::16 (Keyonte George, 171:7020)
--    1 → 90:3274::3   (Russell Westbrook, 26:1241)
--    1 → 90:3169::2   (Kawhi Leonard, 26:690)
--    5 → 90:3066::3/::4 (Steph Curry, 51:1862)
-- The earlier migration listed seven of these as "un-held"; they are held, just not by a wallet we cache.
-- NOT touched: 50633316, 39192471 (not at their last buyer) and 44802657 (no sale) — unproven.
-- All 8 true editions exist. Audit src='repair_20261130b_<table>' in audit_20260704_subedition_split_remap;
-- revert exactly as in 20261201022856 with that src.

SET LOCAL lock_timeout = '3s';

CREATE TEMP TABLE _fix(nft text PRIMARY KEY, truth text) ON COMMIT DROP;
INSERT INTO _fix VALUES
('50633295','218:7592::16'),('50633324','218:7592::16'),
('50627897','218:7615::16'),('50627926','218:7615::16'),('50627931','218:7615::16'),
('50687569','218:7589::16'),('50687580','218:7589::16'),('50687583','218:7589::16'),('50687586','218:7589::16'),('50687592','218:7589::16'),('50688209','218:7589::16'),('50688220','218:7589::16'),('50688226','218:7589::16'),
('50349764','218:7500::16'),
('39764574','90:3274::3'),
('39187831','90:3169::2'),
('38625464','90:3066::3'),('38634942','90:3066::3'),
('38633504','90:3066::4'),('38660992','90:3066::4'),('38661014','90:3066::4');

CREATE TEMP TABLE _fixe ON COMMIT DROP AS
SELECT f.nft, f.truth, split_part(f.truth,'::',1) AS base, te.id AS te_id, te.name AS te_name,
       te.circulation_count AS te_circ, efc.fmv_usd AS te_fmv, efc.confidence AS te_conf
FROM _fix f
JOIN editions te ON te.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd' AND te.external_id = f.truth
LEFT JOIN edition_fmv_current efc ON efc.edition_id = te.id;

DO $$ BEGIN
  IF (SELECT count(*) FROM _fixe) <> 21 THEN RAISE EXCEPTION 'expected 21 resolvable fixes, got %', (SELECT count(*) FROM _fixe); END IF;
END $$;

-- 1. the queue table's base
INSERT INTO audit_20260704_subedition_split_remap (src, nft_id, old_edition, new_edition, row_ref)
SELECT 'repair_20261130b_sub', t.nft_id, t.base_external_id, x.base, NULL
FROM topshot_moment_subeditions t JOIN _fixe x ON x.nft = t.nft_id
WHERE t.base_external_id IS DISTINCT FROM x.base;
UPDATE topshot_moment_subeditions t SET base_external_id = x.base
FROM _fixe x WHERE x.nft = t.nft_id AND t.base_external_id IS DISTINCT FROM x.base;

-- 2. wallet cache rows (edition-derived columns follow the true edition)
INSERT INTO audit_20260704_subedition_split_remap (src, nft_id, old_edition, new_edition, row_ref)
SELECT 'repair_20261130b_wmc', w.moment_id, w.edition_key, x.truth, w.wallet_address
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
SELECT 'repair_20261130b_sales', s.nft_id, s.edition_id::text, x.te_id::text, s.id::text
FROM sales s JOIN _fixe x ON x.nft = s.nft_id
WHERE s.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd' AND s.edition_id IS DISTINCT FROM x.te_id;
UPDATE sales s SET edition_id = x.te_id
FROM _fixe x
WHERE x.nft = s.nft_id AND s.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd' AND s.edition_id IS DISTINCT FROM x.te_id;

-- 4. moments
INSERT INTO audit_20260704_subedition_split_remap (src, nft_id, old_edition, new_edition, row_ref)
SELECT 'repair_20261130b_moments', m.nft_id, m.edition_id::text, x.te_id::text, m.nft_id
FROM moments m JOIN _fixe x ON x.nft = m.nft_id
WHERE m.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd' AND m.edition_id IS DISTINCT FROM x.te_id;
UPDATE moments m SET edition_id = x.te_id, updated_at = now()
FROM _fixe x
WHERE x.nft = m.nft_id AND m.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd' AND m.edition_id IS DISTINCT FROM x.te_id;
