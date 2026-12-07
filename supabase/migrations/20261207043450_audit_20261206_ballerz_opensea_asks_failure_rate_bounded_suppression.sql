-- audit_20261206_ballerz_opensea_asks_failure_rate_bounded_suppression
--
-- 2026-12-06 ~8:35 PM PT (Cowork cloud, attended; Trevor: "Keep going").
--
-- `ballerz-opensea-asks` failure_rate HIGH ("6/6 runs failed (100.0%)") pools six build-day runs by hand
-- (2:24 to 3:53 PM PT 12-06) from BEFORE the lane had an OpenSea key: three page reads refused HTTP 403 and
-- three free-tier key calls refused HTTP 429, both approaches since removed. With OPENSEA_API_KEY set, the
-- first run (8:12 PM PT) was ok. The lane is daily, so the streak clear (20 ok runs) cannot fire; the reading
-- corrects itself at 00:00 UTC 12-09 (4 PM PT 12-08), when 12-06 UTC leaves the 3-UTC-day window. This row
-- expires at exactly that instant. The cadence watch (detect_stalled_pipelines) does not read this table.
--
-- REVERT: DELETE FROM public.pipeline_alert_suppression WHERE pipeline = 'ballerz-opensea-asks';
-- No function is created in this file.

DO $premise$
DECLARE v_fail_since int; v_ok_since int;
BEGIN
  SELECT count(*) FILTER (WHERE ok IS NOT TRUE), count(*) FILTER (WHERE ok) INTO v_fail_since, v_ok_since FROM public.pipeline_runs
   WHERE pipeline = 'ballerz-opensea-asks' AND started_at >= '2026-12-07T04:00:00Z';
  IF v_fail_since > 0 OR v_ok_since < 1 THEN
    RAISE EXCEPTION 'premise false: % failed, % ok ballerz-opensea-asks runs since the key was set', v_fail_since, v_ok_since;
  END IF;
END
$premise$;

INSERT INTO public.pipeline_alert_suppression (pipeline, reason, added_at, expires_at) VALUES (
  'ballerz-opensea-asks',
  'Pooled across a FIX, not a live failure. All 6 ok=false rows are build-day runs by hand on 2026-12-06 between 2:24 and 3:53 PM PT, before the lane had an OpenSea key: 3 x "17 of 17 OpenSea page(s) unread" (page read, HTTP 403 from Vercel, removed) and 3 x "opensea key: HTTP 429 api.opensea.io/auth/keys" (free-tier key call, removed). Trevor set OPENSEA_API_KEY ~8:08 PM PT; the first run with it (8:12 PM PT) was ok: 4 listings read, complete book, 1 ask written. PREDICATE (re-check it): zero ok=false ballerz-opensea-asks rows since 2026-12-07T04:00Z. WHAT IS NOT LOST: detect_stalled_pipelines() does not read this table, so the cadence watch (1,620 min silent / 3,060 min without a success) still pages; the 12-07 10:13 AM PT scheduled task reads the first scheduled run directly. RESIDUAL, accepted: a failed scheduled run on 12-07 or 12-08 is not shown by the failure_rate arm (a daily lane never reaches that arm''s 5-run floor on its own anyway). EXPIRES 2026-12-09 00:00 UTC (4 PM PT 12-08), the instant 12-06 UTC leaves the 3-UTC-day window. Revert: DELETE FROM public.pipeline_alert_suppression WHERE pipeline = ''ballerz-opensea-asks'';',
  now(),
  '2026-12-09T00:00:00Z'
);
