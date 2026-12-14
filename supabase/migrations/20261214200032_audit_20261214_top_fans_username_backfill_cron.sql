-- audit_20261214_top_fans_username_backfill_cron
--
-- Top Fans boards name their owners through queue_top_collector_usernames(collection_id) (20261128010040),
-- which dispatches at most 60 Atlas requests × 20 wallets = 1,200 owners per call and is called only by a
-- census FINALIZE — once a month per collection. The first full census (12-14) left 1,220 Top Shot and
-- 1,246 All Day leaderboard owners never even asked for a username: those rows render as raw addresses
-- until the NEXT month's run, which is capped again.
--
-- This job calls the same function hourly for every collection with a census board. It is self-limiting:
-- it only picks owners with no wallet_usernames row, or with no username and no attempt in 14 days, and
-- skips wallets already in an undrained request; with nothing to ask it dispatches nothing. Requests are
-- drained by jobid 650 (rpc-member-wallet-usernames-atlas, every 10 min).
--
-- One statement (migration-cron-command-is-one-statement). Minute 11 is lightly used.
-- Revert: SELECT cron.unschedule('rpc-top-fans-username-backfill');

SELECT cron.schedule(
  'rpc-top-fans-username-backfill',
  '11 * * * *',
  $cmd$SELECT coalesce(sum(public.queue_top_collector_usernames(c.id)), 0) FROM public.collections c WHERE c.slug IN ('nba_top_shot', 'nfl_all_day', 'laliga_golazos', 'disney_pinnacle', 'ufc_strike')$cmd$
);
