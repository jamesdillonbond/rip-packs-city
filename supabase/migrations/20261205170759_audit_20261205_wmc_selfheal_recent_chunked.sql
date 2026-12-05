-- audit_20261205_wmc_selfheal_recent_chunked
--
-- Cowork (cloud, attended), written 2026-12-05 ~9:45 AM PT. One function: rpc_wmc_selfheal_recent(int)
-- (pg_cron 726, daily 2:31 AM PT, `SELECT public.rpc_wmc_selfheal_recent(3)`, pipeline `wmc-metadata-selfheal`).
-- Daytime-monitor filing 12-05 8:10 AM PT: killed at the 120 s pg_cron cap two nights in a row.
--
-- WHY. The heal is one UPDATE. 12-03 ok, 140 rows in 57.7 s (~0.4 s per non-HOT wallet_moments_cache write
-- among the 2:31 AM writers); 12-04 and 12-05 killed at 120.0 s, 0 rows. A kill writes nothing, so the
-- backlog only grows: 508 fillable rows by 12-05 9 AM PT, which no single statement at that rate fits.
-- The READ is not the cost: the fillable set is 1.8 s / 271 k buffers (EXPLAIN ANALYZE, 12-05 ~9:40 AM PT).
-- WHAT. Read the fillable ids once, then write them in 100-row chunks, each chunk in its own subtransaction,
-- starting no chunk after 80 s. A kill or any other error in a chunk keeps the chunks before it and is
-- logged ok=false (the R118 catch, unchanged); a run cut short by the budget is logged ok=true. The log now
-- carries rows_found = ids read (was the healed count), rows_written = rows healed, extra.left = ids not
-- reached (still in the 3-day window for the next night). The fill rule and the Candy skip are verbatim.
-- Proof: supabase/tests/rpc_wmc_selfheal_recent.sql (new pin) on local Postgres 16, incl. a kill in chunk 2
-- that keeps chunk 1's 100 rows; the previous body fails it.
-- statement_timeout = 110s and search_path RESTATED (CREATE OR REPLACE replaces the SET clauses); on pg_cron
-- the 120 s role cap is what binds, which the 80 s budget sits under.
-- anon-exec: unchanged (rpc_wmc_selfheal_recent) — CREATE OR REPLACE of an existing fn, same signature; ACL preserved.
-- Pin: supabase/tests/rpc_wmc_selfheal_recent.sql.
-- REVERT: re-apply rpc_wmc_selfheal_recent from 20261110004700_audit_20261109_wmc_selfheal_skips_candy_and_writes_only_what_it_can_fill.sql
--   (its CREATE OR REPLACE block only).

DO $guard$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.rpc_wmc_selfheal_recent(integer)'::regprocedure)
     IS DISTINCT FROM '90ab455b6c1211a7625f6060910f9d26' THEN
    RAISE EXCEPTION 'rpc_wmc_selfheal_recent is not the 20261110004700 body this was written against; re-read it before replacing';
  END IF;
END $guard$;

CREATE OR REPLACE FUNCTION public.rpc_wmc_selfheal_recent(p_days integer DEFAULT 14)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET statement_timeout TO '110s'
AS $function$
DECLARE
  v_started timestamptz := clock_timestamp();
  v_healed  int := 0;
  v_ok      boolean := true;
  v_err     text := NULL;
  v_ids     uuid[];
  v_i       int := 1;
  v_n       int;
  v_left    int := 0;
