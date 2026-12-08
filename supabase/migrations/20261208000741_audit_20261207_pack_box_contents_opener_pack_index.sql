-- audit_20261207_pack_box_contents_opener_pack_index
--
-- 2026-12-07 (PT, ~4:05 PM; Claude Code local, attended). get_wallet_pack_history (v40) resolves "which box did
-- this pack come out of" once per pack the wallet ever touched, in the `bxp` LATERAL:
--   SELECT box_pack_nft_id FROM pack_box_contents WHERE collection_id = d.collection_id
--     AND pack_nft_id = d.pack_nft_id AND opener_address = <wallet> LIMIT 1
-- The only index that lookup could use was idx_pack_box_contents_opener (opener_address alone), so every probe
-- bitmap-scanned ALL of the wallet's box rows and filtered them. EXPLAIN (ANALYZE, BUFFERS) of the function's
-- statement, status 'held', for the wallet with the most packs (13,757 packs touched, 3,816 box rows):
-- 13,757 loops x 3,292 rows removed by filter = 865,276 of the statement's 927,394 shared buffers (93 %).
-- That is the cost the 12-07 ledger entries name (wallet_held_pack_value: 19 s / 1.5 M buffers; job 913 kills;
-- ~2 PostgREST timeouts an hour on dashboard / profile pack value).
--
-- WHAT. One composite index matching the lookup's three equality keys, carrying the one column it returns, so each
-- probe is an index-only lookup. pack_box_contents is 8,934 rows / 2 MB: a plain build holds its SHARE lock for
-- milliseconds, so no CONCURRENTLY.
--
-- REVERT (one statement): DROP INDEX IF EXISTS public.idx_pack_box_contents_opener_pack;
SET lock_timeout = '10s';
CREATE INDEX IF NOT EXISTS idx_pack_box_contents_opener_pack
  ON public.pack_box_contents (opener_address, collection_id, pack_nft_id) INCLUDE (box_pack_nft_id);
