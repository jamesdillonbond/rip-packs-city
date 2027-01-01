-- 2026-12-31 · three covering indexes for two sections of a Top Shot edition page
--
-- REPO RECORD of objects created OUTSIDE the migration channel. CREATE INDEX CONCURRENTLY cannot run through
-- apply_migration, so each was built by a one-off pg_cron job (`zz-*`, unscheduled after) between 6:18 and 6:28 PM
-- PT. Written IF NOT EXISTS, so it is a no-op where they stand.
--
-- WHY. Edge logs, 12:35 to 6:20 PM PT 12-31:
--   v_topshot_edition_pull_provenance  3,831 reads, median 79 ms, 92 over 3 s, worst 28 s (30 s earlier that day)
--   get_edition_top_owners             3,834 reads, median 39 ms, 41 over 3 s, worst 13 s
-- Both open one table row per Moment of the edition, in random order: cheap for a 99-mint edition, thousands of
-- disk reads for a popular Common. Every column they need now sits in the index, and an edition's Moments have
-- neighbouring ids, so the lookups land on the same few index pages.
--
-- MEASURED, EXPLAIN (ANALYZE, BUFFERS), different editions so nothing was warm from the run before:
--   pack pulls, before: 2,135 Moments, 3,106 blocks from disk, 8,148 ms
--   pack pulls, after:  2,244 Moments,    58 blocks from disk,    40 ms; and 3,099 Moments, 117 blocks, 41 ms
--   holders, before:      890 rows,      948 blocks from disk, 1,612 ms
--   holders, after:       961 rows,      316 blocks from disk,   215 ms (428 heap fetches: rows the ownership
--                       walk changed since the last vacuum still go to the table)
--
-- COST: 104 + 108 + 39 MB. moment_acquisitions and moments had almost no HOT updates to lose. On
-- topshot_ownership (61 % HOT) owner_address was indexed already, serial_number does not change, and
-- walk_missed_at changes only when a walk misses a Moment.
--
-- REVERT: DROP INDEX CONCURRENTLY IF EXISTS public.idx_ma_pack_rip_nft_cover;
--         DROP INDEX CONCURRENTLY IF EXISTS public.idx_moments_edition_nft;
--         DROP INDEX CONCURRENTLY IF EXISTS public.idx_topshot_ownership_edition_holders;

CREATE INDEX IF NOT EXISTS idx_ma_pack_rip_nft_cover
  ON public.moment_acquisitions USING btree (nft_id, collection_id)
  INCLUDE (source_pack_rip_id, acquired_date)
  WHERE (source_pack_rip_id IS NOT NULL);

CREATE INDEX IF NOT EXISTS idx_moments_edition_nft
  ON public.moments USING btree (edition_id, nft_id)
  INCLUDE (collection_id);

CREATE INDEX IF NOT EXISTS idx_topshot_ownership_edition_holders
  ON public.topshot_ownership USING btree (edition_external_id)
  INCLUDE (owner_address, serial_number)
  WHERE (walk_missed_at IS NULL);
