-- Rip Packs City: contents of Top Shot AND All Day packs that left a saved wallet, revealed before
-- 2025-10-15. Written 2026-11-27 (Sold-tab backfill). EXECUTED 2026-12-14 ~10:45 AM PT as private TEMP
-- Dune query 9302464 (a temp query was allowed; parameters saved with empty defaults — wallets '' and
-- extra 'none' — and the real values passed only to the execution): execution 01M9TX815NNAPTD523QH0KBXJX,
-- 106,603 rows, 182.5 credits, medium engine, ~30 min, no SQL errors (70 wallets; 394 extra tokens).
-- Loaded by /api/cron/stage-topshot-acquisitions-dune?lane=reveals (needs 9302464 in the dune-proxy
-- allowlist). The body below is what ran.
--
-- WHY THIS SOURCE: no live Flow node serves blocks before 130290659 (mainnet26 and older; #181), and
-- Atlas, Top Shot's public GraphQL and the Find Labs historical API were all dead on 11-27.
-- Both PackNFT contracts emit Revealed(id, salt, nfts: String); `nfts` lists the pack's items, e.g.
-- "A.0b2a3299cc857e29.TopShot.<momentId>,..." (a box lists "...PackNFT.<packId>"); verified on a live
-- Top Shot event 2026-11-27. Mint events: TopShot.MomentMinted(momentID, playID, setID, serialNumber,
-- subeditionID); AllDay.MomentNFTMinted(id, editionID, serialNumber) (read from the deployed contracts).
--
-- PARAMETER {{wallets}}: comma-separated saved-wallet addresses WITHOUT 0x, built at run time from
--   SELECT string_agg(DISTINCT substr(wallet_addr, 3), ',') FROM public.saved_wallets
--    WHERE wallet_addr ~ '^0x[0-9a-f]{16}$';
-- Never save a wallet list as a Dune query's default value.
--
-- PARAMETER {{extra}} (added 2026-11-28): pulls ALREADY ON RECORD but unnamed whose pack was opened
--   on or after 2025-10-15, so no reveal row above carries them (11-28: 47 pulls, mostly All Day). One
--   token per pull, '<coll>:<pack_nft_id>:<nft_id>', built at run time from
--   SELECT string_agg(CASE WHEN o.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd' THEN 'ts' ELSE 'ad' END
--                     || ':' || o.pack_nft_id || ':' || o.nft_id, ',')
--     FROM public.pack_open_pulls o
--     JOIN LATERAL (SELECT block_height FROM public.pack_rips r0
--                    WHERE r0.collection_id = o.collection_id AND r0.pack_nft_id = o.pack_nft_id LIMIT 1) r ON true
--    WHERE o.edition_id IS NULL AND r.block_height >= 130290659
--      AND o.collection_id IN ('95f28a17-224a-4025-96ad-adf8a4c63bfd', 'dee28451-5d62-409e-a1ad-a83f763ac070')
--      AND o.nft_id ~ '^[0-9]+$' AND o.pack_nft_id ~ '^[0-9]+$';
--   Pass 'none' when that is empty. Their mint lookups run to the run date (they may postdate 2025-10-15);
--   load_pack_reveal_import() names the existing row (keyed by collection, pack, nft) and never
--   overwrites a named one. reveal_tx / reveal_block are NULL for these rows.
--
-- OUTPUT -> public.pack_reveal_import (collection = 'ts' -> 95f28a17-224a-4025-96ad-adf8a4c63bfd,
-- 'ad' -> dee28451-5d62-409e-a1ad-a83f763ac070; edition_key = All Day editionID; source = 'dune'),
-- then SELECT public.load_pack_reveal_import();
-- Expected size (11-27): ~18.5k Top Shot + ~3.4k All Day sold packs, plus the saved wallets' own opens.
WITH wallets AS (
  SELECT lower(trim(x)) AS a FROM UNNEST(split('{{wallets}}', ',')) AS t(x)
),
pack_contracts(coll, prefix) AS (
  VALUES ('ts', 'A.0b2a3299cc857e29'), ('ad', 'A.e4cf4bdc1751c65d')
),
left_wallet AS (
  SELECT DISTINCT c.coll, json_extract_scalar(e.data, '$.id') AS pack_id
  FROM flow.cadence_events e
  JOIN pack_contracts c ON e.topics[1] = c.prefix || '.PackNFT.Withdraw'
  WHERE e.block_date >= DATE '2021-06-01' AND e.block_date < DATE '2025-10-15'
    AND cardinality(e.topics) > 0
    AND lower(replace(json_extract_scalar(e.data, '$.from'), '0x', '')) IN (SELECT a FROM wallets)
),
revealed AS (
  SELECT c.coll, json_extract_scalar(e.data, '$.id') AS pack_id,
         json_extract_scalar(e.data, '$.nfts') AS nfts,
         lower(replace(e.transaction_hash, '0x', '')) AS reveal_tx,
         e.block_height AS reveal_block
  FROM flow.cadence_events e
  JOIN pack_contracts c ON e.topics[1] = c.prefix || '.PackNFT.Revealed'
  WHERE e.block_date >= DATE '2021-06-01' AND e.block_date < DATE '2025-10-15'
    AND cardinality(e.topics) > 0
    AND (c.coll, json_extract_scalar(e.data, '$.id')) IN (SELECT coll, pack_id FROM left_wallet)
),
extra_items AS (
  SELECT split_part(trim(t.tok), ':', 1) AS coll, split_part(trim(t.tok), ':', 2) AS pack_id,
         CAST(NULL AS varchar) AS reveal_tx, CAST(NULL AS bigint) AS reveal_block,
         'moment' AS item_kind, split_part(trim(t.tok), ':', 3) AS item_id
  FROM UNNEST(split('{{extra}}', ',')) AS t(tok)
  WHERE regexp_like(trim(t.tok), '^(ts|ad):[0-9]+:[0-9]+$')
),
items AS (
  SELECT r.coll, r.pack_id, r.reveal_tx, r.reveal_block,
         CASE WHEN strpos(t.tok, '.PackNFT.') > 0 THEN 'pack' ELSE 'moment' END AS item_kind,
         regexp_extract(trim(t.tok), '([0-9]+)$', 1) AS item_id
  FROM revealed r
  CROSS JOIN UNNEST(split(r.nfts, ',')) AS t(tok)
  WHERE regexp_like(trim(t.tok), '^A\.(0b2a3299cc857e29\.(TopShot|PackNFT)|e4cf4bdc1751c65d\.(AllDay|PackNFT))\.[0-9]+$')
  UNION ALL
  SELECT * FROM extra_items
),
ts_mint AS (
  SELECT json_extract_scalar(data, '$.momentID') AS moment_id,
         CAST(json_extract_scalar(data, '$.setID') AS integer) AS set_id,
         CAST(json_extract_scalar(data, '$.playID') AS integer) AS play_id,
         CAST(json_extract_scalar(data, '$.subeditionID') AS integer) AS subedition_id,
         CAST(json_extract_scalar(data, '$.serialNumber') AS integer) AS serial_number
  FROM flow.cadence_events
  WHERE block_date >= DATE '2020-10-01'
    AND (block_date < DATE '2025-10-15' OR EXISTS (SELECT 1 FROM extra_items x WHERE x.coll = 'ts'))
    AND cardinality(topics) > 0
    AND topics[1] = 'A.0b2a3299cc857e29.TopShot.MomentMinted'
    AND json_extract_scalar(data, '$.momentID') IN (SELECT item_id FROM items WHERE coll = 'ts' AND item_kind = 'moment')
),
ad_mint AS (
  SELECT json_extract_scalar(data, '$.id') AS moment_id,
         json_extract_scalar(data, '$.editionID') AS edition_key,
         CAST(json_extract_scalar(data, '$.serialNumber') AS integer) AS serial_number
  FROM flow.cadence_events
  WHERE block_date >= DATE '2021-06-01'
    AND (block_date < DATE '2025-10-15' OR EXISTS (SELECT 1 FROM extra_items x WHERE x.coll = 'ad'))
    AND cardinality(topics) > 0
    AND topics[1] = 'A.e4cf4bdc1751c65d.AllDay.MomentNFTMinted'
    AND json_extract_scalar(data, '$.id') IN (SELECT item_id FROM items WHERE coll = 'ad' AND item_kind = 'moment')
)
SELECT i.coll AS collection, i.pack_id AS pack_nft_id, i.item_kind, i.item_id, i.reveal_tx, i.reveal_block,
       tm.set_id, tm.play_id, tm.subedition_id, am.edition_key,
       COALESCE(tm.serial_number, am.serial_number) AS serial_number
FROM items i
LEFT JOIN ts_mint tm ON i.coll = 'ts' AND i.item_kind = 'moment' AND tm.moment_id = i.item_id
LEFT JOIN ad_mint am ON i.coll = 'ad' AND i.item_kind = 'moment' AND am.moment_id = i.item_id
