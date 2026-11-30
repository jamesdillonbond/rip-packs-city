-- 2026-11-30 · moments: insert-driven autovacuum, so its visibility map keeps up with the chain hydrator.
--
-- MEASURED: moments (1.43M rows, 211 MB) had 235,686 inserts since its last vacuum (autovacuum 11-11) and only
-- 62.6 % of pages all-visible. With the default insert trigger (1000 + 0.2 x reltuples ~ 287k) it would not vacuum
-- again for days. Every hydrator head tick probes idx_moments_nft_id_collection ~8k times as an index-only scan;
-- with the VM stale, 7,955 of 7,982 probes paid a heap fetch (32.8k buffers, EXPLAIN 11-30 12:20 PM PT).
-- moment_acquisitions has carried this exact override since 20260831001448 and sits at 98 % all-visible.
--
-- One out-of-band VACUUM (ANALYZE) public.moments set the VM the same turn (VACUUM cannot run in a migration):
-- 62.6 % -> 100 % all-visible; the head probe went 7,955 -> 0 heap fetches, 32.8k -> 24.8k buffers.
--
-- REVERT: ALTER TABLE public.moments RESET (autovacuum_vacuum_insert_threshold, autovacuum_vacuum_insert_scale_factor);

SET LOCAL lock_timeout = '3s';
ALTER TABLE public.moments SET (autovacuum_vacuum_insert_threshold = 5000, autovacuum_vacuum_insert_scale_factor = 0.0);
