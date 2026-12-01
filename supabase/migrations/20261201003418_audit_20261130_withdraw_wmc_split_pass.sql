-- audit_20261130_withdraw_wmc_split_pass
-- 2026-11-30 (PT) — withdraws remap_topshot_split_wmc_resolved_subeditions (created by
-- 20261201002232, same evening, never called by any route or schedule).
--
-- Why: its premise was wrong. The 1,562 Top Shot cache rows on a Standard key with a resolved
-- parallel were all RESOLVED ON 11-30 (1,418/1,418 in the measured chunk: resolved_at 11-30,
-- every cache row created before that) — i.e. the daily drain's on-chain resolve ran after that
-- day's split step, not a split that skips the wallet cache. Positive control: calling
-- remap_topshot_split_resolved_subeditions(1000) by hand at ~4:45 PM PT moved wmc_split = 986.
-- The new pass also cost ~115 s / 4.2M buffers per call (a full merge of 372k parallels against
-- 2.4M cache rows), more than the step it would have duplicated.
--
-- Revert: re-apply 20261201002232.

DROP FUNCTION IF EXISTS public.remap_topshot_split_wmc_resolved_subeditions(integer);
