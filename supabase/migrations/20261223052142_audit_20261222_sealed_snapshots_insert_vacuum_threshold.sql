-- 2026-12-22 (PT) sealed_price_snapshots: vacuum on inserts often enough to keep the visibility map current.
--
-- The table is append-only (~8k rows/day; 65,504 inserted since its last autovacuum on 12-14 UTC). At the default
-- autovacuum_vacuum_insert_scale_factor 0.2 the insert trigger needs ~161k rows (~20 days), so the recent pages the
-- sealed board reads stayed not-all-visible: its index-only scans made 13,456 heap fetches for 13,788 rows.
-- A manual VACUUM (ANALYZE) at ~9:22 PM PT took relallvisible 10,003/11,457 -> 11,502/11,594 and the
-- pokemon spread board 27,733 -> 22,911 buffers. 0.02 (+ the 1000 base) re-triggers at ~17k inserts, ~every 2 days.
--
-- Revert: ALTER TABLE public.sealed_price_snapshots RESET (autovacuum_vacuum_insert_scale_factor);
-- (The first live apply ran the ALTER without the lock_timeout; 20261223052327 re-issued it with it.)
SET LOCAL lock_timeout = '3s';
ALTER TABLE public.sealed_price_snapshots SET (autovacuum_vacuum_insert_scale_factor = 0.02);
