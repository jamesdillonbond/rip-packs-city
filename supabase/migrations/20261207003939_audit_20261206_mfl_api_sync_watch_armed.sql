-- audit_20261206_mfl_api_sync_watch_armed
--
-- Arms the cadence watch staged inactive by 20261206193132. The first SCHEDULED reader run that
-- completed with nobody attending started 4:12 PM PT and finished 4:34 PM PT on 2026-12-06
-- (3,654 listings in the 3-day census, 437 Player reads). It was the scheduled session's second
-- attempt: its 3:48 PM attempt wrote 3,633 listings and ~300 Player reads and never finished.
-- The lane runs 3:47 PM and 9:47 PM PT, so the longest scheduled gap is 18 h (1,080 min) against
-- max_silent_minutes 1,200.
-- Revert: update public.pipeline_cadence_watchlist set is_active = false where pipeline = 'mfl-api-sync';
-- No function is created in this file.

update public.pipeline_cadence_watchlist
   set is_active = true,
       notes = 'Armed 2026-12-06 4:40 PM PT after the first scheduled run completed unattended (started 4:12 PM PT, finished 4:34 PM PT: 3,654 listings, 437 Player reads; the same session''s 3:48 PM attempt did not finish). MFL API reader run in Trevor''s Chrome by a scheduled task at 3:47 PM and 9:47 PM PT (one row per finished run; ok = the 3-day listings census completed). 1,800 min without success = the 30 h after which /mfl/market stops showing listings.'
 where pipeline = 'mfl-api-sync';
