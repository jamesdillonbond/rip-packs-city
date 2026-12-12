-- 2026-12-11 follow-up (same session). 20261212002341 scheduled job rpc-topshot-trade-in-bid-values with a
-- `SET statement_timeout = '90s'; SELECT …` command — the multi-statement shape that can freeze the pg_cron scheduler
-- (database.md 11-30; __tests__/migration-cron-command-is-one-statement.test.ts). Re-point the job to ONE statement.
-- Its bound is the role's (postgres, 120 s global) and the function's own 45 s budget. The 20261212002341 file now
-- carries this one-statement text.
-- Revert: none needed (the old shape is the hazard).
SELECT cron.alter_job(
  (SELECT jobid FROM cron.job WHERE jobname = 'rpc-topshot-trade-in-bid-values'),
  command := $c$SELECT public.log_pipeline_run('topshot-trade-in-bid-values', now(), (x.r->>'computed')::int, (x.r->>'computed')::int, 0, (x.r->>'ok')::boolean, NULL, 'nba_top_shot', NULL, NULL, x.r || jsonb_build_object('via', 'pg_cron')) FROM (SELECT public.refresh_topshot_trade_in_bid_values(400, 45) AS r) x;$c$
);
