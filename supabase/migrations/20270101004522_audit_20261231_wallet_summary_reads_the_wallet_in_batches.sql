-- 2026-12-31: the wallet page's totals (get_wallet_summary, behind /api/wallet-summary) read the wallet's rows in batches.
--
-- Why: 26 calls in 24 h took over 3 s, the slowest 25 s. On a 24,134-Moment wallet 11.8 of 12.6 s went on opening its
-- rows one page at a time in moment_id order, each on its own page. With enable_indexscan off the same index feeds a
-- bitmap scan, which asks the disk for many pages at once. Nothing about the query or its answer changes.
--
-- Measured cold: about 0.3 ms a page instead of 0.6. An 18,706-Moment wallet took 4.5 s (13,415 pages from disk). Small wallets
-- cost about 3 ms more when warm (75 calls: 0.67 s against 0.43 s). Answers identical on those 75 (Top Shot, All Day, Pinnacle).
--
-- ⚠ A later CREATE OR REPLACE of this function must carry the setting, or it is dropped.
--
-- Revert: ALTER FUNCTION public.get_wallet_summary(text, uuid) RESET enable_indexscan;

SET LOCAL lock_timeout = '3s';
ALTER FUNCTION public.get_wallet_summary(text, uuid) SET enable_indexscan TO 'off';
