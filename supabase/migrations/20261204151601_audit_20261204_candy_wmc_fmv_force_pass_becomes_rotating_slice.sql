-- audit_20261204_candy_wmc_fmv_force_pass_becomes_rotating_slice
--
-- Claude Code cloud, written 2026-12-04 ~7:25 AM PT (attended; Trevor approved the queue). Two functions:
-- resync_candy_wmc_fmv_slice (new) and run_candy_wmc_fmv_resync_job (job rpc-candy-wmc-fmv-resync, cron_heavy,
-- '18 */2 * * *'). fill_candy_wmc_null_fmv and populate_wmc_fmv_from_snapshots are not changed.
--
-- WHY. Since 11-28 the job fills NULL-priced rows every run and, on the 2:18 AM PT run only, calls the full force
-- pass populate_wmc_fmv_from_snapshots(candy, true): every wallet row of every priced Candy edition compared with
-- the edition's latest snapshot in one statement. That run took 188 s on 12-02 (491 rows written), 281 s on 12-03
-- (24 rows) and was killed by cron_heavy's 600 s statement_timeout on 12-04; the kill also rolled back the fill
-- (one block around both).
-- MEASURED 12-04 ~7:05 AM PT, read-only: the latest-snapshot read for all 21,550 Candy editions is 7.5 s
-- (116,573 buffers, 19,396 read) and is NOT the cost. The wallet side is: the planner merge-joins the 3,206 priced
-- editions against ALL of Candy's wallet rows through idx_wmc_coll_ek_serial_cover with a heap visit per row, and
-- that join alone did not finish in 55 s. Driven from the priced editions instead, a 1/12 slice (276 editions) read
-- 64,913 wallet rows, 63,018 buffers, 32,364 of them from disk, in 44 s, 43.6 s of it disk reads. So the pass is
-- about 780k wallet rows at one heap page each, about 390k cold reads: no form of ONE statement fits beside the
-- other 2 AM writers, and an index carrying (fmv_usd, fmv_confidence) would be a 23rd index on a table whose
-- writes are the cost elsewhere.
-- WHAT. The job keeps the fill on every run, and every run also checks ONE TWELFTH of the priced editions
-- (slot = UTC hour / 2; the job runs every 2 hours, so each slice is checked once a day). Coverage is the same as
-- the daily force pass: each wallet row of a priced edition is compared with the latest snapshot once every 24 h.
-- Each step has its own block: a failed slice keeps the fill. After a statement_timeout kill in the fill the slice
-- is skipped (the timer is not re-armed after a catch) and the log says so (extra.slice_skipped).
-- rows_written is now what stayed written (it was NULL on any failure because the one block rolled back).
-- extra: mode 'targeted+slice', slot, slots, slice_updated, slice_skipped; 'force_updated' is gone (no reader in
-- the repo: grep 12-04).
-- EQUIVALENCE, read on production 12-04 ~7:10 AM PT for slot 0: the force pass's DISTINCT ON and the slice's
-- LATERAL name the same 277 editions with the same (price, confidence), 0 differences either way; both forms
-- select the same wallet rows (0 at that moment; the predicate is the force pass's, character for character).
-- The 12 slots hold 239-293 priced editions each and 3,206 together.
-- PROOF (local Postgres 16, supabase/tests/run_candy_wmc_fmv_resync_job.sql): thirteen planted defects each fail
-- the pin (slice ignores its slot; one block around both steps; slice run after a fill kill; rows_written NULL on
-- any failure; oldest snapshot; keys matched across collections; an unpriced newest snapshot taken; confidence
-- ignored; slot from the PT hour; either handler blind to a kill; a killed slice counted as 0; slot = slots accepted).
-- NOT COVERED BY THE PIN: SKIP LOCKED (needs two sessions) and the 31-bit mask vs abs() (differs on one hash value).
-- A slot that fails waits a day; resync_stuck_wmc_fmv (daily, every collection) still covers prices 6 h old or more.
--
-- anon-exec: revoked (resync_candy_wmc_fmv_slice) — new SECURITY DEFINER writer; REVOKE FROM PUBLIC, anon, authenticated below; GRANT to cron_heavy, postgres, service_role.
-- anon-exec: unchanged (run_candy_wmc_fmv_resync_job) — CREATE OR REPLACE of an existing fn; ACL preserved, verified has_function_privilege anon=false, authenticated=false, cron_heavy=true (read 12-04 ~7:05 AM PT).
--
-- REVERT: re-apply run_candy_wmc_fmv_resync_job from 20261128192807_audit_20261128_candy_wmc_fmv_targeted_null_fill.sql,
--   then DROP FUNCTION public.resync_candy_wmc_fmv_slice(integer, integer);

SET LOCAL lock_timeout = '3s';

DO $guard$
DECLARE v_job text; v_fill text;
BEGIN
  SELECT md5(trim(regexp_replace(prosrc, '\s+', ' ', 'g'))) INTO v_job FROM pg_proc WHERE oid = 'public.run_candy_wmc_fmv_resync_job()'::regprocedure;
  SELECT md5(trim(regexp_replace(prosrc, '\s+', ' ', 'g'))) INTO v_fill FROM pg_proc WHERE oid = 'public.fill_candy_wmc_null_fmv()'::regprocedure;
  IF v_job IS DISTINCT FROM 'f94f02e8be39266d4fabcb9dabff2292' AND v_job IS DISTINCT FROM '22cbf09be3af6a205fcea5f9e7374e31' THEN
    RAISE EXCEPTION 'run_candy_wmc_fmv_resync_job is not the 20261128192807 body this was written against (md5 %); re-read it before replacing', v_job;
  END IF;
  IF v_fill IS DISTINCT FROM '003e06ed5bf266635482074111d72eca' THEN
    RAISE EXCEPTION 'fill_candy_wmc_null_fmv changed (md5 %); the job relies on it filling only NULL-priced rows', v_fill;
  END IF;
END $guard$;

CREATE OR REPLACE FUNCTION public.resync_candy_wmc_fmv_slice(p_slot integer, p_slots integer DEFAULT 12)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE
  v_n integer;
BEGIN
  IF p_slots IS NULL OR p_slots < 1 OR p_slot IS NULL OR p_slot < 0 OR p_slot >= p_slots THEN
    RAISE EXCEPTION 'resync_candy_wmc_fmv_slice: slot % of % is out of range', p_slot, p_slots;
  END IF;
  -- One slice of Candy's PRICED editions (those whose hash falls in p_slot of p_slots), each with its own latest
  -- snapshot, compared with every wallet row of that edition. Any row whose price or confidence differs takes the
  -- snapshot's. Same rows and same values as populate_wmc_fmv_from_snapshots(candy, true) for those editions; the
  -- difference is that one call reads one slice of the wallet rows instead of all of them.
  -- The hash is masked to 31 bits, not abs(): abs(hashtext()) raises on the one value that has no positive twin.
  -- Rows are locked first, skipping any another writer holds (the 11-10 deadlock rule): a skipped row waits for
  -- this slot's next turn.
  WITH lf AS MATERIALIZED (
    SELECT e.collection_id, e.external_id, x.fmv_usd, x.confidence
      FROM public.editions e
     CROSS JOIN LATERAL (
       SELECT fs.fmv_usd, fs.confidence FROM public.fmv_snapshots fs
        WHERE fs.edition_id = e.id AND fs.fmv_usd IS NOT NULL
        ORDER BY fs.computed_at DESC LIMIT 1) x
     WHERE e.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'::uuid
       AND (hashtext(e.external_id::text) & 2147483647) % p_slots = p_slot
  ), tgt AS MATERIALIZED (
    SELECT w.id, lf.fmv_usd, lf.confidence
      FROM public.wallet_moments_cache w
      JOIN lf ON w.collection_id = lf.collection_id AND w.edition_key = lf.external_id
     WHERE (w.fmv_usd IS DISTINCT FROM lf.fmv_usd OR w.fmv_confidence IS DISTINCT FROM lf.confidence)
       FOR UPDATE OF w SKIP LOCKED
  ), upd AS (
    UPDATE public.wallet_moments_cache w
       SET fmv_usd = tgt.fmv_usd, fmv_confidence = tgt.confidence
      FROM tgt
     WHERE w.id = tgt.id
    RETURNING 1
  )
  SELECT count(*)::int INTO v_n FROM upd;
  RETURN v_n;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.resync_candy_wmc_fmv_slice(integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resync_candy_wmc_fmv_slice(integer, integer) TO cron_heavy, postgres, service_role;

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
  v_sliced  int := NULL;
  v_killed  boolean := false;
  c_slots   constant int := 12;
  -- The job runs every 2 hours (18 */2, UTC), so the UTC hour halved names each of the 12 slices once a day.
  v_slot    int := (extract(hour from now() AT TIME ZONE 'UTC')::int / 2) % 12;
BEGIN
  -- 2026-11-28: every run fills the NULL-priced rows of priced editions (what actually drifts: new holdings).
  -- 2026-12-04: the once-a-day full force pass is gone. It compared every wallet row of every priced edition in
  --   one statement (about 780k rows, one heap page each, ~390k disk reads when cold) and was killed at 600 s on
  --   the 12-04 2:18 AM PT run. Every run now checks ONE TWELFTH of the priced editions the same way, so each
  --   wallet row is still compared with its edition's latest snapshot once a day. Each step has its own block:
  --   a failed slice no longer rolls back the fill.
  BEGIN
    v_filled := public.fill_candy_wmc_null_fmv();
  EXCEPTION WHEN query_canceled OR OTHERS THEN
    v_ok := false;
    v_err := 'fill: ' || SQLSTATE || ': ' || SQLERRM;
    v_filled := NULL;
    -- After a statement_timeout kill the timer is not re-armed, so nothing unbounded may run: the slice is skipped.
    v_killed := (SQLSTATE = '57014');
  END;
  IF NOT v_killed THEN
    BEGIN
      v_sliced := public.resync_candy_wmc_fmv_slice(v_slot, c_slots);
    EXCEPTION WHEN query_canceled OR OTHERS THEN
      v_ok := false;
      v_err := coalesce(v_err || ' | ', '') || 'slice: ' || SQLSTATE || ': ' || SQLERRM;
      v_sliced := NULL;
    END;
  END IF;
  -- rows_written is what stayed written: a step that failed rolled back alone and adds nothing; NULL only when
  -- no step finished.
  PERFORM public.log_pipeline_run('candy-wmc-fmv-resync', v_started, NULL,
                                  CASE WHEN v_filled IS NULL AND v_sliced IS NULL THEN NULL
                                       ELSE coalesce(v_filled, 0) + coalesce(v_sliced, 0) END,
                                  NULL, v_ok, v_err, 'candy_mlb', NULL, NULL,
                                  jsonb_build_object('duration_ms', (extract(epoch from clock_timestamp() - v_started) * 1000)::int,
                                                     'via', CASE WHEN session_user = 'cron_heavy' THEN 'pg_cron' ELSE 'manual:' || session_user END,
                                                     'mode', 'targeted+slice',
                                                     'null_filled', v_filled,
                                                     'slot', v_slot, 'slots', c_slots,
                                                     'slice_updated', v_sliced,
                                                     'slice_skipped', v_killed,
                                                     'issue', '#141'));
END
$function$;
