-- audit_20261205_derive_pinnacle_wmc_drift_arm_time_bounded_chunks
--
-- Cowork (cloud, attended), written 2026-12-05 ~9:30 AM PT. One function: derive_pinnacle_wmc_from_catalog
-- (called hourly at :37 PT by /api/cron/pinnacle-wmc-render-id). Queue item 7 of the 12-05 overnight
-- handoff (threshold met: 3 drift-arm kills in 7 days).
--
-- WHY. Since 20261204145649 a statement_timeout kill in the rotating drift arm keeps the underived arm's
-- rows, but it still discards ALL of the drift arm's work, and the drift arm has no bound but the 90 s kill.
-- It was killed 3 times in 7 days (12-04 1:38 PM slot 21, 7:37 PM slot 3, 10:37 PM PT slot 6), each after
-- the underived arm had kept its 1,000. The overnight pass proposed a 100-row cap on the UPDATE. Measured
-- 12-05 ~9:15 AM PT on a quiet minute: the slot's drift READ alone is 4,132 blocks from disk, 2.4 s, to
-- inspect ~4,700 joined rows and find a few dozen drifted ones, so a row cap would not shorten the read,
-- and the read is not what runs out 45 s: the kills are contention at :37/:38 among the wmc writers.
-- WHAT. The drift arm becomes the same shape as the underived arm: READ the slot's drifted ids once, then
-- WRITE them in 50-row chunks (the chunk UPDATE keeps the full drift predicate), each chunk in its own
-- subtransaction, starting no chunk after 75 s of the call. A kill inside a chunk discards only that chunk;
-- the chunks before it stay. Logged to `pinnacle-wmc-drift-arm`: a kill as ok=false (as before), a slot cut
-- short by the budget as ok=true; both with rows_found = ids read, rows_written = drift rows kept, and
-- extra.left = ids not reached. After a caught kill nothing runs but one log_pipeline_run and the RETURN
-- (R118). The underived arm, its chunks and 45 s budget, the slot rule and the drift predicate are unchanged.
-- Proof: supabase/tests/derive_pinnacle_wmc_from_catalog.sql on local Postgres 16 (the fixture's id is now
-- uuid, as production's is), incl. a kill in the SECOND chunk that keeps the first chunk's 50 rows.
-- statement_timeout = 90s and search_path RESTATED (CREATE OR REPLACE replaces the SET clauses).
-- anon-exec: intentional — unchanged; CREATE OR REPLACE with the same signature keeps the existing grants (derive_pinnacle_wmc_from_catalog)
-- Pin: supabase/tests/derive_pinnacle_wmc_from_catalog.sql.
-- REVERT: re-apply the function from 20261204145649_audit_20261204_derive_pinnacle_wmc_drift_arm_kill_keeps_underived.sql
--   (its own md5 guard expects the 20261204071537 body, so run only its CREATE OR REPLACE block).

DO $guard$
DECLARE
  v_md5 text;
BEGIN
  SELECT md5(trim(regexp_replace(prosrc, '\s+', ' ', 'g'))) INTO v_md5
    FROM pg_proc WHERE oid = 'public.derive_pinnacle_wmc_from_catalog()'::regprocedure;
  IF v_md5 IS DISTINCT FROM '7119ffc57de7edc78059d308a6833f8a' THEN
    RAISE EXCEPTION 'derive_pinnacle_wmc_from_catalog is not the 20261204145649 body this was written against (md5 %); re-read it before replacing', v_md5;
  END IF;
END $guard$;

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
  v_drift integer := 0;
  v_slot  integer := extract(hour FROM (now() AT TIME ZONE 'UTC'))::integer;
  v_t0    timestamptz := clock_timestamp();
  v_ids   uuid[];
  v_i     integer := 1;
  v_left  integer := 0;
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

  IF clock_timestamp() - v_t0 > interval '45 seconds' THEN
    RETURN v_count;
  END IF;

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
  RETURN v_count + v_drift;
END;
$function$;
