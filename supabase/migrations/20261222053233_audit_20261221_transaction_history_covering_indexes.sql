-- audit_20261221_transaction_history_covering_indexes
--
-- The two arms of get_wallet_transaction_history that must read a wallet's whole ledger (to count and order it) now read
-- an index, not the heap: 863 + 694 scattered heap blocks on Trevor's wallet became ~250 index blocks.
--   * wallet_chain_history_uncovered_cover (61 MB; the table is written only by the Dune load)
--   * moment_acquisitions_wallet_buys_cover (38 MB, partial: the four "buys" methods, ~308k of 2.0M rows)
-- Built first with CREATE INDEX CONCURRENTLY by one-off pg_cron jobs (87 s and 58 s, 2026-12-21 9:28 / 9:31 PM PT), so on
-- production these statements were no-ops that record them.
-- Revert: DROP INDEX CONCURRENTLY public.wallet_chain_history_uncovered_cover; and
--         DROP INDEX CONCURRENTLY public.moment_acquisitions_wallet_buys_cover;

SET LOCAL lock_timeout = '3s';
CREATE INDEX IF NOT EXISTS wallet_chain_history_uncovered_cover ON public.wallet_chain_history (wallet, occurred_at DESC) INCLUDE (collection_id, nft_id, direction, kind, price_usd, counterparty) WHERE covered_by IS NULL;
CREATE INDEX IF NOT EXISTS moment_acquisitions_wallet_buys_cover ON public.moment_acquisitions (wallet) INCLUDE (acquired_date, created_at, collection_id, nft_id, buy_price, seller_address, acquisition_method) WHERE acquisition_method IN ('marketplace','gift','challenge_reward','loan_default');
