-- audit_20261128_zero_yield_suppression_right_table
--
-- 2026-11-28 (PT, evening; Claude Code cloud) — CORRECTS 20261129041801, same session, minutes later.
-- That migration put the paused atlas-ownership-stage claim in public.pipeline_alert_suppression, but
-- check_zero_yield_lanes() reads public.pipeline_zero_yield_suppressions (read from its source after the
-- arm still listed the lane). The misplaced row is removed; the claim moves to the table the arm reads.
--
-- ⚠ pipeline_zero_yield_suppressions has NO expires_at, so this row cannot lapse by itself. The age gate
-- is therefore in the reason and in docs/overnight/focus.md: DELETE IT ON/AFTER 2026-12-07 (by then the
-- 7-day window holds none of the pre-pause runs and the arm no longer sees the lane), or AT ONCE if job
-- 894 is re-activated (a re-seeded lane must be able to page on zero yield).
--
-- REVERT: DELETE FROM public.pipeline_zero_yield_suppressions WHERE pipeline = 'atlas-ownership-stage';
DELETE FROM public.pipeline_alert_suppression WHERE pipeline = 'atlas-ownership-stage';
INSERT INTO public.pipeline_zero_yield_suppressions (pipeline, reason, added_at, added_by)
VALUES (
  'atlas-ownership-stage',
  'PAUSED, NOT DEAD (2026-11-28, 20261129041411): one-shot #261 Atlas backfill finished 11-20 (41,740 / 41,740 ok); job 894 paused 11-28 evening; the arm still counts pre-pause no-op runs in its 7-day window. PREDICATE: cron.job rpc-atlas-ownership-stage active = false AND atlas_ownership_stage has 0 pending/in_flight rows. DELETE THIS ROW ON/AFTER 2026-12-07, or at once if job 894 is re-activated.',
  now(),
  'claude-code-cloud 2026-11-28'
)
ON CONFLICT DO NOTHING;
