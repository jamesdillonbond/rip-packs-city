-- audit_20261225_pinnacle_owner_discovery_backward_scan_finished
--
-- APPLIED 2026-12-26 7:46 AM PT (Claude Code cloud, evening-audit thread) on Trevor's "Fix it all" of ~7:43 AM PT;
-- production recorded it as version 20261226154619. The "Written" and "When applied" lines below are as queued.
-- The workflow change named below went in with the commit that added this file.
-- Written 2026-12-25 ~4:20 PM PT (Claude Code cloud, evening-audit thread). Auto mode refused the
-- apply_migration call at 4:21 PM PT, so this waits for his word; nothing else was tried.
-- When applied: name the migration audit_20261225_pinnacle_owner_discovery_backward_scan_finished, copy this
-- file to supabase/migrations/<recorded version>_<that name>.sql, and apply the workflow change beside it
-- (docs/pending-sql/20261225-pinnacle-owner-discovery-backward-scan-finished.workflow.patch, `git apply`).
--
-- WHY. The sentinel's Zero-Yield Lanes arm named pinnacle-owner-discovery at 4:04 PM PT: 515 runs in 7 days,
-- last find 12-18. Re-derived live:
--   * flow_backfill_progress 'pinnacle-deposit-scan' last_processed_height = 137,390,290. The access node's
--     oldest block is 137,390,342 (2025-12-29). The backward walk is finished: no older block can be read.
--   * Every run logs "chunk 137390040-137390289 err: events 137390040-137390289 HTTP 404" (function_logs,
--     read 4:09 PM PT), holds the cursor, and reports ok = true with extra.blocks_scanned = 0. 76 runs a day,
--     0 rows, on every day from 12-19 (pipeline_runs_daily; 4,477 rows on 12-18, ~9,000 a day before that).
--   * 20261203014606 said "AT THE FLOOR ... runs go ok=false. That is the cue to unschedule this job". The cue
--     never came: the function catches the failed chunk and breaks out of its loop, so the run is recorded ok.
--   * New deposits are the forward lane's (pinnacle-owner-discovery-forward: 155 runs, 34,984 rows in 73 h).
--     Nothing waits on the backward scan: 486 of the 487 pinnacle_sales rows with edition_id NULL already
--     have an owner row, and none was sold before the floor.
--
-- WHAT (the 20261009195532 shape, which retired ingest-pinnacle-mints-backfill at the same floor).
--   (1) pg_cron rpc-pinnacle-owner-discovery deactivated (kept, not unscheduled, so the revert is one call).
--       check_edge_lane_observability joins on cron.job.active, so its edge_lane_watch row is not reported.
--   (2) pipeline_cadence_watchlist row deactivated: with no caller left the lane goes silent by design
--       (.github/workflows/pinnacle-owner-discovery.yml drops its owner-discovery step in the same commit).
--   (3) One pipeline_zero_yield_suppressions row, so the arm stops naming a lane that is finished.
--       It is true for as long as the job stays inactive; the REVERT below removes it.
--
-- anon-exec: n/a (no function created or replaced).
-- REVERT:
--   SELECT cron.alter_job((SELECT jobid FROM cron.job WHERE jobname = 'rpc-pinnacle-owner-discovery'), active := true);
--   UPDATE public.pipeline_cadence_watchlist SET is_active = true WHERE pipeline = 'pinnacle-owner-discovery';
--   DELETE FROM public.pipeline_zero_yield_suppressions WHERE pipeline = 'pinnacle-owner-discovery';
DO $mig$
DECLARE v_cursor bigint;
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-pinnacle-owner-discovery') <> 1 THEN
    RAISE EXCEPTION 'expected exactly 1 rpc-pinnacle-owner-discovery job';
  END IF;

  -- Refuse to retire a scan that still has blocks to read.
  SELECT last_processed_height INTO v_cursor
    FROM public.flow_backfill_progress WHERE id = 'pinnacle-deposit-scan';
  IF v_cursor IS NULL OR v_cursor > 137390342 THEN
    RAISE EXCEPTION 'pinnacle-deposit-scan cursor % is above the access-node floor 137390342: not finished', v_cursor;
  END IF;

  PERFORM cron.alter_job(
    (SELECT jobid FROM cron.job WHERE jobname = 'rpc-pinnacle-owner-discovery'), active := false);
END $mig$;

UPDATE public.pipeline_cadence_watchlist
   SET is_active = false,
       notes = notes || ' | RETIRED 2026-12-25: the backward Deposit scan reached the access-node floor (cursor 137390290, floor 137390342); pg_cron job rpc-pinnacle-owner-discovery deactivated and the GitHub workflow step removed, so silence is by design.'
 WHERE pipeline = 'pinnacle-owner-discovery';

INSERT INTO public.pipeline_zero_yield_suppressions (pipeline, reason, added_by) VALUES
('pinnacle-owner-discovery',
 'FINISHED + DEACTIVATED, measured 2026-12-25 ~4:15 PM PT. The backward Pinnacle.Deposit scan reached the access-node floor: flow_backfill_progress pinnacle-deposit-scan = 137390290 and the node serves from block 137390342 (2025-12-29). Every run since 12-19 logged "chunk 137390040-137390289 err: events 137390040-137390289 HTTP 404", held the cursor and reported ok with blocks_scanned 0 (76 runs a day, 0 rows; 4,477 rows on 12-18). pg_cron job rpc-pinnacle-owner-discovery was deactivated in the migration that added this row, and the GitHub workflow step that also called the function was removed. New deposits are the forward lane''s (pinnacle-owner-discovery-forward: 34,984 rows in the 73 h before). RE-CHECK CONDITION: remove this row if the job is re-activated.',
 'claude-code-cloud 2026-12-25 evening-audit')
ON CONFLICT (pipeline) DO NOTHING;

DO $chk$
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-pinnacle-owner-discovery' AND NOT active) <> 1 THEN
    RAISE EXCEPTION 'rpc-pinnacle-owner-discovery still active';
  END IF;
  IF (SELECT count(*) FROM public.pipeline_cadence_watchlist
       WHERE pipeline = 'pinnacle-owner-discovery' AND NOT is_active) <> 1 THEN
    RAISE EXCEPTION 'cadence watchlist row not deactivated';
  END IF;
  IF (SELECT count(*) FROM public.pipeline_zero_yield_suppressions
       WHERE pipeline = 'pinnacle-owner-discovery') <> 1 THEN
    RAISE EXCEPTION 'suppression row not written';
  END IF;
  -- The forward lane's watch must be untouched.
  IF (SELECT count(*) FROM public.pipeline_cadence_watchlist
       WHERE pipeline = 'pinnacle-owner-discovery-forward' AND is_active) <> 1 THEN
    RAISE EXCEPTION 'forward lane watch row changed';
  END IF;
END $chk$;
