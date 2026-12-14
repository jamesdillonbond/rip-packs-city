-- audit_20261213_dune_budget_unpaused_new_cycle
--
-- WHAT: the Dune Analyst cycle reset (getUsage ~5:01 PM PT 2026-12-13: billing period 2026-12-14 00:00 UTC
-- -> 2027-01-14 00:00 UTC, 7.9 / 4,000 credits used). Unpause so the #190 hop lane can page the already-paid
-- result of query 9129613 (execution 01M7FVKJ3ECV58KPMVTV7H3T77). No query is executed by this change.
--
-- REVERT: UPDATE public.dune_budget_state SET paused = true WHERE id = 1;

UPDATE public.dune_budget_state
   SET paused = false,
       note = note || ' | 2026-12-13 ~5:02 PM PT: paused false — new Analyst cycle (billing period 2026-12-14 -> 2027-01-14 UTC, 7.9 / 4,000 used). Purpose: #190 step 3 hop lane reads the stored result of 9129613 exec 01M7FVKJ3ECV58KPMVTV7H3T77 (no re-run). REVERT: paused=true.',
       updated_at = now()
 WHERE id = 1;
