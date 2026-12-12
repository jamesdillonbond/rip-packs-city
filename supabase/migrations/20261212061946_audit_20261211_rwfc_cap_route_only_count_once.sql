-- audit_20261211_rwfc_cap_route_only_count_once
--
-- Follow-up to 20261211222320 (applied ~2:23 PM PT 12-11), which made every loop step stop
-- at 500 wmc holder rows and counted each queued edition's holders before each step. That
-- fixed the route (wmc-fmv-populate, 30 s statement_timeout): 83/83 ok runs 2:23-9:15 PM PT,
-- 0 kills, max 22.7 s. It regressed pg_cron jobid 303 (cron_heavy, 600 s timeout, no
-- pipeline_runs row of its own): 4-8 PM PT average run 206-316 s, mostly ending at the 360 s
-- budget, against 69-157 s on 12-09/12-10 at the same hours; in pg_stat_statements 4:50 ->
-- 9:15 PM PT its 29 calls dirtied 3.07M blocks, 42 % of the instance's. Replaying the step
-- rule over a real 30-minute queue (1,293 editions; holders p50 187, avg 371): 323 steps vs
-- 80 for the first 400 editions, and 4.23 holder rows counted per row written, because a
-- deferred edition was re-counted at every step until it went.
--
-- Change (loop only; the queue build, drop-unchanged, the UPDATE, rwfc_applied and the
-- cursor are as before):
--   1. The 500-row step cap applies only when statement_timeout is 1..60,000 ms (the route).
--      Otherwise (jobid 303's 600 s; unset) a step is the oldest 5 editions, no holder
--      count, and the projected-overrun exit is off -- the pre-12-11 behaviour.
--   2. Where the cap applies, an edition's holder count is taken once and kept on
--      _rwfc_recent (new column `holders`), so a deferred edition is not re-counted.
--
-- Verify: jobid 303 durations (cron.job_run_details) back to <~160 s in the 4-8 PM PT hours;
-- its pg_stat_statements shared_blks_dirtied per call down; route pipeline_runs
-- ('refresh_wmc_fmv_changed') statement-timeout kills stay 0.
-- Revert: re-apply the function from
-- supabase/migrations/20261211222320_audit_20261211_rwfc_steps_by_holder_rows.sql
-- (CREATE OR REPLACE only), and point the pin and drift-guard registry back at it.
-- anon-exec: unchanged (refresh_wmc_fmv_changed) — CREATE OR REPLACE of an existing fn; ACL preserved, verified has_function_privilege anon=false, authenticated=false.

DO $guard$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.refresh_wmc_fmv_changed(integer,integer)'::regprocedure)
     IS DISTINCT FROM '60ab6375a0193e7dcb339cb951302664' THEN
    RAISE EXCEPTION 'refresh_wmc_fmv_changed changed since this migration was written — re-read the live body';
  END IF;
END
$guard$;

CREATE OR REPLACE FUNCTION public.refresh_wmc_fmv_changed(p_since_minutes integer DEFAULT 30, p_limit integer DEFAULT 50000)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_total      integer := 0;
  v_batch      integer;
  v_cutoff     timestamptz;
  v_new_cutoff timestamptz;
  v_run_start  timestamptz := clock_timestamp();
  v_timeout_ms bigint;
  v_budget     interval;
  v_deadline   timestamptz;
  -- Sized to fit the SMALLEST caller budget (service_role 30s), never scaled up.
  -- 2026-12-11: now a CEILING on editions per step, not the step size. See v_step_rows_cap.
  v_chunk      constant integer := 5;
  -- 2026-12-11: a step also stops at this many wmc holder rows (its first edition is always
  -- taken, however large). Five editions used to be one step whatever they held: p90 837 and
  -- max 2,896 holder rows per edition (editions this lane applied in the hour to 2:30 PM PT
  -- 12-11) at ~5 ms per row is a 13-20 s step under the route's 10 s budget, which is how
  -- route ticks reached 23 s and 22 of them (12-10 to 2 PM PT 12-11) hit the 30 s kill (whole tick rolled back).
  -- 2026-12-11 (evening): applies ONLY under a statement_timeout of 60 s or less (the route).
  -- Under jobid 303's 600 s it made 4x the steps and ~4 holder-row reads per row written
  -- (job 303 avg 69-157 s -> 206-316 s, 4-8 PM PT); NULL there, and the step is 5 editions.
  v_step_rows_cap integer;
  -- Holder counts stop here, so a count costs at most this many index entries per edition.
  v_count_cap  constant integer := 5000;
  v_hard       timestamptz;           -- statement_timeout minus 5 s; NULL when unset
  v_ids        uuid[];
  v_step_rows  integer;
  v_step_start timestamptz;
  v_ms_per_row double precision := 0; -- slowest rate seen this run, per counted holder row
  v_steps      integer := 0;
  -- 2026-11-14 (#248): how far behind its run start the cursor stops. fmv-recalc stamps
  -- snapshots with its transaction start and commits ~50 s later; a tick inside that
  -- window must not advance past a batch it could not yet see.
  v_overlap    constant interval := interval '5 minutes';
BEGIN
  -- Two callers run this same non-reentrant drain: pg_cron jobid 303 (`7-57/10`, median 240 s)
  -- and app/api/wmc-fmv-populate/route.ts (every 5 min, ~10 s budget). The route's tick one
  -- minute after jobid 303 used to block on wmc row locks and die -- 83 of 84 lock timeouts in
  -- 48 h landed on :08/:18/:28/:38/:48/:58. Skip instead of blocking; the other instance is
  -- draining the same rwfc_state cursor, so nothing is lost.
  -- ⚠ _xact_ is required: Supabase pools connections, so a leaked session-level advisory lock
  -- would be inherited by an unrelated request and wedge this function permanently.
  -- 🚨 NULL, not 0 -- `rows_written = 0` already means three different things here and a skip
  -- must not become the fourth. The route reads NULL as `skipped_concurrent_refresh`.
  IF NOT pg_try_advisory_xact_lock(hashtext('refresh_wmc_fmv_changed')::bigint) THEN
    RETURN NULL;
  END IF;

  SELECT setting::bigint INTO v_timeout_ms FROM pg_settings WHERE name = 'statement_timeout';

  IF v_timeout_ms IS NULL OR v_timeout_ms = 0 THEN
    v_budget := interval '300 seconds';
  ELSE
    -- 2026-11-25: 40 % headroom alone is 12 s under the route's 30 s service_role cap, and
    -- one chunk can wait 8 s on wmc row locks (authenticator lock_timeout) on top of its own
    -- work: successful route runs reached 20-28 s against the 18 s deadline, and 5 of them
    -- in 11 h overshot to the 30 s kill (57014, the whole tick rolled back). Keep a FIXED
    -- 20 s as well: 30 s -> 10 s budget; 600 s (cron_heavy, jobid 303) -> 360 s, unchanged.
    v_budget := GREATEST(LEAST(make_interval(secs => (v_timeout_ms / 1000.0) * 0.6),
                               make_interval(secs => (v_timeout_ms / 1000.0) - 20)),
                         interval '5 seconds');
  END IF;
  v_deadline := clock_timestamp() + v_budget;
  -- 2026-12-11: the deadline is checked only after a step, so also refuse to START a step
  -- the slowest rate seen so far says would end past the kill.
  IF v_timeout_ms IS NOT NULL AND v_timeout_ms > 0 THEN
    v_hard := v_run_start + make_interval(secs => (v_timeout_ms / 1000.0) - 5);
  END IF;
  IF v_timeout_ms > 0 AND v_timeout_ms <= 60000 THEN
    v_step_rows_cap := 500;
  END IF;

  SELECT last_cutoff INTO v_cutoff FROM public.rwfc_state WHERE id = 1;
  IF v_cutoff IS NULL THEN
    v_cutoff := v_run_start - make_interval(mins => GREATEST(p_since_minutes, 1));
  END IF;

  DROP TABLE IF EXISTS _rwfc_recent;
  -- The filter is wrapped in a MATERIALIZED CTE so the planner cannot use
  -- fmv_snapshots_2026_edition_id_computed_at_idx to supply DISTINCT ON's ordering
  -- for free. That index leads on edition_id while the predicate is on computed_at,
  -- so there is no range to seek and the whole 2026 index is walked -- on a 418x row
  -- overestimate. Materialising first removes the ordering incentive; the planner
  -- then seeks idx_fmv_snapshots_2026_computed_at_desc and pays a tiny quicksort.
  -- Measured 2026-08-22, warm-vs-warm, same 563 output rows: 8,402 buffers / 471 ms
  -- as written vs 29 buffers / 0.98 ms wrapped. Output diffed with EXCEPT in BOTH
  -- directions: 0 rows only-in-incumbent, 0 rows only-in-candidate.
  CREATE TEMP TABLE _rwfc_recent ON COMMIT DROP AS
  WITH recent AS MATERIALIZED (
    SELECT fs.edition_id, fs.computed_at
    FROM public.fmv_snapshots fs
    WHERE fs.computed_at > v_cutoff
      AND fs.fmv_usd IS NOT NULL
  )
  SELECT DISTINCT ON (r.edition_id) r.edition_id, r.computed_at, NULL::integer AS holders
  FROM recent r
  ORDER BY r.edition_id, r.computed_at DESC;
  CREATE INDEX ON _rwfc_recent (computed_at);
  ANALYZE _rwfc_recent;

  -- 2026-08-30: drop editions whose newest price is the price wmc already has --
  -- fmv-recalc writes a row per recalculated edition whether or not the number moved
  -- (74 % of snapshots), and without this every one of them read every holder row.
  -- 2026-11-14 (#248): "the price wmc already has" is now the (fmv_usd, confidence)
  -- this lane last APPLIED (rwfc_applied), NOT the newest snapshot at or before the
  -- cursor. fmv-recalc purges an edition's earlier same-day snapshot before inserting
  -- the next, so after an intraday move the pre-cursor snapshot is the DAY-BEFORE
  -- price: a move back to it was dropped as "unchanged" and the holder rows kept the
  -- erased intraday price for 6–8 h (72 % of the lane's measured misses). An edition
  -- with no rwfc_applied row has nothing to compare against and stays queued.
  DELETE FROM _rwfc_recent
   WHERE edition_id IN (
     SELECT r.edition_id
       FROM _rwfc_recent r
       JOIN LATERAL (
         SELECT f.fmv_usd, f.confidence FROM public.fmv_snapshots f
          WHERE f.edition_id = r.edition_id AND f.computed_at > v_cutoff AND f.fmv_usd IS NOT NULL
          ORDER BY f.computed_at DESC LIMIT 1
       ) cur ON true
       JOIN public.rwfc_applied a ON a.edition_id = r.edition_id
      WHERE cur.fmv_usd = a.fmv_usd
        AND cur.confidence IS NOT DISTINCT FROM a.confidence
   );

  LOOP
    -- 2026-12-11: this step = the oldest editions in queue order, up to v_chunk of them,
    -- while their holder rows stay within v_step_rows_cap (the first one always goes).
    -- edition_id breaks computed_at ties so the step and the cursor agree on the order.
    -- 2026-12-11 (evening): holders are counted only when the cap applies, and once per
    -- edition (kept on _rwfc_recent) -- a deferred edition is not re-counted next step.
    IF v_step_rows_cap IS NOT NULL THEN
      UPDATE _rwfc_recent u
         SET holders = (SELECT count(*)::int FROM (
                          SELECT 1
                            FROM public.editions e
                            JOIN public.wallet_moments_cache w
                              ON w.collection_id = e.collection_id
                             AND w.edition_key   = e.external_id
                           WHERE e.id = u.edition_id
                           LIMIT v_count_cap) h)
       WHERE u.edition_id IN (SELECT r.edition_id FROM _rwfc_recent r
                               ORDER BY r.computed_at, r.edition_id LIMIT v_chunk)
         AND u.holders IS NULL;
    END IF;

    WITH nxt AS (
      SELECT r.edition_id, r.computed_at, COALESCE(r.holders, 0) AS holders
        FROM _rwfc_recent r
       ORDER BY r.computed_at, r.edition_id
       LIMIT v_chunk
    ),
    run AS (
      SELECT edition_id, holders,
             row_number() OVER (ORDER BY computed_at, edition_id) AS rn,
             sum(holders) OVER (ORDER BY computed_at, edition_id) AS cum
        FROM nxt
    )
    SELECT array_agg(edition_id ORDER BY rn), COALESCE(sum(holders), 0)::int
      INTO v_ids, v_step_rows
      FROM run
     WHERE v_step_rows_cap IS NULL OR rn = 1 OR cum <= v_step_rows_cap;

    EXIT WHEN v_steps > 0
          AND v_step_rows_cap IS NOT NULL
          AND v_hard IS NOT NULL
          AND clock_timestamp() + make_interval(secs => v_step_rows * v_ms_per_row / 1000.0) > v_hard;

    v_step_start := clock_timestamp();

    WITH popped AS (
      DELETE FROM _rwfc_recent
       WHERE edition_id = ANY (v_ids)
      RETURNING edition_id
    ),
    latest_fmv AS MATERIALIZED (
      SELECT e.id AS edition_id, e.collection_id, e.external_id, s.fmv_usd, s.confidence
      FROM popped p
      JOIN public.editions e ON e.id = p.edition_id
      LEFT JOIN LATERAL (
        SELECT f.fmv_usd, f.confidence
          FROM public.fmv_snapshots f
         WHERE f.edition_id = e.id
           AND f.fmv_usd IS NOT NULL
         ORDER BY f.computed_at DESC
         LIMIT 1
      ) s ON true
    ),
    updated AS (
      UPDATE public.wallet_moments_cache wmc
         SET fmv_usd = lf.fmv_usd,
             fmv_confidence = lf.confidence
        FROM latest_fmv lf
       WHERE wmc.collection_id = lf.collection_id
         AND wmc.edition_key   = lf.external_id
         AND wmc.edition_key IS NOT NULL
         AND lf.fmv_usd IS NOT NULL
         AND (wmc.fmv_usd IS DISTINCT FROM lf.fmv_usd
              OR wmc.fmv_confidence IS DISTINCT FROM lf.confidence)
      RETURNING 1
    ),
    -- 2026-11-14 (#248): remember what was pushed, in the same statement as the push,
    -- so the record and the wmc write commit (or roll back) together.
    recorded AS (
      INSERT INTO public.rwfc_applied (edition_id, fmv_usd, confidence, applied_at)
      SELECT lf.edition_id, lf.fmv_usd, lf.confidence, now()
        FROM latest_fmv lf
       WHERE lf.fmv_usd IS NOT NULL
      ON CONFLICT (edition_id) DO UPDATE
        SET fmv_usd = EXCLUDED.fmv_usd, confidence = EXCLUDED.confidence, applied_at = EXCLUDED.applied_at
      RETURNING 1
    )
    SELECT COUNT(*)::int INTO v_batch FROM updated;

    v_total := v_total + COALESCE(v_batch, 0);
    v_steps := v_steps + 1;
    v_ms_per_row := GREATEST(v_ms_per_row,
      extract(epoch FROM clock_timestamp() - v_step_start) * 1000.0 / GREATEST(v_step_rows, 1));

    EXIT WHEN NOT EXISTS (SELECT 1 FROM _rwfc_recent);
    EXIT WHEN clock_timestamp() > v_deadline;
    EXIT WHEN v_total >= p_limit;
  END LOOP;

  SELECT MIN(computed_at) - interval '1 microsecond' INTO v_new_cutoff FROM _rwfc_recent;
  -- 2026-11-14 (#248): never further forward than v_overlap behind this run's start.
  v_new_cutoff := LEAST(COALESCE(v_new_cutoff, v_run_start), v_run_start - v_overlap);

  INSERT INTO public.rwfc_state (id, last_cutoff) VALUES (1, v_new_cutoff)
  ON CONFLICT (id) DO UPDATE SET last_cutoff = EXCLUDED.last_cutoff;

  RETURN v_total;
END;
$function$;
