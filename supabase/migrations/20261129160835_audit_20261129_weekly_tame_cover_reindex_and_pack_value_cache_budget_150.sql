-- 20261129160835_audit_20261129_weekly_tame_cover_reindex_and_pack_value_cache_budget_150
--
-- Two scheduled-read outcomes from 2026-11-29 ~8:10 AM PT (routine trig_015pBws5qfmnot6KhYPRV35d).
--
-- (1) WEEKLY REINDEX for public.idx_tame_open_listing_seen_cover.
--     pgstatindex 11-29 8:06 AM PT: avg_leaf_density 28.69 %, leaf_fragmentation 21.24 %, 247 MB
--     (rebuilt 11-21; 43.2 % / 159 MB on 11-24). Under the ~30 % rule -> weekly rebuild.
--     (idx_pack_ev_history_listing_time 63.43 % / 81 MB: fine, not scheduled.)
--     Slot: minute :55 = quietest start minute over 24 h (20.4 s/h of pg_cron work; :58 now carries
--     job 330); hour 07 UTC = the lightest :55 hour over 7 days (114 s) and 11 PM PT is the
--     lowest-usage_events hour (14 d). Wednesday 07:55 UTC = Tuesday 11:55 PM PT (PST).
--     ONE bare statement, no SET prefix (a SET makes it a transaction block, which CONCURRENTLY
--     refuses). Runs as postgres, the table+index owner: cron_heavy has no MAINTAIN on
--     topshot_atlas_market_events and this avoids a new grant. Previous rebuilds took < 40 s.
--     Failure mode: a killed run leaves idx_tame_open_listing_seen_cover_ccnew INVALID (harmless to
--     readers); drop it with ONE bare statement:
--       DROP INDEX CONCURRENTLY IF EXISTS public.idx_tame_open_listing_seen_cover_ccnew;
--     Revert: SELECT cron.unschedule('rpc-weekly-tame-cover-reindex');
--
-- (2) rpc-wallet-pack-value-cache (job 913) budget 90 s -> 150 s.
--     pipeline_runs since 11-26 13:16Z: 37 of 75 runs had extra.over_budget > 0 (10-29 wallets left
--     for the next hour), 0 failed, 0 not-ok. Complete 58-wallet passes take 80-92 s, max run 109 s,
--     p90 97.7 s -- the 90 s budget sits inside the normal pass time. 150 s = max observed + ~40 %.
--     postgres has no role statement_timeout; the job is hourly so 150 s cannot overlap itself.
--     Revert: cron.alter_job(<jobid of rpc-wallet-pack-value-cache>,
--             command := 'CALL public.refresh_wallet_pack_value_cache(90);')

SELECT cron.schedule('rpc-weekly-tame-cover-reindex', '55 7 * * 3',
  $$REINDEX INDEX CONCURRENTLY public.idx_tame_open_listing_seen_cover$$);

SELECT cron.alter_job(
  (SELECT jobid FROM cron.job WHERE jobname = 'rpc-wallet-pack-value-cache'),
  command := $$CALL public.refresh_wallet_pack_value_cache(150);$$);
