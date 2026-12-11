-- 2026-12-11 10:00 AM PT (Cowork cloud, night audit continued; Trevor: "Keep going"). From the daytime monitor's
-- 8:05 AM PT filing (inbox 2026-12-11T1610Z, item 2).
--
-- `wmc-fmv-stuck-resync` (job 617, daily 4:33 AM PT, cron_heavy, 600 s) was killed this morning for the first time
-- since the per-collection change of 12-04: 434 s, 442 s, then killed at 600 s in the last collection of the day's
-- rotation (candy_mlb, which had fixed 1 row two days before). The run's log says how many rows each collection
-- fixed and which one was in flight, but not how long each took, so "which leg is spending the budget" cannot be
-- read from it: the monitor's filing asks for three more mornings of watching for exactly that reason.
--
-- This adds extra.ms_by_collection (and the same key on the return value): wall time per collection visited,
-- INCLUDING one that fixed nothing and the one a kill interrupted. Nothing else changes: same order, same
-- per-collection block, same EXIT on a kill, same counts. Tomorrow's 4:33 AM row answers the question.
--
-- HOW IT WAS APPLIED. As a guarded in-place replace of six lines of the live function (each anchor had to occur
-- exactly once or the migration raised), so that a 5.8 kB body was not re-typed. Before: live prosrc == the
-- 20261204145620 body (md5 of the whitespace-normalised body 1ceccbcb…, 5,263 chars, both sides). After: live ==
-- the DDL below (4403be87…, 5,805 chars), SECURITY DEFINER / search_path / lock_timeout unchanged, anon cannot
-- execute, cron_heavy can. Running this file as written produces the same function.
-- anon-exec: unchanged (resync_stuck_wmc_fmv) — CREATE OR REPLACE of an existing fn; ACL preserved, verified anon=false, cron_heavy=true after apply.
--
-- Pin: supabase/tests/resync_stuck_wmc_fmv.sql (+3 assertions: every collection visited is timed; the killed one
-- is timed; the one not reached is not). Passes on a local Postgres 16.
--
-- Revert: CREATE OR REPLACE the function from 20261204145620_audit_20261204_stuck_wmc_fmv_resync_one_block_per_collection.sql
--   and point the pin and the drift-guard registry back at it.

