-- audit_20261206_retire_soccer_exemption_and_pinnacle_twins_backup
--
-- Two held writes from the 12-05 day session, approved by Trevor 12-06 ~9:55 AM PT ("Run both").
--
-- 1. cadence_exempt_lanes 'panini-soccer-season-lines': a bridge added 2026-11-30 while the 14-day baseline still
--    held the launch drain (105 runs 11-26, 61 on 11-27). review_by 2026-12-04 has passed and the lane has run
--    2/day, every run ok, since 11-28, so the baseline is post-drain and the exemption has nothing left to bridge.
--    Revert: INSERT INTO public.cadence_exempt_lanes (pipeline_pattern, reason, evidence, review_by, created_at)
--      VALUES ('panini-soccer-season-lines', '<reason>', '<evidence>', '2026-12-04', '2026-11-30 13:10:38.877213+00');
--      (the full reason/evidence text is in the 12-06 ledger entry).
-- 2. pinnacle_sales_studio_twins_20260928: the 09-28 backup of the studio-twin rows, 25,795 rows / 9.7 MB, no
--    dependent objects, past its 10-29 keep date. IRREVERSIBLE (no copy kept).
set local lock_timeout = '3s';

DELETE FROM public.cadence_exempt_lanes WHERE pipeline_pattern = 'panini-soccer-season-lines';

DROP TABLE public.pinnacle_sales_studio_twins_20260928;
