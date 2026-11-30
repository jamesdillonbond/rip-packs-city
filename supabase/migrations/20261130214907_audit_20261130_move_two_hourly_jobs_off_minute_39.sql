-- audit_20261130_move_two_hourly_jobs_off_minute_39
-- 2026-11-30 (PT) — two hourly pg_cron jobs leave minute :39 (and :03).
--
-- Why: a 15.5 s wallet search at 1:39 PM PT 11-30 (fill_and_counts 3.4 s, acquisition_enrich
-- 9.4 s) ran while six heavy jobs started in the same minute — 704 rpc-pack-rips-chain-rekey
-- (34.5 s), 463 atlas-market-drain (31.0 s), 912 panini-pack-ev-pool (21.1 s), 469
-- topshot-moments-hydrate-chain (16.7 s), 619 wallet-pack-pulls-lane (16.4 s), 853
-- market-pulse-cache (9.3 s) — beside 795 panini-offer-spread (:38, 97 s). 463/469/619/853 are
-- frequent lanes that must land on :39 by their cadence; the two HOURLY ones need not.
-- Busy seconds per minute-of-hour, last 24 h: :03 3,746 · :39 2,626 · :13 1,078 · :43 1,334 ·
-- :53 1,161. (x5 and x8 were skipped: jobs 933 / 629 moved there earlier today.)
--
--   704 rpc-pack-rips-chain-rekey  '3,39'  → '13,43'  (keeps its 30-min spacing; cursor-based
--       and idempotent per 20261123035939, so the minute carries no ordering)
--   912 panini-pack-ev-pool        '39'    → '53'     (no stated ordering dependency)
-- Same commands, same cadence.
--
-- Revert: cron.alter_job(704, schedule => '3,39 * * * *'); cron.alter_job(912, schedule => '39 * * * *');

SELECT cron.alter_job(704, schedule => '13,43 * * * *');
SELECT cron.alter_job(912, schedule => '53 * * * *');
