-- audit_20261224_ufc_aptos_offer_sales_parties_swapped_back
--
-- Five UFC Strike sales on Aptos recorded buyer and seller the wrong way round. All five are accepted Rarible offers
-- (offers::accept): the script read the proposer, who paid the APT and received the Moment, as the seller. Each row was
-- checked on 2026-12-24 against the transaction's own transfers (the Moment's last recipient is the buyer). The writer is
-- fixed in scripts/lib/ufc-aptos-sale.mjs and ufc_aptos_market_tx_book. Prices and FMV do not move: UFC has no
-- buyback_wallets row. Approved by Trevor 2026-12-24 ("Do it all").
--
-- Revert: run the same UPDATE with the two address columns of the VALUES list exchanged.

DO $$
DECLARE
  n int;
BEGIN
  UPDATE public.sales s
     SET buyer_address = s.seller_address, seller_address = s.buyer_address
    FROM (VALUES
      ('0xb9db0c4ea0edec4c6ce59c7dac65e6e82080924d81f5f2b2e8d99b58bb7bae4b', '0xb7e2d37d%', '0x4c120374%'),
      ('0x83865611b4fbea0d63ecf45b569c351d0629698154489a470611936960189a29', '0xb7e2d37d%', '0x4c120374%'),
      ('0xeb01dfe910e8a0fa93b3601a0f81f36efc46cd3bc9becd0d8b85f74299196dad', '0x4c120374%', '0xb7e2d37d%'),
      ('0x1d53f38f35893e9f12aeef7e5226df6c67f9af1b7bc75b69ec31f819aafff145', '0x8a944467%', '0x4c120374%'),
      ('0xff99215fa8e6fe1e574d4e82ea04ae4be40d3b275de19e88b53f5018d9447a32', '0x8a944467%', '0x4c120374%')
    ) w(tx, wrong_buyer, wrong_seller)
   WHERE s.transaction_hash = w.tx
     AND s.collection_id = '9b4824a8-736d-4a96-b450-8dcc0c46b023'
     AND s.source = 'aptos_indexer_v1'
     AND s.sold_at >= '2026-09-10' AND s.sold_at < '2026-12-16'
     AND s.buyer_address LIKE w.wrong_buyer AND s.seller_address LIKE w.wrong_seller;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 5 THEN
    RAISE EXCEPTION 'expected 5 swapped rows, matched %', n;
  END IF;
END $$;
