-- audit_20261130_two_cron_heavy_jobs_become_one_statement
--
-- 2026-11-30 (PT, ~7:35 AM; Claude Code cloud, autonomous pass). Third and fourth instances of the pg_cron scheduler
-- freeze (database.md "a `SET …; SELECT …` pg_cron command CAN FREEZE THE WHOLE SCHEDULER" — the hazard is ANY
-- multi-statement command, not only a SET prefix).
--
-- MEASURED (3 d, scheduler gaps > 20 s ending off the minute, matched to the multi-statement run ending at the gap's
-- release): jobid 62 `rpc-remap-misattributed-sales` (`23 */6`, cron_heavy, `SELECT a(); SELECT b()`) froze every
-- pg_cron start 4 times, 276 s in total, up to 75 s (e.g. 4:23 PM PT 11-29, 63 s). jobid 215
-- `rpc-allday-nem-from-sales-backfill` has the same two-SELECT shape (p95 1 s today, so its freezes are short) and is
-- fixed in the same stroke.
--
-- WHAT. Each command becomes ONE statement calling both functions in its target list, in the same order — the
-- pattern already used by 20261128021500 (rpc-entity-top-fans-*). All four functions return a scalar
-- (integer / jsonb). A multi-statement simple query already ran as one implicit transaction, so atomicity is
-- unchanged; target-list order keeps a() before b(). Jobs are cron_heavy-owned, so the alter runs AS cron_heavy.
--
-- REVERT (as the owner; cron.schedule on the existing name updates in place):
--   SET LOCAL ROLE cron_heavy;
--   SELECT cron.schedule('rpc-remap-misattributed-sales', '23 */6 * * *', 'SELECT public.remap_misattributed_topshot_sales(); SELECT public.refresh_topshot_conflated_editions_detector_only()');
--   SELECT cron.schedule('rpc-allday-nem-from-sales-backfill', '37 3,7,11,15,19,23 * * *', E'select public.backfill_nft_edition_map_from_sales(''dee28451-5d62-409e-a1ad-a83f763ac070''::uuid, 5000);\n    select public.promote_unmapped_sales(''dee28451-5d62-409e-a1ad-a83f763ac070''::uuid, 1000);');
--   RESET ROLE;

DO $mig$
BEGIN
  IF (SELECT command FROM cron.job WHERE jobid = 62)
       IS DISTINCT FROM 'SELECT public.remap_misattributed_topshot_sales(); SELECT public.refresh_topshot_conflated_editions_detector_only()'
     OR (SELECT command FROM cron.job WHERE jobid = 215)
       IS DISTINCT FROM E'select public.backfill_nft_edition_map_from_sales(''dee28451-5d62-409e-a1ad-a83f763ac070''::uuid, 5000);\n    select public.promote_unmapped_sales(''dee28451-5d62-409e-a1ad-a83f763ac070''::uuid, 1000);' THEN
    RAISE EXCEPTION 'jobs 62/215 are not the commands this migration was written against — re-read cron.job';
  END IF;
END
$mig$;

SET LOCAL ROLE cron_heavy;
-- cron_heavy has no EXECUTE on cron.alter_job (42501, first attempt); cron.schedule under an EXISTING name by the
-- job's owner updates that job in place, keeping its jobid.
SELECT cron.schedule('rpc-remap-misattributed-sales', '23 */6 * * *',
  $$SELECT public.remap_misattributed_topshot_sales(), public.refresh_topshot_conflated_editions_detector_only()$$);
SELECT cron.schedule('rpc-allday-nem-from-sales-backfill', '37 3,7,11,15,19,23 * * *',
  $$SELECT public.backfill_nft_edition_map_from_sales('dee28451-5d62-409e-a1ad-a83f763ac070'::uuid, 5000), public.promote_unmapped_sales('dee28451-5d62-409e-a1ad-a83f763ac070'::uuid, 1000)$$);
RESET ROLE;

DO $mig$
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE jobid IN (62, 215) AND username = 'cron_heavy' AND active
        AND command !~ ';\s*\S') <> 2
     OR (SELECT count(*) FROM cron.job WHERE jobname IN ('rpc-remap-misattributed-sales', 'rpc-allday-nem-from-sales-backfill')) <> 2 THEN
    RAISE EXCEPTION 'post-condition: jobs 62/215 are not both one-statement, active, cron_heavy';
  END IF;
END
$mig$;
