-- 2026-12-11 7:37 AM PT (Cowork cloud; Trevor: "Keep going and do it all").
--
-- Eleven minutes after 20261211152643 scheduled the stored Candy market board every 15 minutes, its cost was on
-- record and the cadence was wrong for it:
--   * the first scheduled refresh (7:31:00 AM PT) took 13.5 s;
--   * a refresh by hand at 7:36 AM PT, five minutes later, took 2.8 s and 80,980 buffers, 5,683 of them read
--     from disk (2.36 s of the 2.8). So even minutes apart a refresh re-reads ~45 MB that has left the cache.
-- At 96 refreshes a day that is 5 to 20 minutes of database time and up to ~4 GB of reads, for a page that a few
-- dozen people open. The listing book underneath is swept 3-hourly, so a 15-minute copy was fresher than its
-- own source.
--
-- Hourly, at :31 (4 other jobs in that minute on 12-11). cron.schedule() by name re-times the same job (994).
-- The route's limit on the stamp's age moves with it, from 45 to 90 minutes (lib/candy/stored-market-board.ts):
-- one missed refresh, and the board is read from the live view again.
--
-- Revert: SELECT cron.schedule('rpc-candy-market-board-stored', '1,16,31,46 * * * *', 'SELECT public.refresh_candy_market_board_stored()');
--
-- Read back after apply: job 994, schedule '31 * * * *', postgres, active.

SELECT cron.schedule('rpc-candy-market-board-stored', '31 * * * *', $cron$SELECT public.refresh_candy_market_board_stored()$cron$);
