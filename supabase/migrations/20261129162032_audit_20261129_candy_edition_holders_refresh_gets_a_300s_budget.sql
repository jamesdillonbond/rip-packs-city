-- audit_20261129_candy_edition_holders_refresh_gets_a_300s_budget
--
-- WHAT. pg_cron jobid 920 (`rpc-refresh-candy-edition-holders`, `33 */3 * * *`) gains the
-- `SET statement_timeout = '300s';` command prefix. The refresh itself is unchanged
-- (REFRESH MATERIALIZED VIEW CONCURRENTLY public.mv_candy_edition_holders).
--
-- WHY. The job runs under the 120 s database default. 4 of its last 24 runs (11-26 → 11-28) were killed at 120 s;
-- healthy runs take 18–108 s, so the cap leaves ~10 % headroom. focus.md's re-open rule for this item was "a
-- quiet-window refresh times out": on 11-28 at 7:33 AM and 7:33 PM PT it was the ONLY statement timeout among
-- ~1,670 pg_cron runs in each of those PT hours, so the estate was not saturated. Cost is cold disk (quiet-window
-- EXPLAIN 50.6 s, 48.3 s of it disk; ledger 11-28 8:25 AM PT). CONCURRENTLY never blocks readers, so a longer
-- budget costs nothing but the run's own IO; a failed run kept the old MV for 3 h. Same lever as jobid 632
-- (20261128162818) and the candy holder board's own job 248. REFRESH … CONCURRENTLY is allowed inside the
-- transaction block a `SET …;` prefix creates.
--
-- REVERT: SELECT cron.alter_job(920, command := 'REFRESH MATERIALIZED VIEW CONCURRENTLY public.mv_candy_edition_holders');

DO $$
BEGIN
  IF (SELECT command FROM cron.job WHERE jobid = 920) IS DISTINCT FROM 'REFRESH MATERIALIZED VIEW CONCURRENTLY public.mv_candy_edition_holders'
  OR (SELECT jobname FROM cron.job WHERE jobid = 920) IS DISTINCT FROM 'rpc-refresh-candy-edition-holders' THEN
    RAISE EXCEPTION 'jobid 920 is not the job this migration was written against — re-read cron.job';
  END IF;
  PERFORM cron.alter_job(920, command := 'SET statement_timeout = ''300s''; REFRESH MATERIALIZED VIEW CONCURRENTLY public.mv_candy_edition_holders');
END $$;
