-- audit_20261214_enable_top_collector_census_lane
--
-- 2026-12-14 ~10:57 AM PT (Cowork; Trevor: "Fix it all"). The Top Collector census lane was DISABLED on
-- 11-27 "until a controlled first run after the 12-14 credit reset: Golazos first, read its
-- executionCostCredits, then the rest". Today: the Analyst cycle reset (12-14 → 01-14 UTC, ~280 / 4,000
-- used), dune-proxy now serves POST /upload_csv (code deployed from the dashboard editor, version
-- 9e38f0f6) and its allowlist carries 9205180 / 9205183 / 9205184 / 9205185. Enabling = the go-ahead for
-- that first run, dispatched for laliga-golazos only.
--
-- REVERT: UPDATE public.dune_budget_allocation SET enabled = false WHERE pipeline = 'top-collector-census-dune';
UPDATE public.dune_budget_allocation
   SET enabled = true,
       note = note || ' | 2026-12-14 ~10:57 AM PT (Cowork): ENABLED for the controlled first run (Golazos first). REVERT: enabled=false.',
       updated_at = now()
 WHERE pipeline = 'top-collector-census-dune' AND enabled = false;

DO $chk$
BEGIN
  IF (SELECT enabled FROM public.dune_budget_allocation WHERE pipeline = 'top-collector-census-dune') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'post-condition: census lane not enabled';
  END IF;
END
$chk$;
