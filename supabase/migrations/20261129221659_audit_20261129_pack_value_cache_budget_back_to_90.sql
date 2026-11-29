-- 20261129221659_audit_20261129_pack_value_cache_budget_back_to_90
--
-- Reverts part (2) of 20261129160835: rpc-wallet-pack-value-cache (job 913) budget 150 s -> 90 s.
--
-- That migration's premise "postgres has no role statement_timeout" was true but incomplete: the job
-- logs in as postgres, which inherits the PLATFORM default statement_timeout = 120000 ms
-- (/etc/postgresql-custom/platform-defaults.conf; documented in docs/reference/database.md). The
-- timer covers the whole top-level CALL -- the per-wallet COMMITs do not re-arm it -- so a 150 s
-- budget lets a slow pass run into the 120 s kill.
--
-- Measured (cron.job_run_details, job 913):
--   budget 90  (11-28 8:16 AM -> 11-29 8:16 AM PT, 25 runs): 0 failed, 76-109 s.
--   budget 150 (11-29 9:16 AM -> 1:16 PM PT, 5 runs): 2 FAILED at exactly 120 s
--     ("canceling statement due to statement timeout", 11:16 AM and 1:16 PM PT), one at 116 s.
-- A killed run is worse than the deferral the raise was meant to remove: it also loses the
-- pipeline_runs row and that hour's portfolio_snapshots pack fill (both run after the loop).
-- Wallets deferred under budget 90 (over_budget > 0) are refreshed next hour; snapshots filled 58/58
-- every day under it (11-26..11-29).
--
-- Lever NOT taken: a SET statement_timeout prefix on the command makes it a transaction block, which
-- breaks a COMMITting procedure. If zero deferral is ever wanted, move the job to a role with a
-- higher timeout (grants needed) -- do not raise the budget past ~100 s under postgres.
--
-- Revert: SELECT cron.alter_job((SELECT jobid FROM cron.job WHERE jobname = 'rpc-wallet-pack-value-cache'),
--           command := $$CALL public.refresh_wallet_pack_value_cache(150);$$);

SELECT cron.alter_job(
  (SELECT jobid FROM cron.job WHERE jobname = 'rpc-wallet-pack-value-cache'),
  command := $$CALL public.refresh_wallet_pack_value_cache(90);$$);
