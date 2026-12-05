-- audit_20261205_pinnacle_drift_arm_own_job_at_55
--
-- Cowork (cloud, attended), written 2026-12-05 ~2:50 PM PT. Daytime-monitor filing 12-05 2:05 PM PT: the
-- Pinnacle drift arm was killed at 11:38 AM PT AFTER the 9:05 AM chunking fix (20261205170447), slot 19,
-- extra.kept_derived 1000, rows_found NULL — the kill hit its READ, before any chunk.
--
-- WHY. The drift arm ran inside derive_pinnacle_wmc_from_catalog() AFTER the underived arm (up to ~45 s), at
-- :37 PT — and :37/:38 are the two busiest minutes of the hour: 192 / 251 busy cron-seconds per hour, averaged
-- over the last 48 h of cron.job_run_details (runs > 5 s, overlap per minute). The slot's drift read is 2.4 s /
-- 4,132 blocks cold on a quiet minute but could not finish in the ~45 s left beside the :37 wmc writers.
-- Chunking the WRITES could not help a slow READ.
-- WHAT.
--   1. public.derive_pinnacle_wmc_drift_slot(): the drift arm, verbatim in rule (slot = this UTC hour, drift
--      predicate, ids read once, 50-row chunks each in its own subtransaction, no chunk after 75 s, kill caught
--      and logged to `pinnacle-wmc-drift-arm`), now on its OWN call and budget.
--   2. derive_pinnacle_wmc_from_catalog(): the underived arm only (unchanged); it returns after it.
--   3. pg_cron `rpc-pinnacle-wmc-drift-slot`, '55 * * * *' — :55 is the quietest minute (7 busy s/h). The
--      slot is still the UTC hour, so every (row, catalog) pair is still checked once a day.
-- Proof: supabase/tests/derive_pinnacle_wmc_from_catalog.sql on local Postgres 16 (both functions pinned; the
-- :37 call no longer touches drift and the :55 call heals it); the 20261205170447 combined body fails it.
-- anon-exec: revoked (derive_pinnacle_wmc_drift_slot) — new fn; REVOKE FROM PUBLIC, anon, authenticated + GRANT postgres, service_role, matching derive_pinnacle_wmc_from_catalog's ACL.
-- anon-exec: intentional — unchanged; CREATE OR REPLACE with the same signature keeps the existing grants (derive_pinnacle_wmc_from_catalog)
-- Pin: supabase/tests/derive_pinnacle_wmc_from_catalog.sql (both functions).
-- REVERT: SELECT cron.unschedule('rpc-pinnacle-wmc-drift-slot'); re-apply derive_pinnacle_wmc_from_catalog from
--   20261205170447 (its CREATE OR REPLACE block only); DROP FUNCTION public.derive_pinnacle_wmc_drift_slot().

DO $guard$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.derive_pinnacle_wmc_from_catalog()'::regprocedure)
     IS DISTINCT FROM '9ac90c5d2ad7c8393957602fa97c34a0' THEN
    RAISE EXCEPTION 'derive_pinnacle_wmc_from_catalog is not the 20261205170447 body this was written against; re-read it before replacing';
  END IF;
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'rpc-pinnacle-wmc-drift-slot') THEN
    RAISE EXCEPTION 'rpc-pinnacle-wmc-drift-slot already scheduled; re-read before re-applying';
  END IF;
END $guard$;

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
  BEGIN
    SELECT array_agg(w.id ORDER BY w.id) INTO v_ids
      FROM wallet_moments_cache w
      JOIN pinnacle_catalog c ON w.render_id = c.render_id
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
     WHERE w.collection_id = '7dd9dd11-e8b6-45c4-ac99-71331f959714'
       AND c.character_name IS NOT NULL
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
  RETURN v_drift;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.derive_pinnacle_wmc_drift_slot() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.derive_pinnacle_wmc_drift_slot() TO postgres, service_role;

CREATE OR REPLACE FUNCTION public.derive_pinnacle_wmc_from_catalog()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '90s'
AS $function$
DECLARE
  v_count integer := 0;
  v_n     integer;
  v_t0    timestamptz := clock_timestamp();
