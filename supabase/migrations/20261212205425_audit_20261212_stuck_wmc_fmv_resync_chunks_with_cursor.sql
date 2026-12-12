-- audit_20261212_stuck_wmc_fmv_resync_chunks_with_cursor
--
-- resync_stuck_wmc_fmv (pg_cron jobid 617, `rpc-wmc-fmv-stuck-resync`, 4:33 AM PT daily, cron_heavy 600 s) was
-- killed at 600 s two mornings running. 12-12: extra.ms_by_collection = {nba_top_shot: 599,239}, 0 rows kept,
-- the five other collections never reached (12-11: killed in candy_mlb after 5,074 rows; 12-10: 442 s ok).
-- The Top Shot leg reads every Top Shot wallet row for every stable edition (~16k editions; wmc is 6.9M rows /
-- 11 GB), so one collection outgrew the run.
--
-- Change:
--   1. New table public.wmc_fmv_resync_cursor (collection_id PK, after_edition_id): where a collection's walk
--      stopped. RLS on, no policies; anon/authenticated have no privileges.
--   2. Each collection is walked in chunks of 500 editions in editions.id order, from its cursor; one
--      BEGIN/EXCEPTION block per chunk, so a kill rolls back only the chunk in flight (was: the collection).
--   3. Before each chunk the run stops cleanly once past its budget (75 % of statement_timeout, at least 60 s
--      short of it: 600 s -> 450 s; 300 s when unset). A stopped or killed collection keeps its cursor after
--      the last finished chunk; a finished collection's cursor row is deleted. The day rotation, the
--      per-collection counts and the EXIT-on-kill rule are unchanged.
--   New in extra: stopped_in, resumed_after, chunks. ms_by_collection covers the whole collection visit.
--
-- Verify: the 4:33 AM PT 12-13 wmc-fmv-stuck-resync row: ok=true, duration_ms <= ~460,000, either
-- not_reached=[] or stopped_in set with a cursor row in wmc_fmv_resync_cursor; within two runs every
-- collection appears in ms_by_collection.
-- Revert: re-apply the function from
-- supabase/migrations/20261211180007_audit_20261211_stuck_wmc_fmv_resync_times_each_collection.sql
-- (CREATE OR REPLACE only), point supabase/tests/resync_stuck_wmc_fmv.sql and the drift-guard registry back
-- at it, then DROP TABLE public.wmc_fmv_resync_cursor.
-- anon-exec: unchanged (resync_stuck_wmc_fmv) — CREATE OR REPLACE of an existing fn; ACL preserved, verified has_function_privilege anon=false, authenticated=false.

DO $guard$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.resync_stuck_wmc_fmv(interval)'::regprocedure)
     IS DISTINCT FROM 'fcd1761e3b926c407478c9f5c7013f5a' THEN
    RAISE EXCEPTION 'resync_stuck_wmc_fmv changed since this migration was written — re-read the live body';
  END IF;
END
$guard$;

