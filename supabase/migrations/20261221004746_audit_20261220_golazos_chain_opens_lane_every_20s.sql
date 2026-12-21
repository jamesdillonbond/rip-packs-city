-- Golazos chain opens lane (jobid 1058): every 20 seconds instead of every minute (2026-12-20,
-- Trevor: "Keep going"). Measured 4:36–4:47 PM PT: 40 reads a tick, 0 throttled, 0 failed, 0.5–1.0 s
-- a run, so the Flow REST node has room. Three ticks a minute (120 windows) clears the ~31.7k-window
-- backlog to 10-06 in ~4.5 h instead of ~13 h, and this week's blocks in ~15 min. The advisory lock
-- in the function keeps runs from overlapping. Steady state after the backlog: ~1 new window per
-- 3 minutes, so most ticks dispatch only the sealed-head read.
-- Revert: SELECT cron.alter_job(job_id := (SELECT jobid FROM cron.job WHERE jobname = 'rpc-golazos-chain-opens-lane'), schedule := '* * * * *');
SELECT cron.alter_job(job_id := (SELECT jobid FROM cron.job WHERE jobname = 'rpc-golazos-chain-opens-lane'), schedule := '20 seconds');