BEGIN
  -- 2026-12-03: TWO ARMS instead of one full sweep (the full sweep read 91k joined rows to update ~1k,
  -- 87 s cold, and timed out at 90 s on 1 run in 3 once owner discovery grew the backlog).
  -- ARM A (every call): rows that HAVE a render_id but were never derived (character_name IS NULL),
  --   read through idx_wmc_pinnacle_render_set_underived. This is the hourly lane's own output and
  --   any other writer's render_id; 998 of the 1,009 rows the full sweep would have changed on 12-03.
  -- ARM B (rotating): the full drift check, but only for catalog render_ids in this UTC hour's slot
  --   (abs(hashtext(render_id)) % 24). Every (row, catalog) pair is still checked once a day; catalog
  --   drift (a renamed pin) and a row another writer named wrongly now heal within 24 h, not 1 h.
  -- player_name is FILLED (NULL or the literal 'Unknown' only, never rewritten) in both arms, from the
  -- pin's `characters` trait formatted as backfill_pinnacle_wmc_metadata_from_editions formats it.
  -- 2026-12-03 (later): ARM A is CAPPED at 1,200 rows per call. The cost is the WRITE, not the read:
  --   every derived row is a non-HOT update through wallet_moments_cache's 22 indexes (~45-56 ms/row
  --   cold), so an uncapped arm A facing a failed tick's leftovers (~2,000 rows) ran past 90 s, failed,
  --   and doubled the next tick's backlog. The cap picks only rows WITH a named catalog match, so every
  --   picked row is updated and leaves the partial index: the head can never jam on unmatchable rows.
  -- 2026-12-03 (night): a fixed cap is a guess at a per-row cost that is not stable — 2 ms/row alone,
  --   >75 ms/row at :38 PT among the wmc writers that share that minute (4 ticks killed after the cap).
  --   So the work is TIME-BOUNDED instead: arm A runs in 200-row chunks and starts no chunk after 45 s;
  --   arm B runs only if the budget is not spent (a skipped slot waits a day). Every chunk is a separate
  --   statement inside this call, so a slow hour derives fewer rows instead of none, and the call ends
  --   well inside the 90 s statement_timeout. The return value is still the rows actually updated.
  LOOP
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
    AND w.collection_id = '7dd9dd11-e8b6-45c4-ac99-71331f959714'
    AND w.render_id IS NOT NULL
    AND w.character_name IS NULL
    AND c.character_name IS NOT NULL
    AND w.id IN (
      SELECT u.id
        FROM wallet_moments_cache u
        JOIN pinnacle_catalog uc ON uc.render_id = u.render_id
       WHERE u.collection_id = '7dd9dd11-e8b6-45c4-ac99-71331f959714'
         AND u.render_id IS NOT NULL
         AND u.character_name IS NULL
         AND uc.character_name IS NOT NULL
       LIMIT 200
    );
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_count := v_count + v_n;
  EXIT WHEN v_n < 200 OR clock_timestamp() - v_t0 > interval '45 seconds';
  END LOOP;

  -- 2026-12-05 (afternoon): the rotating drift arm moved OUT of this call into
  --   public.derive_pinnacle_wmc_drift_slot(), its own pg_cron job at :55 (rpc-pinnacle-wmc-drift-slot). Chunking
  --   its writes (20261205170447) was not enough: at 11:38 AM PT it was killed in its READ (rows_found NULL),
  --   because it ran AFTER this arm's ~45 s, at :37/:38 — the two busiest minutes of the hour (192 / 251 busy
  --   cron-seconds per hour over 48 h; :55 is the quietest at 7). The underived arm above is unchanged.
  RETURN v_count;
END;
$function$;

SELECT cron.schedule('rpc-pinnacle-wmc-drift-slot', '55 * * * *', 'SELECT public.derive_pinnacle_wmc_drift_slot()');

DO $post$
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-pinnacle-wmc-drift-slot' AND schedule = '55 * * * *' AND active) <> 1 THEN
    RAISE EXCEPTION 'rpc-pinnacle-wmc-drift-slot not scheduled as expected';
  END IF;
END $post$;
