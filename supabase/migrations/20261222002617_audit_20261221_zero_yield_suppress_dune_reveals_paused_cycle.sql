-- audit_20261221_zero_yield_suppress_dune_reveals_paused_cycle
--
-- 2026-12-21 ~4:30 PM PT (Claude Code cloud session; Trevor: "Keep going" / "Don't stop").
--
-- The Sentinel's 4:04 PM PT run reads WARN on one Zero-Yield lane: stage-topshot-acquisitions-dune-reveals
-- (162 runs, last find 12-14). It is a CONFIGURED STOP, not a stall: every run since 12-16 returns ok with
-- extra.paused = true, because dune_budget_state.paused = true — the Dune Analyst cycle is spent (402s from
-- 12-14 10:44 PM PT) and Trevor declined a credit purchase (no infra spend pre-revenue; ledger 12-16). The
-- state's own note: resume after the cycle reset 2027-01-14 00:00 UTC = Jan 13 4 PM PT.
-- Same pattern and precedent as sales-seller-recovery-dune ("CONFIGURED STOP, NOT A STALL").
--
-- REVERT: DELETE FROM public.pipeline_zero_yield_suppressions WHERE pipeline = 'stage-topshot-acquisitions-dune-reveals';

INSERT INTO public.pipeline_zero_yield_suppressions (pipeline, reason, added_at, added_by)
VALUES (
  'stage-topshot-acquisitions-dune-reveals',
  'CONFIGURED STOP, NOT A STALL, measured 2026-12-21 ~4:28 PM PT. Every run since 12-16 is ok with extra.paused = true and loader_calls 0: dune_budget_state.paused = true because the Dune Analyst cycle is spent (402s since 12-14 10:44 PM PT) and Trevor declined a credit purchase on 12-16. Last find 12-14 (the 106,602-row reveal import). RE-CHECK CONDITION: remove this row once dune_budget_state.paused is false (planned after the cycle reset 2027-01-14 00:00 UTC = Jan 13 4 PM PT) — from then a zero here is a real stall, not the pause. Note: the reveals re-execute also needs Dune query 9302464 saved as non-temp (ledger 12-14 3:17 PM PT).',
  now(),
  'claude-code cloud session (Trevor: "Keep going")'
)
ON CONFLICT (pipeline) DO NOTHING;
