-- Dune query 9305074 (private temp, team 60803) — mints of every Moment in RPC's wallet on-chain ledger.
-- Parameter {{wallets}}: comma-separated Flow addresses. Loaded by
-- /api/cron/stage-topshot-acquisitions-dune?lane=mints into public.wallet_chain_mints.
-- First execution 2026-12-14 ~7:20 PM PT for rigged (0xf77bf547fccf6656): 01M9VV244J2FNQ5SB2B4WAS783,
-- 134,340 rows, 39.5 credits (medium engine).
WITH wal_full AS (
  SELECT trim(x) AS w FROM UNNEST(split('{{wallets}}', ',')) AS t(x)
),
-- Dune strips leading zeros from Flow addresses: match both spellings.
wal AS (
  SELECT w FROM wal_full
  UNION
  SELECT '0x' || ltrim(substr(w, 3), '0') FROM wal_full
),
ids AS (
  SELECT DISTINCT split_part(e.topics[1], '.', 3) AS c, json_extract_scalar(e.data, '$.id') AS id
  FROM flow.cadence_events e
  WHERE e.block_date >= DATE '2020-09-01'
    AND e.topics[1] IN ('A.0b2a3299cc857e29.TopShot.Deposit', 'A.e4cf4bdc1751c65d.AllDay.Deposit')
    AND json_extract_scalar(e.data, '$.to') IN (SELECT w FROM wal)
),
ts_mint AS (
  SELECT json_extract_scalar(data, '$.momentID') AS id,
         json_extract_scalar(data, '$.setID') AS set_id,
         json_extract_scalar(data, '$.playID') AS play_id,
         json_extract_scalar(data, '$.subeditionID') AS sub_id,
         json_extract_scalar(data, '$.serialNumber') AS serial
  FROM flow.cadence_events
  WHERE block_date >= DATE '2020-09-01'
    AND topics[1] = 'A.0b2a3299cc857e29.TopShot.MomentMinted'
    AND json_extract_scalar(data, '$.momentID') IN (SELECT id FROM ids WHERE c = 'TopShot')
),
ad_mint AS (
  SELECT json_extract_scalar(data, '$.id') AS id,
         json_extract_scalar(data, '$.editionID') AS edition_id,
         json_extract_scalar(data, '$.serialNumber') AS serial
  FROM flow.cadence_events
  WHERE block_date >= DATE '2021-06-01'
    AND topics[1] = 'A.e4cf4bdc1751c65d.AllDay.MomentNFTMinted'
    AND json_extract_scalar(data, '$.id') IN (SELECT id FROM ids WHERE c = 'AllDay')
)
SELECT 'TopShot' AS c, id, set_id AS s, play_id AS p, sub_id AS sub, CAST(NULL AS varchar) AS ed, serial AS sn FROM ts_mint
UNION ALL
SELECT 'AllDay', id, NULL, NULL, NULL, edition_id, serial FROM ad_mint
