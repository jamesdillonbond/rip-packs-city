-- audit_20261130_stagger_two_lanes_off_minute_four
-- 2026-11-30 (PT) — two of the three heavy pg_cron lanes that start at minute x4 move
-- to the quietest minutes of the ten-minute cycle.
--
-- Why: KnotBean's binder read took 23.6 s in prod during an x4 burst (activity review
-- 11-30). Measured 12:15 PM PT over the last 24 h (cron.job_run_details):
--   * at x4: 619 rpc-wallet-pack-pulls-lane (every 5 min, avg 21.5 s, p90 35.4 s),
--     933 rpc-topshot-rip-pricing-backlog (avg 21.9 s, p90 37.0 s) and
--     629 rpc-pinnacle-sale-serials (avg 4.7 s, p90 8.3 s) all start together.
--   * busy seconds per minute-of-ten: x5 7,567 (quietest), x8 10,150, x2 10,606,
--     x4 15,028.
-- 933 → x5 (starts after 619's x4 run ends on average); 629 → x8. Same cadence (every
-- 10 min), same commands. 933's 60/120-min watchlist is unaffected. 619 stays at x4/x9.
--
-- Revert: cron.alter_job(933, schedule => '4-54/10 * * * *');
--         cron.alter_job(629, schedule => '4-59/10 * * * *');

SELECT cron.alter_job(933, schedule => '5-55/10 * * * *');
SELECT cron.alter_job(629, schedule => '8-58/10 * * * *');
