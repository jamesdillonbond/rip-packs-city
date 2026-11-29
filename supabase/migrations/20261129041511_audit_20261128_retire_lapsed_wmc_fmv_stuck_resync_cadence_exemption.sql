-- audit_20261128_retire_lapsed_wmc_fmv_stuck_resync_cadence_exemption
--
-- 2026-11-28 (PT, evening; Claude Code cloud; Trevor: "Make sure you address this too" — the RPC Sentinel
-- WARN "Cadence Collapse: ⛔ 1 cadence exemption(s) LAPSED … wmc-fmv-stuck-resync (due 2026-11-28)").
--
-- RETIRED, NOT EXTENDED. The row (20261115175130's bridge) suppressed the cadence arm while its 14 d
-- baseline still held the pre-11-15 two-hourly rate after job 617 moved to daily. Its own evidence named the
-- exit: the median drops once >= 8 daily days sit inside [today-17, today-3), i.e. from 11-27. Read live
-- 11-28 evening with the row already lapsed (not suppressing): check_pipeline_cadence_collapse() reports
-- `degraded: []` — the lane is clean on its own. Same shape as 20260919210201: a bridge whose exit has
-- arrived is deleted, not renewed; keeping it would only hide a real collapse of this lane later.
-- The MECHANISM (cadence_exempt_lanes + the arm's suppressed/LAPSED reporting) is unchanged.
--
-- REVERT: INSERT INTO public.cadence_exempt_lanes SELECT * FROM
--   flowty_archive.audit_20261128_cadence_exempt_wmc_fmv_stuck_resync;
CREATE TABLE IF NOT EXISTS flowty_archive.audit_20261128_cadence_exempt_wmc_fmv_stuck_resync AS
  SELECT * FROM public.cadence_exempt_lanes WHERE pipeline_pattern = 'wmc-fmv-stuck-resync';
REVOKE ALL ON flowty_archive.audit_20261128_cadence_exempt_wmc_fmv_stuck_resync FROM PUBLIC, anon, authenticated;
DO $do$
BEGIN
  IF (SELECT count(*) FROM flowty_archive.audit_20261128_cadence_exempt_wmc_fmv_stuck_resync) <> 1 THEN
    RAISE EXCEPTION 'expected exactly 1 archived exemption row';
  END IF;
END
$do$;
DELETE FROM public.cadence_exempt_lanes WHERE pipeline_pattern = 'wmc-fmv-stuck-resync';
