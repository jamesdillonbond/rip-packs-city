-- audit_20261130_repair_44_topshot_parallels_with_wrong_base
-- 2026-11-30 (PT ~7 PM). Data repair, chain-verified, 44 Top Shot Moments.
--
-- Found: topshot_moment_subeditions rows written in June–July 2026 carry the WRONG base_external_id
-- (the resolver fills subedition_id from the chain; the base came from whatever queued the row).
-- Each bad base is the SAME player's Base Set from a different series, so the catalogue step made
-- phantom ::N editions on it (e.g. '51:1885::1' "Cade Cunningham, Series 4 parallel") and the split
-- step then moved cache rows onto the phantom. A cache-vs-table mismatch check sees only rows where
-- the two disagree (28 of 71,841 in one id range, all resolved 2026-06/07, none since August); rows
-- the split already moved agree with the bad base and are invisible to it.
--
-- Verified on chain (Flow mainnet, sealed block, the wallet-search metadata script per holder +
-- TopShot.getMomentsSubedition), 11-30 ~6:40–6:55 PM PT:
--   17 Moments → 124:4360::1 (Cade Cunningham, 2024-25 Base Set parallel 1; 16 sat on '51:1885::1')
--   26 Moments → 124:4842::1 (Jalen Duren, 2024-25 Base Set parallel 1; table base '218:8061')
--    1 Moment  → 90:3164::4  (Donovan Mitchell, 2023-24 Base Set parallel 4; its sale sat on '51:1789::4')
-- Pre-repair counts: 44 table bases wrong, 0 subedition numbers wrong, 21 cache rows, 1 sale,
-- 6 moments rows on a wrong edition; all three true editions exist.
--
-- NOT touched (filed, not guessed): the 11 un-held Moments on series-2/4 bases (no holder to read
-- their metadata from: 38625464 38634942 38633504 38660992 38661014 44802657 39764574 39187831
-- 39192471 + their sales), and the phantom edition rows themselves (they keep FMV history and may
-- be linked; retiring an edition is its own change).
--
-- Every write is audited in audit_20260704_subedition_split_remap with src='repair_20261130_<table>'.
-- Revert, per table, from that audit (old_edition = the value before):
--   UPDATE topshot_moment_subeditions t SET base_external_id = a.old_edition FROM audit_20260704_subedition_split_remap a
--     WHERE a.src='repair_20261130_sub' AND a.nft_id=t.nft_id;
--   UPDATE wallet_moments_cache w SET edition_key = a.old_edition FROM audit_20260704_subedition_split_remap a
--     WHERE a.src='repair_20261130_wmc' AND a.nft_id=w.moment_id AND a.row_ref=w.wallet_address
--       AND w.collection_id='95f28a17-224a-4025-96ad-adf8a4c63bfd';
--   (sales / moments: a.row_ref holds the row id; old_edition holds the old edition UUID.)

SET LOCAL lock_timeout = '3s';

CREATE TEMP TABLE _fix(nft text PRIMARY KEY, truth text) ON COMMIT DROP;
INSERT INTO _fix VALUES
('44802428','124:4360::1'),('44802434','124:4360::1'),('44802450','124:4360::1'),('44802613','124:4360::1'),('44803130','124:4360::1'),('44803133','124:4360::1'),('44803147','124:4360::1'),('44803340','124:4360::1'),('44803614','124:4360::1'),('44803618','124:4360::1'),('44803631','124:4360::1'),('44803651','124:4360::1'),('44804030','124:4360::1'),('44804369','124:4360::1'),('44804387','124:4360::1'),('44804407','124:4360::1'),('44804630','124:4360::1'),
('46927250','124:4842::1'),('46927265','124:4842::1'),('46928724','124:4842::1'),('46928745','124:4842::1'),('46928757','124:4842::1'),('46928758','124:4842::1'),('46930219','124:4842::1'),('46930223','124:4842::1'),('46930225','124:4842::1'),('46930237','124:4842::1'),('46930262','124:4842::1'),('46930282','124:4842::1'),('46930303','124:4842::1'),('46931063','124:4842::1'),('46931128','124:4842::1'),('46931152','124:4842::1'),('46927431','124:4842::1'),('46927438','124:4842::1'),('46929120','124:4842::1'),('46929153','124:4842::1'),('46929287','124:4842::1'),('46929300','124:4842::1'),('46929304','124:4842::1'),('46929306','124:4842::1'),('46929314','124:4842::1'),('46930625','124:4842::1'),
('39237796','90:3164::4');

CREATE TEMP TABLE _fixe ON COMMIT DROP AS
SELECT f.nft, f.truth, split_part(f.truth,'::',1) AS base, te.id AS te_id, te.name AS te_name,
       te.circulation_count AS te_circ, efc.fmv_usd AS te_fmv, efc.confidence AS te_conf
FROM _fix f
JOIN editions te ON te.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd' AND te.external_id = f.truth
LEFT JOIN edition_fmv_current efc ON efc.edition_id = te.id;

DO $$ BEGIN
  IF (SELECT count(*) FROM _fixe) <> 44 THEN RAISE EXCEPTION 'expected 44 resolvable fixes, got %', (SELECT count(*) FROM _fixe); END IF;
END $$;

-- 1. the queue table's base
INSERT INTO audit_20260704_subedition_split_remap (src, nft_id, old_edition, new_edition, row_ref)
SELECT 'repair_20261130_sub', t.nft_id, t.base_external_id, x.base, NULL
FROM topshot_moment_subeditions t JOIN _fixe x ON x.nft = t.nft_id
WHERE t.base_external_id IS DISTINCT FROM x.base;
UPDATE topshot_moment_subeditions t SET base_external_id = x.base
FROM _fixe x WHERE x.nft = t.nft_id AND t.base_external_id IS DISTINCT FROM x.base;

-- 2. wallet cache rows (edition-derived columns follow the true edition)
INSERT INTO audit_20260704_subedition_split_remap (src, nft_id, old_edition, new_edition, row_ref)
SELECT 'repair_20261130_wmc', w.moment_id, w.edition_key, x.truth, w.wallet_address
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
SELECT 'repair_20261130_sales', s.nft_id, s.edition_id::text, x.te_id::text, s.id::text
FROM sales s JOIN _fixe x ON x.nft = s.nft_id
WHERE s.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd' AND s.edition_id IS DISTINCT FROM x.te_id;
UPDATE sales s SET edition_id = x.te_id
FROM _fixe x
WHERE x.nft = s.nft_id AND s.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd' AND s.edition_id IS DISTINCT FROM x.te_id;

-- 4. moments
INSERT INTO audit_20260704_subedition_split_remap (src, nft_id, old_edition, new_edition, row_ref)
SELECT 'repair_20261130_moments', m.nft_id, m.edition_id::text, x.te_id::text, m.nft_id
FROM moments m JOIN _fixe x ON x.nft = m.nft_id
WHERE m.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd' AND m.edition_id IS DISTINCT FROM x.te_id;
UPDATE moments m SET edition_id = x.te_id, updated_at = now()
FROM _fixe x
WHERE x.nft = m.nft_id AND m.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd' AND m.edition_id IS DISTINCT FROM x.te_id;