CREATE OR REPLACE FUNCTION public.resync_stuck_wmc_fmv(p_min_age interval DEFAULT '06:00:00'::interval)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE
  v_started timestamptz := clock_timestamp();
  v_coll    uuid;
  v_colls   uuid[];
  v_i       integer;
  v_n       integer;
  v_total   integer := 0;
  v_detail  jsonb := '{}'::jsonb;
  v_ok      boolean := true;
  v_err     text := NULL;
  v_failed_in   text := NULL;
  v_not_reached jsonb := '[]'::jsonb;
  -- 2026-12-11: wall time per collection, the failed one included, so a kill names the leg that spent the budget.
  v_t0      timestamptz;
  v_ms      jsonb := '{}'::jsonb;
  -- Whole days since a fixed date: the visiting order starts one collection later each day.
  v_off     integer := (current_date - DATE '2026-01-01');
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtext('resync_stuck_wmc_fmv')::bigint) THEN
    RETURN jsonb_build_object('skipped', 'concurrent');
  END IF;
  BEGIN
    -- 2026-11-10 (afternoon): only collections that HAVE wallet rows. A collection with none (Panini: its holdings
    -- live in panini_* tables) cannot produce an update, but its pass still probed the latest snapshot of every
    -- stable edition: 42,549 Panini probes, ~440k buffers / 6.8 s, every hour, for 0 rows by construction.
    -- 2026-12-04: ROTATED. In id order the same collections were always last, so the day the run was
    -- killed they were the ones never reached. The collection at position (days mod n) goes first.
    SELECT array_agg(s.id ORDER BY mod(s.rn - 1 - mod(v_off, s.n) + s.n, s.n))
      INTO v_colls
      FROM (SELECT c.id, (row_number() OVER (ORDER BY c.id))::int AS rn, (count(*) OVER ())::int AS n
              FROM public.collections c
             WHERE EXISTS (SELECT 1 FROM public.wallet_moments_cache w WHERE w.collection_id = c.id)) s;
  EXCEPTION WHEN query_canceled OR OTHERS THEN
    v_ok := false;
    v_err := SQLSTATE || ': ' || SQLERRM;
    v_colls := NULL;
  END;
  FOR v_i IN 1 .. coalesce(array_length(v_colls, 1), 0) LOOP
    v_coll := v_colls[v_i];
    v_t0 := clock_timestamp();
    -- 2026-12-04: ONE BLOCK PER COLLECTION. Before, one block wrapped the whole loop, so a statement_timeout
    -- kill in the fourth collection rolled back the three already done (12-04 4:33 AM PT: 3,564 rows fixed in
    -- two collections, then killed at 600 s, nothing kept). Now a kill rolls back only the collection in flight.
    BEGIN
      WITH ed AS MATERIALIZED (
        SELECT e.collection_id, e.external_id, l.fmv_usd, l.confidence
          FROM public.edition_fmv_current l
          JOIN public.editions e ON e.id = l.edition_id
         WHERE e.collection_id = v_coll
           AND l.fmv_usd IS NOT NULL
           AND l.computed_at < now() - p_min_age
           AND (SELECT f.fmv_usd FROM public.fmv_snapshots f
                 WHERE f.edition_id = l.edition_id AND f.fmv_usd IS NOT NULL
                 ORDER BY f.computed_at DESC LIMIT 1) = l.fmv_usd
      ),
      -- 2026-11-10: lock first, skipping any row another writer holds — this function never waits
      -- on a wmc tuple, so it cannot close a deadlock cycle with reconcile_saved_wallets_wmc_fmv.
      tgt AS MATERIALIZED (
        SELECT w.id, ed.fmv_usd, ed.confidence
          FROM public.wallet_moments_cache w
          JOIN ed ON w.collection_id = ed.collection_id
                 AND w.edition_key   = ed.external_id
         WHERE (w.fmv_usd IS DISTINCT FROM ed.fmv_usd OR w.fmv_confidence IS DISTINCT FROM ed.confidence)
         FOR UPDATE OF w SKIP LOCKED
      ),
      upd AS (
        UPDATE public.wallet_moments_cache w
           SET fmv_usd = tgt.fmv_usd,
               fmv_confidence = tgt.confidence
          FROM tgt
         WHERE w.id = tgt.id
        RETURNING 1
      )
      SELECT count(*)::int INTO v_n FROM upd;
      v_total := v_total + v_n;
      IF v_n > 0 THEN v_detail := v_detail || jsonb_build_object(v_coll::text, v_n); END IF;
      v_ms := v_ms || jsonb_build_object(v_coll::text, (extract(epoch from clock_timestamp() - v_t0) * 1000)::int);
    EXCEPTION WHEN query_canceled OR OTHERS THEN
      -- Only THIS collection's update is rolled back; the collections before it stay written and stay counted.
      -- EXIT, never continue: the statement timer is not re-armed after a catch, so anything run after this
      -- point would be unbounded. The collections not reached are named in the run's extra.
      v_ok := false;
      v_err := SQLSTATE || ': ' || SQLERRM;
      v_failed_in := v_coll::text;
      v_ms := v_ms || jsonb_build_object(v_coll::text, (extract(epoch from clock_timestamp() - v_t0) * 1000)::int);
      v_not_reached := to_jsonb(v_colls[v_i + 1 :]);
      EXIT;
    END;
  END LOOP;
  -- rows_written is what stayed written: on a failed run, the collections finished before the failure.
  PERFORM public.log_pipeline_run('wmc-fmv-stuck-resync', v_started, NULL, v_total, NULL, v_ok, v_err,
                                  NULL, NULL, NULL,
                                  jsonb_build_object('duration_ms', (extract(epoch from clock_timestamp() - v_started) * 1000)::int,
                                                     'via', CASE WHEN session_user = 'cron_heavy' THEN 'pg_cron' ELSE 'manual:' || session_user END, 'min_age', p_min_age::text,
                                                     'fixed_by_collection', v_detail,
                                                     'ms_by_collection', v_ms,
                                                     'order', to_jsonb(coalesce(v_colls, '{}'::uuid[])),
                                                     'failed_in', v_failed_in,
                                                     'not_reached', v_not_reached));
  RETURN jsonb_build_object('fixed', v_total, 'ok', v_ok, 'error', v_err, 'by_collection', v_detail, 'ms_by_collection', v_ms,
                            'failed_in', v_failed_in, 'not_reached', v_not_reached);
END
$function$;
