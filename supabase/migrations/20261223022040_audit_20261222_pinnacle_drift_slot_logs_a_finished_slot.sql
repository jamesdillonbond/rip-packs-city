-- 2026-12-22 ~6:19 PM PT (Claude Code cloud; Trevor: "Keep going").
-- derive_pinnacle_wmc_drift_slot: a slot the arm FINISHES now logs an ok pipeline_runs row.
-- WHY: only a kill or a budget stop logged anything, so get_pipeline_alerts saw this lane's failures and nothing
-- else ("3/9 failed" when 13 of 13 visible runs had in fact written nothing, and runs that worked were invisible).
-- With the read fixed (20261223020009) most hours now finish, and without this row a working arm and a dead job
-- read the same: silence. One row per hour (24/day); rows_written = the chunk UPDATEs' ROW_COUNT, rows_found =
-- ids read, left 0. Nothing else changes.
-- Test: supabase/tests/derive_pinnacle_wmc_from_catalog.sql (verbatim copy). The run-count assertions now count
-- FAILED runs, and new ones pin the ok rows (count, rows written, the healing call's row).
-- REVERT: re-apply the body from 20261223020009_audit_20261222_pinnacle_drift_slot_reads_per_render.sql
-- (guard on this file's live md5; re-read prosrc first).
DO $guard$
DECLARE v text;
BEGIN
  SELECT md5(prosrc) INTO v FROM pg_proc WHERE oid = 'public.derive_pinnacle_wmc_drift_slot()'::regprocedure;
  IF v IS DISTINCT FROM '3b480c1a4560cc522b87949c01ad5f71' THEN
    RAISE EXCEPTION 'derive_pinnacle_wmc_drift_slot changed since it was read (md5 %); re-read it before replacing', v;
  END IF;
END
$guard$;

CREATE OR REPLACE FUNCTION public.derive_pinnacle_wmc_drift_slot()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '90s'
AS $function$
DECLARE
  v_n     integer;
  v_count integer := 0;  -- always 0 here: the underived arm is derive_pinnacle_wmc_from_catalog's (kept for the log shape)
  v_drift integer := 0;
  v_slot  integer := extract(hour FROM (now() AT TIME ZONE 'UTC'))::integer;
  v_t0    timestamptz := clock_timestamp();
  v_ids   uuid[];
  v_i     integer := 1;
  v_left  integer := 0;
BEGIN
  -- 2026-12-05 (afternoon): the ROTATING DRIFT ARM of derive_pinnacle_wmc_from_catalog(), moved into its own
  --   call on its own pg_cron job at :55 (rpc-pinnacle-wmc-drift-slot), the quietest minute of the hour (7
  --   busy cron-seconds per hour over 48 h, against 192 / 251 at :37 / :38 where it used to run AFTER the
  --   underived arm's ~45 s). At 11:38 AM PT 12-05 it was killed in its READ (rows_found NULL) with the chunked
  --   writes of 20261205170447 already live: the read is 2.4 s cold on a quiet minute and could not finish in
  --   the ~45 s left at :37. Slot rule, drift predicate, chunks, budget and log are unchanged; the 75 s budget
  --   is now measured from THIS call's start. Each UTC hour still checks its slot, so every (row, catalog)
  --   pair is still checked once a day.
  -- 2026-12-04: the drift arm runs in its OWN block. It has no budget of its own (it starts whenever the
  --   underived arm finished inside 45 s) and its read is ~3.4k random page reads when wallet_moments_cache
  --   is cold (4.8 s alone on a quiet minute, 25 ms straight after), so beside the other wmc writers at :38
  --   it can run out the 90 s. A kill there rolled back the underived arm's chunks too: the 12-04 1:37 AM PT
  --   tick derived 0. Now the kill is caught: the block is a subtransaction, so the drift arm's own work is
  --   discarded, the underived arm's rows stay, and the miss is RECORDED as a failed
  --   `pinnacle-wmc-drift-arm` run (the slot it missed is next checked in 24 h). The statement timer is not
  --   re-armed after the catch; what follows it is one log_pipeline_run and the RETURN, the only shape in
  --   which catching query_canceled is safe (R118). ONLY query_canceled is caught: any other error in the
  --   drift arm still fails the call, as before.
  -- 2026-12-05: the drift arm is TIME-BOUNDED like the underived arm. It was still killed 3 times in 7 days
  --   (slots 21, 3, 6 — three of the five heaviest), each time after the underived arm had kept its 1,000:
  --   one UPDATE over the whole slot had nothing to stop it but the 90 s kill, and a kill discarded all of
  --   it. Now the slot's drifted ids are READ once (2.4 s / 4,132 blocks cold for the slot read alone,
  --   12-05 9 AM PT), then written in 50-row chunks, each chunk in its own subtransaction, starting no chunk
  --   after 75 s. A kill inside a chunk discards only that chunk; the chunks before it stay. A slot cut short
  --   by the budget is logged ok=true with what it wrote and how many ids it left (`left`); a kill is logged
  --   ok=false as before. Either way the rest waits for the slot's next hour (24 h), as before. The chunk
  --   UPDATE keeps the full drift predicate, so an id that stopped drifting since the read is not rewritten.
  --   After a caught kill nothing runs but one log_pipeline_run and the RETURN (R118).
  -- 2026-12-22: the read starts from the SLOT's catalog rows and probes each render's wallet rows by
  --   idx_wmc_render_id (the OFFSET 0 fence keeps it a per-render probe). The join form above it was planned
  --   as a merge join that walked EVERY Pinnacle wallet row (135k rows, ~126k buffers) to keep one slot's
  --   ~6.5k. Warm that is 0.4 s; cold it is 78-114 s, past the 75 s budget, so for days every logged run
  --   left ALL its ids unwritten (rows_found = left, kept_drift 0) and 484 drifted rows sat unhealed across
  --   the 24 slots. Per-render: ~7k buffers for slot 2 (1.1 s with 2.2k cold reads). Same ids on all 24
  --   slots (484 = 484). The 90 s in this function's SET never arms in its own call; the 120 s server
  --   default is what kills it (docs/reference/database.md).
  BEGIN
    SELECT array_agg(w.id ORDER BY w.id) INTO v_ids
      FROM pinnacle_catalog c
      CROSS JOIN LATERAL (
        SELECT w0.id, w0.character_name, w0.set_name, w0.image_url, w0.mint_count, w0.player_name
          FROM wallet_moments_cache w0
         WHERE w0.render_id = c.render_id
           AND w0.collection_id = '7dd9dd11-e8b6-45c4-ac99-71331f959714'
        OFFSET 0
      ) w
      CROSS JOIN LATERAL (
        SELECT COALESCE(
                 CASE cardinality(a.arr)
                   WHEN 0 THEN NULL
                   WHEN 1 THEN a.arr[1]
                   ELSE array_to_string(a.arr[1:cardinality(a.arr) - 1], ', ')
                        || ' & ' || a.arr[cardinality(a.arr)]
                 END,
                 NULLIF(btrim(c.character_name), '')
               ) AS player
          FROM (
            SELECT ARRAY(
              SELECT btrim(u.x)
                FROM unnest(c.characters) WITH ORDINALITY AS u(x, o)
               WHERE btrim(u.x) <> ''
               ORDER BY u.o
            ) AS arr
          ) a
      ) ch
     WHERE c.character_name IS NOT NULL
       AND abs(hashtext(c.render_id)) % 24 = v_slot
       AND (
         w.character_name IS DISTINCT FROM c.character_name
         OR w.set_name IS DISTINCT FROM c.set_name
         OR w.image_url IS DISTINCT FROM c.thumbnail_url
         OR w.mint_count IS DISTINCT FROM COALESCE(c.total_minted, w.mint_count)
         OR ((w.player_name IS NULL OR w.player_name = 'Unknown') AND ch.player IS NOT NULL)
       );
  EXCEPTION WHEN query_canceled THEN
    PERFORM public.log_pipeline_run('pinnacle-wmc-drift-arm', v_t0, cardinality(v_ids), v_drift, NULL, false,
                                    SQLSTATE || ': ' || SQLERRM, 'disney_pinnacle', NULL, NULL,
                                    jsonb_build_object('slot', v_slot, 'kept_derived', v_count, 'kept_drift', v_drift,
                                                       'left', v_left,
                                                       'elapsed_ms', (extract(epoch from clock_timestamp() - v_t0) * 1000)::int));
    RETURN v_count;
  END;

  WHILE v_ids IS NOT NULL AND v_i <= cardinality(v_ids) LOOP
    IF clock_timestamp() - v_t0 > interval '75 seconds' THEN
      v_left := cardinality(v_ids) - v_i + 1;
      PERFORM public.log_pipeline_run('pinnacle-wmc-drift-arm', v_t0, cardinality(v_ids), v_drift, NULL, true,
                                      NULL, 'disney_pinnacle', NULL, NULL,
                                      jsonb_build_object('slot', v_slot, 'kept_derived', v_count, 'kept_drift', v_drift,
                                                         'left', v_left,
                                                         'elapsed_ms', (extract(epoch from clock_timestamp() - v_t0) * 1000)::int));
      RETURN v_count + v_drift;
    END IF;
    BEGIN
    UPDATE wallet_moments_cache w
    SET character_name = c.character_name,
        set_name       = c.set_name,
        mint_count     = COALESCE(c.total_minted, w.mint_count),
        image_url      = c.thumbnail_url,
        player_name    = CASE
                           WHEN w.player_name IS NULL OR w.player_name = 'Unknown'
                           THEN COALESCE(ch.player, w.player_name)
                           ELSE w.player_name
                         END
    FROM pinnacle_catalog c
    CROSS JOIN LATERAL (
      SELECT COALESCE(
               CASE cardinality(a.arr)
                 WHEN 0 THEN NULL
                 WHEN 1 THEN a.arr[1]
                 ELSE array_to_string(a.arr[1:cardinality(a.arr) - 1], ', ')
                      || ' & ' || a.arr[cardinality(a.arr)]
               END,
               NULLIF(btrim(c.character_name), '')
             ) AS player
        FROM (
          SELECT ARRAY(
            SELECT btrim(u.x)
              FROM unnest(c.characters) WITH ORDINALITY AS u(x, o)
             WHERE btrim(u.x) <> ''
             ORDER BY u.o
          ) AS arr
        ) a
    ) ch
    WHERE w.render_id = c.render_id
      AND w.id = ANY (v_ids[v_i : v_i + 49])
      AND w.collection_id = '7dd9dd11-e8b6-45c4-ac99-71331f959714'
      AND c.character_name IS NOT NULL
      AND abs(hashtext(c.render_id)) % 24 = v_slot
      AND (
        w.character_name IS DISTINCT FROM c.character_name
        OR w.set_name IS DISTINCT FROM c.set_name
        OR w.image_url IS DISTINCT FROM c.thumbnail_url
        OR w.mint_count IS DISTINCT FROM COALESCE(c.total_minted, w.mint_count)
        OR ((w.player_name IS NULL OR w.player_name = 'Unknown') AND ch.player IS NOT NULL)
      );
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_drift := v_drift + v_n;
    EXCEPTION WHEN query_canceled THEN
      v_left := cardinality(v_ids) - v_i + 1;
      PERFORM public.log_pipeline_run('pinnacle-wmc-drift-arm', v_t0, cardinality(v_ids), v_drift, NULL, false,
                                      SQLSTATE || ': ' || SQLERRM, 'disney_pinnacle', NULL, NULL,
                                      jsonb_build_object('slot', v_slot, 'kept_derived', v_count, 'kept_drift', v_drift,
                                                         'left', v_left,
                                                         'elapsed_ms', (extract(epoch from clock_timestamp() - v_t0) * 1000)::int));
      RETURN v_count + v_drift;
    END;
    v_i := v_i + 50;
  END LOOP;
  -- 2026-12-22 (evening): a slot the arm FINISHES is logged too, ok with what it wrote. Until now only a kill or
  --   a budget stop wrote a row, so the alarm saw nothing but this lane's failures, and for 4 days every visible
  --   run was one that wrote nothing (rows_found = left) while no run that worked could be seen. rows_written is
  --   the UPDATE's own ROW_COUNT, rows_found the ids read (0 on a slot with no drift).
  PERFORM public.log_pipeline_run('pinnacle-wmc-drift-arm', v_t0, COALESCE(cardinality(v_ids), 0), v_drift, NULL, true,
                                  NULL, 'disney_pinnacle', NULL, NULL,
                                  jsonb_build_object('slot', v_slot, 'kept_derived', v_count, 'kept_drift', v_drift,
                                                     'left', 0,
                                                     'elapsed_ms', (extract(epoch from clock_timestamp() - v_t0) * 1000)::int));
  RETURN v_drift;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.derive_pinnacle_wmc_drift_slot() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.derive_pinnacle_wmc_drift_slot() TO postgres, service_role;
