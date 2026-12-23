-- audit_20261222_wallet_chain_history_vacuums_as_it_loads
--
-- Pack history reads wallet_chain_history index-only (20261222053233), which needs its visibility map current. The table
-- is insert-only: at the 20 % default, the January Dune load (~1.5M rows onto 758,060) would push that read back to the
-- heap for long stretches. 2 % keeps it vacuumed as the load runs, so nobody has to remember a manual VACUUM afterwards.
-- Same setting as sealed_price_snapshots (20261223052327).
-- Revert: ALTER TABLE public.wallet_chain_history RESET (autovacuum_vacuum_insert_scale_factor);

SET LOCAL lock_timeout = '3s';
ALTER TABLE public.wallet_chain_history SET (autovacuum_vacuum_insert_scale_factor = 0.02);
