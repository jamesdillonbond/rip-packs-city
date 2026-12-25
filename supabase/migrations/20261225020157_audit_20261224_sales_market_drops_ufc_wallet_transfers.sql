-- UFC Strike: a one-cent Flow "sale" is a wallet transfer, not a price.
--
-- WHY (measured 2026-12-24, 6:20 PM PT). From late 2024 to January 2026 collectors moved UFC Strike Moments
-- between wallets by listing them on ufcstrike.com at the lowest price it allowed and buying them from the
-- other wallet: 6,637 "sales" at $0.01 to $0.05 on 567 editions, 84 % of them between two wallets that
-- also traded the other way. FMV read them as prices, so a Belal Muhammad UFC 304 /50 whose last real sale
-- was $3,075 published $0.01.
-- BACKTEST: each edition's first Aptos sale over $0.05 against the price our estimator gave the moment before.
--   303 editions with such a transfer in the window: price / next sale 0.15x -> 1.07x, within 2x of the sale
--   98 -> 185, more than 5x too low 157 -> 23 (more than 5x too high 1 -> 13).
--   236 editions with none: 0 move.
--
-- THE RULE lives in the one view every price writer reads. Flow side only: on Aptos (source
-- aptos_indexer_v1) a common can really sell for a few cents. `sales` is untouched, so the transfers stay in
-- the record, in wallet history and in activity.
--
-- REVERT: re-create the view without the second NOT (the definition is in
-- supabase/migrations/20261004002116_audit_20261003_fmv_readers_exclude_buyback_wallets.sql).
SET LOCAL lock_timeout = '3s';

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

COMMENT ON VIEW public.sales_market IS
  'sales minus issuer buy-backs (buyers in buyback_wallets for that collection) and minus UFC Strike wallet transfers on Flow (listed at $0.05 or less). Every FMV/price writer reads this, never sales directly (known-issues #169).';

-- Restated so the newest definition carries its own grants. Not run on 2026-12-24: CREATE OR REPLACE VIEW keeps the
-- ACL, and the live one was read right after (postgres and service_role only).
REVOKE ALL ON public.sales_market FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.sales_market TO service_role;
