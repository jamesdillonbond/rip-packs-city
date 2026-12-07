-- audit_20261206_retire_lapsed_allday_drop_windows_cadence_exemption
--
-- 2026-12-06 (PT, ~8:00 PM; Claude Code cloud; Trevor forwarded the RPC Sentinel WARN "Cadence Collapse:
-- ⛔ 1 cadence exemption(s) LAPSED … allday-drop-windows (due 2026-12-06)" with "Work on these").
--
-- RETIRED, NOT EXTENDED. The row bridged the cadence arm while its 14 d baseline still held the 5-minute rate
-- that job 623 ran before 11-24 (20261125050221 moved it to refresh_allday_drop_windows_from_atlas() every
-- 30 min). Its own evidence named the exit: the median drops once >= 8 thirty-minute days sit inside
-- [today-17, today-3), i.e. from 12-06. Read live 12-06 ~8:00 PM PT with the row already lapsed (not
-- suppressing): check_pipeline_cadence_collapse() reports `degraded: []`, and the lane ran 48/48 ok on 12-04
-- and 12-05 and 40/40 on 12-06 to that point. Same shape as 20261129041511: a bridge whose exit has arrived
-- is deleted, not renewed; keeping it would only hide a real collapse of this lane later.
-- The Pipeline Silence watch for the lane (60 silent min, 20261125050221) is untouched.
--
-- REVERT: INSERT INTO public.cadence_exempt_lanes SELECT * FROM
--   flowty_archive.audit_20261206_cadence_exempt_allday_drop_windows;
CREATE TABLE IF NOT EXISTS flowty_archive.audit_20261206_cadence_exempt_allday_drop_windows AS
  SELECT * FROM public.cadence_exempt_lanes WHERE pipeline_pattern = 'allday-drop-windows';
REVOKE ALL ON flowty_archive.audit_20261206_cadence_exempt_allday_drop_windows FROM PUBLIC, anon, authenticated;
DO $do$
BEGIN
  IF (SELECT count(*) FROM flowty_archive.audit_20261206_cadence_exempt_allday_drop_windows) <> 1 THEN
    RAISE EXCEPTION 'expected exactly 1 archived exemption row';
  END IF;
END
$do$;
DELETE FROM public.cadence_exempt_lanes WHERE pipeline_pattern = 'allday-drop-windows';