CREATE TABLE IF NOT EXISTS public.wmc_fmv_resync_cursor (
  collection_id    uuid PRIMARY KEY,
  after_edition_id uuid NOT NULL,
  updated_at       timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.wmc_fmv_resync_cursor ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wmc_fmv_resync_cursor FROM PUBLIC, anon, authenticated;
COMMENT ON TABLE public.wmc_fmv_resync_cursor IS
  'resync_stuck_wmc_fmv: per collection, the last edition id of the last finished chunk when a run stopped at its budget or was killed. A finished collection has no row.';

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
  -- 2026-12-12: a collection is walked in chunks of editions (editions.id order) from a stored cursor, and the
  -- run stops cleanly at a budget instead of being killed. 12-12 4:33 AM PT: the Top Shot leg alone took 599 s
  -- (every Top Shot wallet row is read, ~16k editions), hit the 600 s kill, kept nothing, and the five other
  -- collections were never reached (second kill in a row). Now each finished chunk stays written, and the
  -- next run resumes after the last finished chunk, so a collection larger than one run's budget finishes
  -- across runs instead of never.
  v_chunk   constant integer := 500;
  v_timeout_ms bigint;
  v_deadline   timestamptz;
  v_ids     uuid[];
  v_after   uuid;
  v_done    boolean;
  v_stopped_in  text := NULL;
  v_resumed     jsonb := '{}'::jsonb;
  v_chunks  integer := 0;
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtext('resync_stuck_wmc_fmv')::bigint) THEN
    RETURN jsonb_build_object('skipped', 'concurrent');
  END IF;
  -- Budget: 75 % of statement_timeout, and never closer than 60 s to it (600 s -> 450 s); 300 s when unset.
  SELECT setting::bigint INTO v_timeout_ms FROM pg_settings WHERE name = 'statement_timeout';
  v_deadline := v_started + CASE WHEN coalesce(v_timeout_ms, 0) = 0 THEN interval '300 seconds'
                                 ELSE GREATEST(LEAST(make_interval(secs => v_timeout_ms / 1000.0 * 0.75),
                                                     make_interval(secs => v_timeout_ms / 1000.0 - 60)),
                                               interval '5 seconds') END;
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
    -- 2026-12-12: one block per CHUNK of the collection's editions; a kill rolls back only the chunk in flight.
    SELECT c.after_edition_id INTO v_after FROM public.wmc_fmv_resync_cursor c WHERE c.collection_id = v_coll;
    IF v_after IS NOT NULL THEN v_resumed := v_resumed || jsonb_build_object(v_coll::text, v_after::text); END IF;
    v_done := false;
    LOOP
      -- The budget is checked BEFORE a chunk: stop with the cursor where the last finished chunk left it.
      IF clock_timestamp() > v_deadline THEN
        v_stopped_in := v_coll::text;
        EXIT;
      END IF;
      BEGIN
        v_ids := ARRAY(SELECT e.id FROM public.editions e
                        WHERE e.collection_id = v_coll AND (v_after IS NULL OR e.id > v_after)
                        ORDER BY e.id LIMIT v_chunk);
        IF coalesce(array_length(v_ids, 1), 0) = 0 THEN
          v_done := true;
          EXIT;
        END IF;
        WITH ed AS MATERIALIZED (
          SELECT e.collection_id, e.external_id, l.fmv_usd, l.confidence
            FROM public.edition_fmv_current l
            JOIN public.editions e ON e.id = l.edition_id
           WHERE e.id = ANY (v_ids)
             AND e.collection_id = v_coll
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
        IF v_n > 0 THEN
          v_detail := v_detail || jsonb_build_object(v_coll::text, coalesce((v_detail->>v_coll::text)::int, 0) + v_n);
        END IF;
        v_after := v_ids[array_length(v_ids, 1)];
        v_chunks := v_chunks + 1;
      EXCEPTION WHEN query_canceled OR OTHERS THEN
        -- Only THIS chunk is rolled back; earlier chunks and collections stay written and stay counted.
        -- EXIT, never continue: the statement timer is not re-armed after a catch, so anything run after this
        -- point would be unbounded. The collections not reached are named in the run's extra.
        v_ok := false;
        v_err := SQLSTATE || ': ' || SQLERRM;
        v_failed_in := v_coll::text;
        EXIT;
      END;
    END LOOP;
    v_ms := v_ms || jsonb_build_object(v_coll::text, (extract(epoch from clock_timestamp() - v_t0) * 1000)::int);
    -- The cursor: cleared when the collection finished, else left after the last finished chunk.
    IF v_done THEN
      DELETE FROM public.wmc_fmv_resync_cursor WHERE collection_id = v_coll;
    ELSIF v_after IS NOT NULL THEN
      INSERT INTO public.wmc_fmv_resync_cursor (collection_id, after_edition_id, updated_at)
      VALUES (v_coll, v_after, clock_timestamp())
      ON CONFLICT (collection_id) DO UPDATE SET after_edition_id = EXCLUDED.after_edition_id, updated_at = EXCLUDED.updated_at;
    END IF;
    IF NOT v_done THEN
      v_not_reached := to_jsonb(v_colls[v_i + 1 :]);
      EXIT;
    END IF;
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
                                                     'stopped_in', v_stopped_in,
                                                     'resumed_after', v_resumed,
                                                     'chunks', v_chunks,
                                                     'not_reached', v_not_reached));
  RETURN jsonb_build_object('fixed', v_total, 'ok', v_ok, 'error', v_err, 'by_collection', v_detail, 'ms_by_collection', v_ms,
                            'failed_in', v_failed_in, 'stopped_in', v_stopped_in, 'not_reached', v_not_reached);
END
$function$;
