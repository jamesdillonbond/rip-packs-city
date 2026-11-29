-- audit_20261128_suppress_zero_yield_paused_atlas_ownership_stage
--
-- 2026-11-28 (PT, evening; Claude Code cloud) — follow-up to 20261129041411, which PAUSED job 894
-- (rpc-atlas-ownership-stage) because its one-shot backfill finished 11-20. check_zero_yield_lanes()
-- counts the last 7 days of runs (min_runs 50), so the ~10,000 no-op runs from BEFORE the pause keep the
-- lane on the Sentinel's Zero-Yield list until they age out — although the lane can no longer run.
--
-- A SUPPRESSION IS A CLAIM, so this one is gated on its own age: it expires 2026-12-07 00:00 PT, the
-- first day the 7-day window holds none of the pre-pause runs; after that the arm stops seeing the lane
-- with no row at all. PREDICATE THAT JUSTIFIES THE ROW (re-check it, do not trust this text):
-- (1) cron.job 'rpc-atlas-ownership-stage' active = false; (2) atlas_ownership_stage has 0 rows in
-- status pending / in_flight. If either is false the lane is live again and this row must go.
--
-- REVERT: DELETE FROM public.pipeline_alert_suppression WHERE pipeline = 'atlas-ownership-stage';
INSERT INTO public.pipeline_alert_suppression (pipeline, reason, added_at, expires_at)
VALUES (
  'atlas-ownership-stage',
  'PAUSED, NOT FAILING (2026-11-28, 20261129041411): one-shot #261 Atlas backfill finished 11-20 (41,740 / 41,740 ok); job 894 paused 11-28 evening. The Zero-Yield arm still counts the pre-pause no-op runs in its 7-day window. PREDICATE: cron.job rpc-atlas-ownership-stage active = false AND atlas_ownership_stage has 0 pending/in_flight rows — if either fails, delete this row. Expires when the window clears.',
  now(),
  '2026-12-07 00:00:00-08'
)
ON CONFLICT DO NOTHING;
