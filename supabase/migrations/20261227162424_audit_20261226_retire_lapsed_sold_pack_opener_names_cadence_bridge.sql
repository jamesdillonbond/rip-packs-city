-- audit_20261226_retire_lapsed_sold_pack_opener_names_cadence_bridge -- BUILT 2026-12-26 ~5:15 PM PT (Claude
-- Code cloud, evening-audit thread). APPLIED 2026-12-27 8:24 AM PT as version 20261227162424 by the
-- Cowork audit thread (Trevor 6:20 AM PT: "Do what you think is best"; 8:23 AM PT: "Im here"). Handoff queue item 57.
-- Read back: 1 exemption left (candy-wallet-refresh).
--
-- WHAT. One row out of cadence_exempt_lanes: the bridge for `sold-pack-opener-names`, review_by 2026-12-26.
--
-- WHY. Sentinel 4:04 PM and 5:04 PM PT 12-26, Cadence Collapse: "1 cadence exemption(s) LAPSED and are no
-- longer suppressing: sold-pack-opener-names (due 2026-12-26, 1d ago) -- review or extend them." A lapsed row
-- floors that arm at WARN on every sweep until someone reviews it (lib/sentinel/cadence-collapse.ts: status is
-- warn when expired.length > 0, even with no lane degraded). So the arm will not clear when the lane it names
-- today (pinnacle-owner-discovery, the scan retired on 12-26) leaves its 12-hour window.
--
-- REVIEW. The row was a BRIDGE for the 2026-12-13 cadence cut (20261213152206: hourly -> every 3 h), written
-- to lapse once the 14-day baseline held only three-hourly days, "i.e. from 12-25". Read 12-26 ~5:12 PM PT:
--   it has lapsed and no longer suppresses, and both sweeps that scored the lane again did NOT name it
--     (the only lane named is pinnacle-owner-discovery);
--   pipeline_runs_daily: 8 runs a day on every day from 12-14 through 12-26; ok 8 of 8 on 12-25 and 12-26
--     (6 to 8 of 8 before; the misses are statement timeouts, last on 12-24).
-- The bridge has done its job. Same review and same statement as 20261211002549 (the sale-feed bridge).
-- Deleting a lapsed row cannot hide a lane: the row already suppresses nothing.
--
-- After apply, expect 1 exemption left (candy-wallet-refresh, review_by 2027-01-11).
-- On apply: record under the version apply_migration returns, move this file to
-- supabase/migrations/<version>_audit_20261226_retire_lapsed_sold_pack_opener_names_cadence_bridge.sql.
--
-- REVERT (the row as it stood, read 5:12 PM PT 12-26):
--   INSERT INTO public.cadence_exempt_lanes (pipeline_pattern, reason, evidence, review_by, created_at) VALUES (
--     'sold-pack-opener-names',
--     'Cadence deliberately cut 3x on 2026-12-13 (20261213152206: job 952 hourly -> every 3 h at :17). The 14 d baseline median still holds the hourly rate, so the arm reads a planned change as a collapse. Bridge only: lapses when the baseline is clean.',
--     'Sentinel 2026-12-19 10:04 AM PT: observed 8/day vs baseline 24/day, ratio 0.33. pipeline_runs_daily: 24/day through 12-12, 17 (12-13), 8/day 12-14..12-18, ok 6-8. Median drops once >= 8 three-hourly days are inside [today-17, today-3), i.e. from 12-25.',
--     '2026-12-26', '2026-12-19T19:02:10.396446+00:00');

DELETE FROM public.cadence_exempt_lanes
 WHERE pipeline_pattern = 'sold-pack-opener-names'
   AND review_by = DATE '2026-12-26';

DO $chk$
BEGIN
  IF EXISTS (SELECT 1 FROM public.cadence_exempt_lanes WHERE pipeline_pattern = 'sold-pack-opener-names') THEN
    RAISE EXCEPTION 'a sold-pack-opener-names exemption is still present (its review_by is not 2026-12-26: read it before retiring it)';
  END IF;
END $chk$;
