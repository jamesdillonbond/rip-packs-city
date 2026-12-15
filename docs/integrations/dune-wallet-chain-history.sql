-- Dune query 9304903 (private temp, team 60803) — RPC wallet on-chain Moment ledger, Top Shot + All Day.
-- Parameter {{wallets}}: comma-separated Flow addresses. Loaded by
-- /api/cron/stage-topshot-acquisitions-dune?lane=history into public.wallet_chain_history.
-- First execution 2026-12-14 ~6:15 PM PT for rigged (0xf77bf547fccf6656): 01M9VQ67VN4AH75SBBW7GHWWHC,
-- 224,060 rows, 169.4 credits (medium engine; the small engine's 2-minute cap is too short).
WITH wal_full AS (
  SELECT trim(x) AS w FROM UNNEST(split('{{wallets}}', ',')) AS t(x)
),
-- Dune strips leading zeros from Flow addresses: match both spellings.
wal AS (
  SELECT w FROM wal_full
  UNION
  SELECT '0x' || ltrim(substr(w, 3), '0') FROM wal_full
),
xfer AS (
  SELECT e.topics[1] AS t, e.block_date, e."timestamp" AS ts, e.block_height, e.log_index, e.transaction_hash AS tx,
         split_part(e.topics[1], '.', 3) AS c,
         CASE WHEN e.topics[1] LIKE '%.Deposit' THEN 'in' ELSE 'out' END AS dir,
         json_extract_scalar(e.data, '$.id') AS id,
         coalesce(json_extract_scalar(e.data, '$.to'), json_extract_scalar(e.data, '$.from')) AS addr
  FROM flow.cadence_events e
  WHERE e.block_date >= DATE '2020-09-01'
    AND e.topics[1] IN ('A.0b2a3299cc857e29.TopShot.Deposit', 'A.0b2a3299cc857e29.TopShot.Withdraw',
                        'A.e4cf4bdc1751c65d.AllDay.Deposit', 'A.e4cf4bdc1751c65d.AllDay.Withdraw')
),
mine AS (SELECT * FROM xfer WHERE addr IN (SELECT w FROM wal)),
days AS (SELECT DISTINCT block_date FROM mine),
txs AS (SELECT DISTINCT tx FROM mine),
-- the other side of each transfer, same tx, same contract, same id
other AS (
  SELECT x.tx, x.c, x.id, x.dir, x.addr
  FROM xfer x
  WHERE x.block_date IN (SELECT block_date FROM days) AND x.tx IN (SELECT tx FROM txs)
),
settle AS (
  SELECT e.transaction_hash AS tx, e.topics[1] AS t, e.data
  FROM flow.cadence_events e
  WHERE e.block_date IN (SELECT block_date FROM days)
    AND e.transaction_hash IN (SELECT tx FROM txs)
    AND (e.topics[1] IN ('A.c1e4f4f4c4257510.Market.MomentPurchased',
                         'A.c1e4f4f4c4257510.TopShotMarketV3.MomentPurchased',
                         'A.c38aea683c0c4d38.Market.MomentPurchased',
                         'A.4eb8a10cb9f87357.NFTStorefront.ListingCompleted',
                         'A.4eb8a10cb9f87357.NFTStorefrontV2.ListingCompleted',
                         'A.3cdbb3d569211ff3.NFTStorefrontV2.ListingCompleted',
                         'A.5c57f79c6694797f.Flowty.ListingCompleted',
                         'A.b8ea91944fd51c43.OffersV2.OfferCompleted',
                         'A.b8ea91944fd51c43.Offers.OfferCompleted')
         OR e.topics[1] LIKE '%.PackNFT.%')
),
agg AS (
  SELECT m.c, m.id, m.addr AS w, m.dir, m.ts, m.block_height AS h, m.log_index AS li, m.tx,
    max(CASE WHEN o.dir <> m.dir THEN o.addr END) AS cp,
    max(CASE WHEN s.t LIKE '%MomentPurchased' AND m.c = 'TopShot' AND json_extract_scalar(s.data,'$.id') = m.id
             THEN json_extract_scalar(s.data,'$.price') END) AS mp,
    max(CASE WHEN s.t LIKE '%ListingCompleted' AND json_extract_scalar(s.data,'$.nftID') = m.id
              AND json_extract_scalar(s.data,'$.purchased') = 'true'
              AND coalesce(json_extract_scalar(s.data,'$.nftType'), m.c) LIKE '%' || m.c || '%'
              AND json_extract_scalar(s.data,'$.salePaymentVaultType') LIKE '%DapperUtilityCoin%'
             THEN json_extract_scalar(s.data,'$.salePrice') END) AS lc,
    max(CASE WHEN s.t LIKE '%OfferCompleted'
              AND (json_extract_scalar(s.data,'$.nftId') = m.id OR json_extract_scalar(s.data,'$.nftID') = m.id)
              AND json_extract_scalar(s.data,'$.purchased') = 'true'
              AND coalesce(json_extract_scalar(s.data,'$.nftType'), m.c) LIKE '%' || m.c || '%'
              AND coalesce(json_extract_scalar(s.data,'$.paymentVaultType'),'') NOT LIKE '%FlowUtilityToken%'
              AND coalesce(json_extract_scalar(s.data,'$.paymentVaultType'),'') NOT LIKE '%FlowToken%'
             THEN json_extract_scalar(s.data,'$.offerAmount') END) AS oc,
    max(CASE WHEN s.t LIKE '%ListingCompleted' AND json_extract_scalar(s.data,'$.nftID') = m.id
              AND json_extract_scalar(s.data,'$.purchased') = 'true'
              AND coalesce(json_extract_scalar(s.data,'$.nftType'), m.c) LIKE '%' || m.c || '%'
              AND coalesce(json_extract_scalar(s.data,'$.salePaymentVaultType'),'') NOT LIKE '%DapperUtilityCoin%'
             THEN 1 END) AS nonusd,
    max(CASE WHEN s.t LIKE '%.PackNFT.%' THEN 1 END) AS packtx
  FROM mine m
  LEFT JOIN other o ON o.tx = m.tx AND o.c = m.c AND o.id = m.id
  LEFT JOIN settle s ON s.tx = m.tx
  GROUP BY 1,2,3,4,5,6,7,8
)
SELECT c, id, w, dir, CAST(ts AS varchar) AS at, h, li, tx,
  CASE WHEN mp IS NOT NULL THEN 'MP' WHEN lc IS NOT NULL THEN 'LC' WHEN oc IS NOT NULL THEN 'OC'
       WHEN nonusd = 1 THEN 'X'
       WHEN dir = 'in' AND (cp IN ('0xe1f2a091f7bb5245','0xb6f2481eba4df97b','0xfa57101aa0d55954') OR packtx = 1) THEN 'P'
       WHEN cp IS NULL THEN 'N'
       WHEN cp = w THEN 'S'
       ELSE 'T' END AS k,
  coalesce(mp, lc, oc) AS p, cp
FROM agg
