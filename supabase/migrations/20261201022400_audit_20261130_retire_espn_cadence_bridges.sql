-- 2026-11-30 · retire the two espn cadence bridges (review_by 2026-11-30). They lapsed by design ("bridge only:
-- lapses when the baseline is post-drain"); the 5:04 PM PT sentinel's Cadence arm reports no lane below its own
-- cadence with them lapsed. espn-athlete-bio 14 runs / espn-search-crosswalk 20 runs in 11-27..11-30, all ok.
-- REVERT: re-insert the two rows from the migration that created them (2026-11-12).
DELETE FROM public.cadence_exempt_lanes WHERE pipeline_pattern IN ('espn-athlete-bio', 'espn-search-crosswalk');
