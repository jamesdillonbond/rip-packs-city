-- audit_20261128_pause_finished_atlas_ownership_stage
--
-- 2026-11-28 (PT, evening; Claude Code cloud; Trevor: "Make sure you address this too" — the RPC Sentinel
-- WARN "Zero-Yield Lanes: atlas-ownership-stage (10092 runs, last find 2026-11-21)").
--
-- The alarm is RIGHT. `rpc-atlas-ownership-stage` (20261119053000) is a ONE-SHOT, review-only backfill:
-- seeded once on 11-18 (41,740 saved-wallet holdings with no dated acquisition row), drained at 15 NFTs a
-- minute, and FINISHED 11-20 8:25 PM PT — all 41,740 rows `ok`, 0 pending / in_flight / failed. Nothing
-- re-seeds it (no job calls seed_atlas_ownership_stage), so since 11-21 it has run every minute with an
-- empty queue: ~1,440 no-op runs a day, each a pipeline_runs row.
--
-- PAUSED, NOT REMOVED. The staged data waits on Trevor's review before any import into
-- moment_acquisitions (#261), and a future re-seed (seed_atlas_ownership_stage) would want this lane back.
-- cron.alter_job keeps the job, its command and its schedule; only `active` changes. The table, the
-- functions and v_atlas_ownership_stage_summary are untouched. The lane is not on the cadence watchlist
-- and has no suppression row, so pausing it trades the zero-yield WARN for nothing else.
--
-- REVERT (after a re-seed): SELECT cron.alter_job(job_id := (SELECT jobid FROM cron.job
--   WHERE jobname = 'rpc-atlas-ownership-stage'), active := true);
DO $do$
DECLARE v_id bigint;
BEGIN
  SELECT jobid INTO v_id FROM cron.job WHERE jobname = 'rpc-atlas-ownership-stage';
  IF v_id IS NULL THEN RAISE EXCEPTION 'rpc-atlas-ownership-stage not found'; END IF;
  IF EXISTS (SELECT 1 FROM public.atlas_ownership_stage WHERE status IN ('pending', 'in_flight')) THEN
    RAISE EXCEPTION 'atlas_ownership_stage still has pending/in_flight rows — not finished, not pausing';
  END IF;
  PERFORM cron.alter_job(job_id := v_id, active := false);
END
$do$;
