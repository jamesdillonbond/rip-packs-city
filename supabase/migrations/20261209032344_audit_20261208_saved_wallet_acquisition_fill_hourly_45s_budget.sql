-- audit_20261208_saved_wallet_acquisition_fill_hourly_45s_budget — 2026-12-08 ~7:25 PM PT (Claude chat session,
-- attended; Trevor "Keep going"; acts on inbox 2026-12-08T1910Z).
--
-- pg_cron 886 `rpc-saved-wallet-acquisition-fill` ran every 2 h with a 90 s budget under the 120 s pg_cron cap. The
-- function checks its budget only BETWEEN (wallet, collection) pairs, so a run ends at budget + one pair. Per-pair
-- times read from the gaps between consecutive saved_wallet_acquisition_fill_state.last_run_at stamps (220 pairs):
-- p50 0.15 s, p90 11.3 s, max 44.2 s (0xbd94…, Top Shot, 16k held); 8 pairs over 25 s. A heavy pair started after
-- second ~76 crosses 120 s and the whole run is killed — and rolled back, so every pair it finished is redone next
-- tick. Killed 12-07 and 12-08 10:41 AM PT; a kill writes no pipeline_runs row (only cron.job_run_details sees it).
--
-- Change: hourly at :41 with a 45 s budget. Same daily work (24 x 45 s = 12 x 90 s), same ~18 h lap of all 229 pairs,
-- and the worst measured pair ends by ~89 s, 31 s inside the cap. No cap raised; the function is unchanged.
-- Odd hours at :38-:45 carry no heavier cron load than the even hours (3 d: avg 3.2 s vs 4.3 s, 0 vs 1 failure).
--
-- Revert (the 2026-11-15 schedule, 20261115034000):
--   SELECT cron.schedule('rpc-saved-wallet-acquisition-fill', '41 */2 * * *', <the same command with (90)>);
SELECT cron.schedule('rpc-saved-wallet-acquisition-fill', '41 * * * *', $cmd$
SELECT public.log_pipeline_run('saved-wallet-acquisition-fill', now(),
  (x.r->>'pairs')::int,
  (x.r->>'a_buys')::int + (x.r->>'b_unknown_to_buy')::int + (x.r->>'c_pulls')::int,
  0, (x.r->>'errors')::int = 0, x.r->>'last_error', NULL, NULL, NULL, x.r)
FROM (SELECT public.refresh_saved_wallet_acquisitions(45) AS r) x
$cmd$);
