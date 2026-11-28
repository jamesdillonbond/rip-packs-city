-- audit_20261128_candy_wmc_fmv_targeted_null_fill
--
-- WHAT. The #141 Candy job (pg_cron 616 `18 */2`, cron_heavy, run_candy_wmc_fmv_resync_job) now does a TARGETED fill
-- every run — only NULL-priced Candy wallet rows of PRICED editions, set to the edition's latest snapshot — and keeps
-- the full force pass (populate_wmc_fmv_from_snapshots(candy, true)) once a day, on the 2:18 AM PT run, as the safety
-- net for any non-null stale row. New function fill_candy_wmc_null_fmv() does the targeted fill. The run log says
-- which ran (`mode` = 'targeted' or 'force+targeted'); rows_written stays NULL when a step errored.
--
-- WHY (measured 2026-11-28 ~11:00 AM–11:20 AM PT):
-- * The force pass cost 100–435 s a run for 5–28 rows written; pg_stat_statements (24 h to 8:05 AM PT): 12 calls,
--   ~199 s and ~347,552 blocks READ per call.
-- * What it actually fixes now: wallet holdings that ARRIVE with a NULL price after job 303 already applied the
--   edition (the one drifted row at 11:10 AM PT was created 11:04 AM PT, edition priced 10:28). Job 303 keeps up
--   otherwise: 3,127 of 3,128 priced Candy editions have rwfc_applied = latest snapshot (#248 fixed #141's original
--   confidence-only miss on 11-14). The NULL-fill path cannot reach these rows: it LIMITs to the first N NULL rows
--   before matching, and ~1.29M of Candy's NULL rows are unpriced editions.
-- * The targeted read (priced editions -> idx_wmc_fmv_null): 5.5 s, 160,856 buffers in total, 6,235 read — about
--   55x fewer disk reads than a force run. (The DISTINCT ON vs LATERAL #121 trade does not apply: the comparison here
--   is against the force pass, not against another form of the same read.)
-- * Coverage kept: the daily force pass, plus resync_stuck_wmc_fmv() hourly for every collection (prices >= 6 h old).
--
-- anon-exec: unchanged (run_candy_wmc_fmv_resync_job) — CREATE OR REPLACE, same header (SECURITY DEFINER, void,
--   search_path public, pg_temp); EXECUTE stays service_role / postgres / cron_heavy.
-- anon-exec: revoked (fill_candy_wmc_null_fmv) — new SECURITY DEFINER writer; REVOKE FROM PUBLIC, anon, authenticated;
--   GRANT to cron_heavy, postgres, service_role.
--
-- REVERT: re-apply run_candy_wmc_fmv_resync_job's prior body (md5 7becf0045b11f4cf7e5f983b70b893eb, archived in
--   flowty_archive.audit_20261128_candy_resync_job_body), then DROP FUNCTION public.fill_candy_wmc_null_fmv();

SET LOCAL lock_timeout = '3s';

CREATE TABLE IF NOT EXISTS flowty_archive.audit_20261128_candy_resync_job_body (
  fn text PRIMARY KEY, prosrc text NOT NULL, md5 text NOT NULL, archived_at timestamptz NOT NULL DEFAULT now());
REVOKE ALL ON flowty_archive.audit_20261128_candy_resync_job_body FROM PUBLIC, anon, authenticated;

DO $$
DECLARE v_src text;
BEGIN
  SELECT prosrc INTO v_src FROM pg_proc WHERE oid = 'public.run_candy_wmc_fmv_resync_job()'::regprocedure;
  IF md5(v_src) IS DISTINCT FROM '7becf0045b11f4cf7e5f983b70b893eb' THEN
    RAISE EXCEPTION 'run_candy_wmc_fmv_resync_job changed (md5 %) — re-read before applying', md5(v_src);
  END IF;
  INSERT INTO flowty_archive.audit_20261128_candy_resync_job_body (fn, prosrc, md5)
  VALUES ('run_candy_wmc_fmv_resync_job()', v_src, md5(v_src)) ON CONFLICT (fn) DO NOTHING;
END $$;

CREATE OR REPLACE FUNCTION public.fill_candy_wmc_null_fmv()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_n integer;
BEGIN
  -- NULL-priced Candy wallet rows of PRICED editions only, driven from the editions (each has its own latest
  -- snapshot) into the partial index idx_wmc_fmv_null. Same value the force pass would write for these rows.
  WITH lf AS MATERIALIZED (
    SELECT e.collection_id, e.external_id, x.fmv_usd, x.confidence
      FROM public.editions e
     CROSS JOIN LATERAL (
       SELECT fs.fmv_usd, fs.confidence FROM public.fmv_snapshots fs
        WHERE fs.edition_id = e.id AND fs.fmv_usd IS NOT NULL
        ORDER BY fs.computed_at DESC LIMIT 1) x
     WHERE e.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'::uuid
  ), upd AS (
    UPDATE public.wallet_moments_cache w
       SET fmv_usd = lf.fmv_usd, fmv_confidence = lf.confidence
      FROM lf
     WHERE w.collection_id = lf.collection_id AND w.edition_key = lf.external_id
       AND w.fmv_usd IS NULL
    RETURNING 1
  )
  SELECT count(*)::int INTO v_n FROM upd;
  RETURN v_n;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.fill_candy_wmc_null_fmv() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fill_candy_wmc_null_fmv() TO cron_heavy, postgres, service_role;

CREATE OR REPLACE FUNCTION public.run_candy_wmc_fmv_resync_job()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_started timestamptz := clock_timestamp();
  v_ok      boolean := true;
  v_err     text := NULL;
  v_filled  int := NULL;
  v_forced  int := NULL;
  v_force   boolean := extract(hour from now() AT TIME ZONE 'America/Los_Angeles')::int = 2;
  c_candy   constant uuid := '209ade70-32c5-4470-bc7c-4793d660f713';
BEGIN
  -- 2026-11-28: every run fills the NULL-priced rows of priced editions (what actually drifts — new holdings);
  -- the full force pass runs once a day (the 2:18 AM PT run) as the safety net for non-null stale rows.
  BEGIN
    v_filled := public.fill_candy_wmc_null_fmv();
    IF v_force THEN
      v_forced := public.populate_wmc_fmv_from_snapshots(c_candy, true, 50000);
    END IF;
  EXCEPTION WHEN query_canceled OR OTHERS THEN
    -- includes 57014 from a statement_timeout: the row below still lands, and the counts stay NULL (not 0)
    -- because the block rolled back and nothing is known to have been written.
    v_ok := false;
    v_err := SQLSTATE || ': ' || SQLERRM;
    v_filled := NULL; v_forced := NULL;
  END;
  PERFORM public.log_pipeline_run('candy-wmc-fmv-resync', v_started, NULL,
                                  CASE WHEN v_ok THEN coalesce(v_filled, 0) + coalesce(v_forced, 0) END,
                                  NULL, v_ok, v_err, 'candy_mlb', NULL, NULL,
                                  jsonb_build_object('duration_ms', (extract(epoch from clock_timestamp() - v_started) * 1000)::int,
                                                     'via', CASE WHEN session_user = 'cron_heavy' THEN 'pg_cron' ELSE 'manual:' || session_user END,
                                                     'mode', CASE WHEN v_force THEN 'force+targeted' ELSE 'targeted' END,
                                                     'null_filled', v_filled, 'force_updated', v_forced, 'issue', '#141'));
END
$function$;
