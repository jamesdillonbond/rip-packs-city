-- 2026-12-14 (Claude Code cloud, ~6:15 PM PT; Trevor: "Work through anything left unresolved").
--
-- WHY. backfill-offer-fill-sales gained a Vercel cron on 12-13 (commit 34bafcceb, "9,24,39,54 * * * *",
-- ?sync=1). Measured since: 79 Vercel-slot runs from 10:24 PM PT 12-13 to 5:54 PM PT 12-14, 0 failed,
-- cursor advanced on every one, 1-9 s each. The GHA workflow stays as a backup (13 runs in the same
-- window, landing ~4 min after the Vercel slot).
--
-- The watch was seeded 09-04 for GitHub's delivery (~5/day, gaps up to 321 min): 963 silent / 1926
-- without success. At that size a dead Vercel cron stays invisible for ~16 h, because the GHA backup's
-- sparse ticks keep resetting the silence clock. Rescaled to the 15-min period: 60 min silent (4 missed
-- ticks — GHA's own 3-7 h gaps cannot hold it quiet) and 120 min without success. Severity stays info.
--
-- Revert: UPDATE public.pipeline_cadence_watchlist SET max_silent_minutes = 963, max_minutes_without_success = 1926
--         WHERE pipeline = 'backfill-offer-fill-sales';
UPDATE public.pipeline_cadence_watchlist
   SET max_silent_minutes = 60,
       max_minutes_without_success = 120,
       notes = notes || ' | 2026-12-14: rescaled to the Vercel cron (9,24,39,54, since 34bafcceb on 12-13): 60 silent / 120 without success; the GHA workflow is now the backup.'
 WHERE pipeline = 'backfill-offer-fill-sales'
   AND max_silent_minutes = 963;
