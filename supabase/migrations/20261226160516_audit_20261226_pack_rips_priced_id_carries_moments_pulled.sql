-- audit_20261226_pack_rips_priced_id_carries_moments_pulled
--
-- APPLIED 2026-12-26 (Claude Code cloud, evening-audit thread) on Trevor's "Fix it all" of ~7:43 AM PT.
-- The index was built by a one-statement pg_cron job that started 8:04:00 AM PT: 21.7 s, valid and ready,
-- 25 MB (the estimate below said about 35). The job is unscheduled (0 `zz-%` jobs left). The `postgres`
-- role's 120 s limit was NOT raised for it (this file's HOW TO APPLY does not ask for that); its settings
-- read the same before and after. This body was then applied at 8:05:16 AM PT and production recorded it
-- as version 20261226160516. The "Written" and "When applied" lines below are as queued.
-- Written 2026-12-26 ~4:15 AM PT (Claude Code cloud, evening-audit thread). Tried on a local Postgres 16 with
-- the table at full row count (results at the end); not tried on production: it is an index build on a hot
-- table, which his "Apply it" of 12-25 11:10 AM did not cover.
--
-- RECORD-ONLY, like 20261225192137. The index is built with CREATE INDEX CONCURRENTLY from a one-statement
-- pg_cron job (docs/reference/database.md, "CREATE INDEX CONCURRENTLY IS REACHABLE"); this file then creates
-- nothing in production and raises if the index is not valid. On a fresh database it builds the index in place.
-- When applied: name the migration audit_20261226_pack_rips_priced_id_carries_moments_pulled and copy this file
-- to supabase/migrations/<recorded version>_<that name>.sql.
--
-- WHY. pg_cron job 208 `rpc-refresh-topshot-pack-rip-values` (`5 */6 * * *`, cron_heavy: 4:05 and 10:05, AM
-- and PM, PST) refreshes mv_topshot_pack_rip_values. The view needs three columns of every priced rip
-- (id, pull_value_usd, moments_pulled; 544,968 of 3.84 M rows). idx_pack_rips_priced_id (20261004150500)
-- carries the first two and not the third, so every refresh reads the table itself: 103,211 pages, 807 MB.
--   * What it costs. pg_stat_statements: 529 calls, 48.5 s average, 583 s max, 380,501 blocks a call, 48,566
--     of them read from disk on average. cron.job_run_details, 30 days: 121 runs, 0 failed, 25.5 to 84.7 s.
--   * Who pays. Nine frequent jobs used as clocks, 10 days ("slow" = over four times that job's own median).
--     Started in minute 5 of UTC hours 0, 6, 12, 18, beside job 208: 53 of 119 slow (44.5 %), 4.25 times
--     their usual duration on average. Started in minute 5 of the other eighteen hours, same neighbours, no
--     job 208: 6 of 600 slow (1.0 %), 1.06 times. Job 208 is the only job special to that minute.
--   * Watched live, 4:05 AM PT 12-26 (three one-row reads of pg_stat_activity and pg_stat_io):
--       4:04:43  no statement active.
--       4:05:26  ten statements active and ALL TEN waiting on a data-file read. The refresh and its parallel
--                worker on read-ahead (IO:DataFilePrefetch); two cron jobs and six API statements on plain
--                reads (IO:DataFileRead). None on a lock, none on CPU.
--       4:06:45  nothing waiting on IO.
--     Reads reported by statements that ended in the first 43 s took 5.2 ms each; the 35 minutes before
--     averaged 0.68 ms (pg_stat_io; a statement reports when it ends, so this is the short ones).
--     Durations of jobs started at 4:05:00: the refresh 33.4 s; rpc-recover-null-serial-sales 33.5 s (usual
--     9.0), rpc-atlas-market-drain 35.3 s (11.4), rpc-topshot-moments-hydrate-head 21.9 s (5.9),
--     rpc-topshot-rip-pricing-backlog 13.1 s (2.9). Two of them ended within two seconds of the refresh. The
--     twenty-odd jobs that take under a second were not slowed, and minute 4:06 was normal.
--   * It is the disk, not a lock. The Postgres log for the run before (10:05 PM PT 12-25: refresh 35.7 s,
--     five neighbours 18.7 to 43.6 s) has no lock-wait, deadlock or checkpoint line in that window.
--   * It does not fail anything I can see: 3 of 954 pipeline runs in those minutes failed in 72 h (0.31 %,
--     against 0.18 % elsewhere), none a statement timeout. It stretches jobs and API reads for about 35 s,
--     four times a day.
--
-- WHAT. One index, the existing one plus the third column:
--     idx_pack_rips_priced_id_pulled ON pack_rips (id) INCLUDE (pull_value_usd, moments_pulled)
--     WHERE pull_value_usd IS NOT NULL
-- The view, job 208, its function and its schedule are not changed.
--
-- TRIED LOCALLY (Postgres 16.16; pack_rips 3.84 M rows / 811 MB / 544,968 priced, 222,000 attribution rows,
-- 188,700 view rows; max_parallel_workers_per_gather 1 and effective_io_concurrency 200 as in production):
--   * The view's query. Today's shape: Parallel Bitmap Heap Scan, 103,433 blocks read from disk. With the
--     index: Parallel Index Only Scan, Heap Fetches 0, 4,926 blocks read.
--   * The whole REFRESH MATERIALIZED VIEW CONCURRENTLY, after re-pricing 3,000 rips: 102,064 blocks read
--     without the index, 7,617 with it. The view holds the same 188,700 rows either way and none is missing
--     against a plain re-computation.
--   * With 8.6 % of the table's pages not marked all-visible (production read 92.3 % visible 24 hours after
--     its daily vacuum, 100 % right after it): the index is still chosen, 46,767 heap fetches, 9,399 read.
--   * With 27 % not visible AND the planner told so: it goes back to reading the whole table (103,250 read).
--     So the gain rests on the daily vacuum of this table (`maint-vacuum-pack-rips`, 3:37 AM PT) continuing.
--     The planner goes by the figure that vacuum stores, which production last moved by autoanalyze on 10-18.
--   * NOT checked on production: hypopg is not installed, so the production planner's choice cannot be seen
--     without building the index. If it is not chosen, nothing gets worse; the index is then dropped.
--
-- COST. About 35 MB (the existing index is 29 MB; the local one grew 24 %). One more index to maintain on each
-- write to a priced rip (1,292 updates in the 27 minutes read; none of this table's updates are HOT already).
-- The build reads the table twice and is itself a slow minute for its neighbours: the 12-25 build of
-- idx_pack_rips_ts_unpriced_sealed took 45.2 s. Start it in a quiet minute: not minute 5 of 4 or 10 AM/PM PT,
-- not minute 14 of an even UTC hour, not 4:29 to 4:37 AM PT, not 1:16 AM PT.
--
-- HOW TO APPLY.
--   1. A one-statement pg_cron job (one-off, unscheduled once it has run) with exactly:
--        CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_pack_rips_priced_id_pulled ON public.pack_rips
--          USING btree (id) INCLUDE (pull_value_usd, moments_pulled) WHERE (pull_value_usd IS NOT NULL);
--      Then read pg_index: indisvalid and indisready both true. A build that dies leaves an invalid index;
--      drop it (step REVERT) before trying again.
--   2. apply_migration with the body below, and commit the file.
--   3. Read back at the next 4:05 or 10:05 (AM or PM PT): job 208's duration, and the four neighbours named
--      above. Expected: the refresh well under its 33 s, the neighbours near their usual durations.
--      What says it did not work: the refresh still about 33 s and the neighbours still three to four times
--      slow. Then EXPLAIN (no ANALYZE) the view's query to see what the planner chose.
--
-- LATER, SEPARATELY, HIS CALL. The new index answers everything idx_pack_rips_priced_id answers (same key,
-- same predicate, one more carried column). Once pg_stat_user_indexes shows the new one taking those scans,
-- the old one can be dropped (29 MB and one index less on every write). Not part of this change.
--
-- REVERT: DROP INDEX CONCURRENTLY IF EXISTS public.idx_pack_rips_priced_id_pulled;  (one-statement pg_cron job)

CREATE INDEX IF NOT EXISTS idx_pack_rips_priced_id_pulled
  ON public.pack_rips USING btree (id)
  INCLUDE (pull_value_usd, moments_pulled)
  WHERE (pull_value_usd IS NOT NULL);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_index i
     WHERE i.indexrelid = 'public.idx_pack_rips_priced_id_pulled'::regclass
       AND i.indisvalid AND i.indisready
  ) THEN
    RAISE EXCEPTION 'idx_pack_rips_priced_id_pulled is not valid';
  END IF;
END $$;
