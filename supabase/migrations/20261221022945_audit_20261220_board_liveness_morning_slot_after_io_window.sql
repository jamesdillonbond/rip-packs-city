-- Board-liveness sweep: the morning slot moves from 3:28 AM PT (11 UTC) to 6:28 AM PT (14 UTC), out of
-- the 3–5:30 AM PT IO window (2026-12-20, Trevor: "Keep going"; inbox 2026-12-20T1935Z).
-- Why: the 3:28 AM PT sweep breached public_board_slow_count on 12-18, 12-19 and 12-20 on cold reads
-- (allday_scarcity_board 18.4 s, candy_offer_spread_board 14.2 s) that each re-read in 25–306 ms later
-- the same day — an instrument crying wolf every morning. Measured 12-18 → 12-20: no cron run longer
-- than 20 s starts 6:20–6:41 AM PT. The history capture follows its sweep (:51 of the same hours).
-- Readers: the trust metric and rpc_thp_leg_board_liveness read the LATEST state row, not a slot.
-- Revert: SELECT cron.alter_job(job_id := 288, schedule := '28 0,6,11,20 * * *');
--         SELECT cron.alter_job(job_id := 290, schedule := '51 0,6,11,20 * * *');
SELECT cron.alter_job(job_id := (SELECT jobid FROM cron.job WHERE jobname = 'rpc-public-board-liveness-sweep'), schedule := '28 0,6,14,20 * * *');
SELECT cron.alter_job(job_id := (SELECT jobid FROM cron.job WHERE jobname = 'rpc-capture-board-liveness-history'), schedule := '51 0,6,14,20 * * *');
