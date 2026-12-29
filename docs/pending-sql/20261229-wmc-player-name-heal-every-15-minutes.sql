-- PREPARED 2026-12-29, NOT RUN. Waits for Trevor's yes with the other files here.
--
-- pg_cron 834 (rpc-wmc-player-names-follow-catalog-daily) re-reads ~20,000 cached wallet rows every
-- 5 minutes and corrects about 100 names a day. While its cursor is in the big Top Shot keys a tick takes
-- 20-36 s: 22 minutes of database time and 4.6 GB from disk between 9:13 PM and 12:27 AM PT on 12-28/29.
-- Every 15 minutes a full pass takes about three days instead of one. New rows already get their name
-- when they are written, so only a renamed or re-linked player waits longer.
-- Its watch (pipeline_cadence_watchlist, 1,560 minutes) needs no change.
--
-- REVERT: SELECT cron.alter_job(834, schedule := '2-59/5 * * * *');

SELECT cron.alter_job(834, schedule := '2,17,32,47 * * * *');
