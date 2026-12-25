-- DB invariant: the sales_market view (2026-12-24). The definition below is the newest migration's, held to it by
-- __tests__/sales-market-leaves-out-what-is-not-a-market-sale.test.ts. Claims:
--   V1. a UFC Strike Flow sale at $0.05 or less is a wallet transfer and is not returned;
--   V2. the same price on Aptos, in another collection, or a cent higher is a sale and is returned;
--   V3. a buy-back is still left out, and a row with no price is still returned.
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE TABLE sales (id int, moment_id uuid, edition_id uuid, collection_id uuid, serial_number int, price_usd numeric, price_native numeric,
  currency text, seller_address text, buyer_address varchar, marketplace text, transaction_hash text, block_height bigint, sold_at timestamptz,
  ingested_at timestamptz, nft_id text, collection text, source text, payer_address text, proposer_address text);
CREATE TABLE buyback_wallets (collection_id uuid, wallet_address text);

CREATE OR REPLACE VIEW public.sales_market WITH (security_invoker = on) AS
SELECT s.id, s.moment_id, s.edition_id, s.collection_id, s.serial_number, s.price_usd, s.price_native,
       s.currency, s.seller_address, s.buyer_address, s.marketplace, s.transaction_hash, s.block_height,
       s.sold_at, s.ingested_at, s.nft_id, s.collection, s.source, s.payer_address, s.proposer_address
  FROM public.sales s
 WHERE NOT EXISTS (
         SELECT 1 FROM public.buyback_wallets b
          WHERE b.collection_id = s.collection_id
            AND b.wallet_address = s.buyer_address
       )
   AND NOT (
         s.collection_id = '9b4824a8-736d-4a96-b450-8dcc0c46b023'::uuid
         AND s.source IS DISTINCT FROM 'aptos_indexer_v1'
         AND COALESCE(s.price_usd, 1) <= 0.05
       );

INSERT INTO buyback_wallets VALUES ('9b4824a8-736d-4a96-b450-8dcc0c46b023', '0xissuer');
INSERT INTO sales (id, collection_id, price_usd, buyer_address, source) VALUES
  (1, '9b4824a8-736d-4a96-b450-8dcc0c46b023', 0.01, '0xa', 'dapper_chain_tx_v1'),
  (2, '9b4824a8-736d-4a96-b450-8dcc0c46b023', 0.05, '0xa', NULL),
  (3, '9b4824a8-736d-4a96-b450-8dcc0c46b023', 0.06, '0xa', 'dapper_chain_tx_v1'),
  (4, '9b4824a8-736d-4a96-b450-8dcc0c46b023', 0.03, '0xa', 'aptos_indexer_v1'),
  (5, '95f28a17-224a-4025-96ad-adf8a4c63bfd', 0.01, '0xa', 'dapper_chain_tx_v1'),
  (6, '9b4824a8-736d-4a96-b450-8dcc0c46b023', 40, '0xissuer', 'aptos_indexer_v1'),
  (7, '9b4824a8-736d-4a96-b450-8dcc0c46b023', NULL, '0xa', 'dapper_chain_tx_v1');

DO $$
DECLARE v text;
BEGIN
  SELECT string_agg(id::text, ',' ORDER BY id) INTO v FROM sales_market;
  IF v IS DISTINCT FROM '3,4,5,7' THEN RAISE EXCEPTION 'V1-V3: expected 3,4,5,7, got %', v; END IF;
END $$;

ROLLBACK;
