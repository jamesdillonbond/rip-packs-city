-- audit_20261213: pinnacle_metadata_discovery gets a 55 s statement_timeout.
--
-- Why: /api/cron/pinnacle-metadata-backfill (hourly at :22) calls it through supabaseAdmin.rpc, so it ran
-- under service_role's 30 s. In the 72 h to 7:15 AM PT 12-13, 7 of 72 ticks died there ("discovery:
-- canceling statement due to statement timeout", 30.3 s) and did no work. Healthy ticks: 1-23 s. The
-- loose index scan over Pinnacle edition_keys alone is 2.6k buffers / 4.1 s when cold (7:15 AM PT,
-- 4 ms per read); under IO load the whole discovery crosses 30 s.
--
-- Lever: a function-level statement_timeout HIGHER than the role's applies through PostgREST (A/B 08-27,
-- docs/reference/database.md), the same fix as topshot_serial_board_targets (20261213074654). 55 s sits
-- inside the route's maxDuration of 120 s. The body is untouched.
--
-- Only caller: that route (repo grep; 0 cron.job commands, 0 pg_proc bodies name it, 12-13 7:15 AM PT).
-- ACL unchanged: ALTER FUNCTION ... SET does not touch EXECUTE grants (anon EXECUTE false, verified).
--
-- Revert: ALTER FUNCTION public.pinnacle_metadata_discovery(integer, integer, integer) RESET statement_timeout;

SET LOCAL lock_timeout = '3s';
ALTER FUNCTION public.pinnacle_metadata_discovery(integer, integer, integer) SET statement_timeout = '55s';