BEGIN
  -- 2026-12-05: READ the fillable ids once, then WRITE them in 100-row chunks, starting no chunk after 80 s.
  --   The one-statement UPDATE was killed at the 120 s pg_cron cap on 12-04 and 12-05 (2:31 AM PT) and wrote
  --   0 both times, so the backlog only grew: 140 rows healed in 57.7 s on 12-03 (~0.4 s per non-HOT wmc
  --   write among the 2:31 AM writers), 508 fillable by 12-05 9 AM PT. The READ is cheap (1.8 s / 271 k
  --   buffers for those 508, measured 12-05). A slow night now heals part of the backlog instead of none;
  --   ids not reached are logged as extra.left and stay in the 3-day window for the next night. Each chunk
  --   UPDATE repeats the full fill rule, so a row another writer filled since the read is not rewritten.
  --   After a caught error nothing runs but the log and the RETURN (R118). The fill rule is unchanged.
  BEGIN
    SELECT array_agg(wmc.id ORDER BY wmc.id) INTO v_ids
      FROM public.wallet_moments_cache wmc
      JOIN public.editions e
        ON e.collection_id = wmc.collection_id
       AND e.external_id   = wmc.edition_key
     -- 2026-11-09: Candy belongs to candy_wmc_label_fill_step (same rule, row-budgeted).
     WHERE e.collection_id <> '209ade70-32c5-4470-bc7c-4793d660f713'::uuid
       AND wmc.edition_key IS NOT NULL
       AND wmc.created_at > now() - make_interval(days => GREATEST(p_days, 1))
       AND (wmc.tier IS NULL OR wmc.player_name IS NULL OR wmc.set_name IS NULL
            OR wmc.mint_count IS NULL OR wmc.team_name IS NULL)
       -- 2026-11-09: only a row the edition can actually FILL — never a COALESCE no-op write.
       AND (  (wmc.tier IS NULL AND e.tier IS NOT NULL)
           OR (wmc.player_name IS NULL AND COALESCE(e.player_name, e.team_name) IS NOT NULL)
           OR (wmc.set_name IS NULL AND e.set_name IS NOT NULL)
           OR (wmc.mint_count IS NULL AND e.circulation_count IS NOT NULL)
           OR (wmc.team_name IS NULL AND e.team_name IS NOT NULL));
  EXCEPTION WHEN query_canceled OR OTHERS THEN
    v_ok := false; v_err := SQLERRM;
  END;

  WHILE v_ok AND v_ids IS NOT NULL AND v_i <= cardinality(v_ids) LOOP
    IF clock_timestamp() - v_started > interval '80 seconds' THEN
      v_left := cardinality(v_ids) - v_i + 1;
      EXIT;
    END IF;
    BEGIN
      UPDATE public.wallet_moments_cache wmc
         SET tier        = COALESCE(wmc.tier,        e.tier::text),
             player_name = COALESCE(wmc.player_name, e.player_name, e.team_name),
             set_name    = COALESCE(wmc.set_name,    e.set_name),
             mint_count  = COALESCE(wmc.mint_count,  e.circulation_count),
             team_name   = COALESCE(wmc.team_name,   e.team_name)
        FROM public.editions e
       WHERE wmc.id = ANY (v_ids[v_i : v_i + 99])
         AND e.collection_id = wmc.collection_id
         AND e.external_id   = wmc.edition_key
         AND e.collection_id <> '209ade70-32c5-4470-bc7c-4793d660f713'::uuid
         AND (  (wmc.tier IS NULL AND e.tier IS NOT NULL)
             OR (wmc.player_name IS NULL AND COALESCE(e.player_name, e.team_name) IS NOT NULL)
             OR (wmc.set_name IS NULL AND e.set_name IS NOT NULL)
             OR (wmc.mint_count IS NULL AND e.circulation_count IS NOT NULL)
             OR (wmc.team_name IS NULL AND e.team_name IS NOT NULL));
      GET DIAGNOSTICS v_n = ROW_COUNT;
      v_healed := v_healed + v_n;
    EXCEPTION WHEN query_canceled OR OTHERS THEN
      v_ok := false; v_err := SQLERRM;
      v_left := cardinality(v_ids) - v_i + 1;
    END;
    v_i := v_i + 100;
  END LOOP;

  PERFORM public.log_pipeline_run(
    'wmc-metadata-selfheal',
    v_started, COALESCE(cardinality(v_ids), 0), v_healed, 0, v_ok, v_err, NULL, NULL, NULL,
    jsonb_build_object('scope', 'recent_' || GREATEST(p_days,1) || 'd',
                       'left', v_left,
                       'elapsed_ms', round(extract(epoch FROM clock_timestamp() - v_started) * 1000))
  );
  RETURN v_healed;
END;
$function$;
