-- ⏸ STAGED 2026-12-04 ~5:10 AM PT — NOT APPLIED. Proven on a local Postgres 16; the apply needs an operator.
--
-- Why it is staged: this session's `apply_migration` was held for an operator confirmation at
-- ~11:40 PM PT 12-03 and nobody was there, so no migration was sent again. Live
-- resync_stuck_wmc_fmv is still the 20261110205340 body (whitespace-normalised prosrc md5
-- 01fb0a8671f170343d236f434a288f1d, read ~5:05 AM PT 12-04).
--
-- TO APPLY (attended, ~10 minutes; not between 4:25 and 4:50 AM PT, when the job runs):
--   1. Re-read the base: select md5(trim(regexp_replace(prosrc,'\s+',' ','g'))) from pg_proc
--      where oid = 'public.resync_stuck_wmc_fmv(interval)'::regprocedure;
--      -- must be 01fb0a8671f170343d236f434a288f1d (the DO block below refuses otherwise)
--   2. apply_migration, name `audit_20261204_stuck_wmc_fmv_resync_one_block_per_collection`, with
--      everything below the STAGED block.
--   3. Post-check: the same md5 query returns 1ceccbcb806a5ddeef1cf2f25656212f;
--      has_function_privilege('anon', oid, 'EXECUTE') and ('authenticated', …) are still false and
--      ('cron_heavy', …) still true; select jsonb_array_length(check_when_others_timeout_blind()) is 0.
--   4. Copy this file (minus this STAGED block) to
--      supabase/migrations/<applied version>_audit_20261204_stuck_wmc_fmv_resync_one_block_per_collection.sql.
--   5. Move docs/proposals/wmc-fmv-stuck-resync-per-collection-STAGED-pin.sql to
--      supabase/tests/resync_stuck_wmc_fmv.sql, replace __VERSION__ in its header, and register it in
--      __tests__/db-invariants-drift-guard.test.ts ({ fn: "resync_stuck_wmc_fmv", test: …, migration: … },
--      the same shape as the get_player_top_sales entry).
--   6. Run the pin (psql -v ON_ERROR_STOP=1 -f supabase/tests/_helpers.sql -f supabase/tests/resync_stuck_wmc_fmv.sql)
--      and `npm run preflight`.
--   7. Delete both STAGED files from docs/proposals/ and ledger it.
-- Falsifier after applying: the next 4:33 AM PT run's pipeline_runs row carries extra.order (a list of
-- collection ids). If a later run is killed, its row must show rows_written > 0 or failed_in equal to
-- the FIRST id in extra.order; rows_written NULL on a killed run means this did not take.
-- ─────────────────────────────── end of STAGED block ───────────────────────────────

-- audit_20261204_stuck_wmc_fmv_resync_one_block_per_collection
--
-- Claude Code cloud, written 2026-12-04 ~5:10 AM PT (autonomous session). One function:
-- resync_stuck_wmc_fmv (job rpc-wmc-fmv-stuck-resync, cron_heavy, daily 4:33 AM PT).
--
-- WHY. The run is one transaction over every collection, and its only handler wrapped the whole loop.
-- On 2026-12-04 the 4:33 AM PT run fixed 13 Candy rows and 3,551 Top Shot rows, was killed by
-- cron_heavy's 600 s statement_timeout in the next collection, and kept nothing (rows_written NULL;
-- the function's own comment: "the whole run rolls back to the block start"). It was the first kill
-- in the 15 daily runs on record, but those runs took 144–572 s against the 600 s cap, so the margin
-- was never large. The job has no retry: a killed day leaves the whole backlog for the next day's
-- run, which then has more to do under the same cap. This file does not say why 12-04 was slow.
--
-- WHAT CHANGES (the per-collection statement itself is unchanged, character for character):
--   1. ONE BLOCK PER COLLECTION. A kill rolls back only the collection in flight. The collections
--      finished before it stay written, and rows_written counts them.
--   2. EXIT ON A KILL. PL/pgSQL does not re-arm the statement timer after a catch, so nothing may
--      run after one except the log write. The collections not reached are named in extra.not_reached.
--   3. THE VISITING ORDER ROTATES BY DAY. In id order the same collections were always last, so they
--      were the ones a killed run never reached. The collection at position (days since 2026-01-01
--      mod n) goes first. Every wallet row is locked FOR UPDATE … SKIP LOCKED as before, so the
--      order has no bearing on the 11-10 deadlock fix.
--   4. THE LOG SAYS MORE: extra.order (visiting order), extra.failed_in, extra.not_reached. ok is
--      false whenever a collection failed; rows_written is the rows that stayed written (it was NULL
--      on any failure, because nothing was).
--
-- PROOF (local Postgres 16.15, docs/proposals/wmc-fmv-stuck-resync-per-collection-STAGED-pin.sql):
-- a clean run fixes exactly the stuck rows; a 57014 kill in the second collection keeps the first
-- collection's rows, rolls back the second, never starts the third, and logs the count that stayed;
-- the next run fixes the remainder with no row fixed twice. The LIVE body fails that pin, and so do
-- five planted defects (continue instead of EXIT; no rotation; NULL written on failure; visiting a
-- collection with no wallet rows; matching edition keys across collections).
--
-- NOT MEASURED: cost on production. The per-collection statement is unchanged and the collection
-- list is the same EXISTS probe as before, so no cost change is expected, but nothing here ran
-- against production data.
--
-- anon-exec: unchanged (resync_stuck_wmc_fmv) — CREATE OR REPLACE of an existing fn; ACL preserved, verified has_function_privilege anon=false, authenticated=false, cron_heavy=true (read ~5:05 AM PT 12-04).
--
-- REVERT: re-apply the CREATE OR REPLACE block of
-- 20261110205340_audit_20261110_stuck_wmc_fmv_resync_skips_collections_without_wallet_rows.sql
-- with its handler line reading `EXCEPTION WHEN query_canceled OR OTHERS THEN` (the R118 rewrite;
-- that is the live body, md5 above).

DO $$
BEGIN
  IF (SELECT md5(trim(regexp_replace(prosrc, '\s+', ' ', 'g'))) FROM pg_proc
       WHERE oid = 'public.resync_stuck_wmc_fmv(interval)'::regprocedure) <> '01fb0a8671f170343d236f434a288f1d' THEN
    RAISE EXCEPTION 'resync_stuck_wmc_fmv changed since it was read (expected normalised md5 01fb0a86...); re-derive before replacing';
  END IF;
END $$;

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
    EXCEPTION WHEN query_canceled OR OTHERS THEN
      -- Only THIS collection's update is rolled back; the collections before it stay written and stay counted.
      -- EXIT, never continue: the statement timer is not re-armed after a catch, so anything run after this
      -- point would be unbounded. The collections not reached are named in the run's extra.
      v_ok := false;
      v_err := SQLSTATE || ': ' || SQLERRM;
      v_failed_in := v_coll::text;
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
                                                     'order', to_jsonb(coalesce(v_colls, '{}'::uuid[])),
                                                     'failed_in', v_failed_in,
                                                     'not_reached', v_not_reached));
  RETURN jsonb_build_object('fixed', v_total, 'ok', v_ok, 'error', v_err, 'by_collection', v_detail,
                            'failed_in', v_failed_in, 'not_reached', v_not_reached);
END
$function$;
