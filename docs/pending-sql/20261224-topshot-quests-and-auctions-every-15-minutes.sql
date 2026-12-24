-- PENDING, NOT APPLIED (written 2026-12-24 ~11:06 AM PT, claude.ai cloud chat). apply_migration was refused by the
-- session's auto-mode check and is waiting on Trevor's yes. Best applied before 12-25 9:00 AM PT.
-- TO APPLY: as one migration under the name on the next comment line, then commit it to supabase/migrations without this block.

-- audit_20261224_topshot_quests_and_auctions_read_every_15_minutes
--
-- Schedules only; no function changes.
--
-- WHY: Deck the Hoops opens 12-25 9:00 AM PT with seven early-access quests and seven trade-in auctions, open five days.
--   Quests: asked at :41, stored at :44, so a 9:00 quest reaches /nba-top-shot/challenges at 9:44.
--   Auctions: each tick stores what the tick before asked for, and asks for the eligible values of at most TWO auctions.
--   Hourly, the 9:00 auctions are listed at 10:56 AM and the last of the seven gets its values about 2:56 PM.
-- NEW: quests asked at :05/:20/:35/:50 and stored three minutes later (visible by 9:08); auctions at :11/:26/:41/:56
--   (listed by 9:26, all seven valued by about 10:26).
-- COST (cron.job_run_details, 3 days to 12-24): 771 avg 0.23 s, 772 avg 1.63 s (max 17.2), 1040 avg 0.32 s, so about
--   3 more minutes of database time a day, and 8 to 10 requests an hour to Top Shot's documented public API instead of 2 to 4.
-- The cadence watchlist rows (180 minutes silent) stay.
--
-- REVERT: the same three calls with '41 * * * *', '44 * * * *' and '56 * * * *'.

SELECT cron.schedule('rpc-topshot-challenges-atlas-begin', '5,20,35,50 * * * *', $c$SELECT public.ingest_topshot_challenges_atlas_begin()$c$);
SELECT cron.schedule('rpc-topshot-challenges-atlas-collect', '8,23,38,53 * * * *', $c$SELECT public.ingest_topshot_challenges_atlas_collect()$c$);
SELECT cron.schedule('rpc-topshot-atlas-auctions', '11,26,41,56 * * * *', $c$SELECT public.topshot_atlas_auctions_tick()$c$);
