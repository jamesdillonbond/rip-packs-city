-- audit_20261203_derive_pinnacle_wmc_time_bounded_chunks
--
-- 2026-12-03 ~11:30 PM PT (Claude Code, laptop; Trevor: "keep going ... work through anything unresolved").
-- Closes inbox 2026-12-04T0406Z + 2026-12-04T0705Z (daytime monitor: the derive failed 7:37, 8:37, 9:37 and
-- 10:37 PM PT after the 1,200-row cap, 20261204014756).
--
-- WHY (measured 12-03 ~11:15 PM PT):
--   * The function is fast in isolation: called as postgres on the live 4,000-row backlog (rolled back) it
--     updated 1,339 rows in 7.4 s; EXPLAIN ANALYZE of 100 arm-A rows: 205 ms (~2 ms/row).
--   * In production it is not: the 10:37 PM tick's call was killed at 10:39:25 PM PT (postgres_logs, 57014,
--     user authenticator) while in ARM B (function line 69) — the 90 s budget was spent by arm A + B together.
--     The same second-cluster also killed detect_pipelines_without_success at 10:38:45 PM PT.
--   * The derive runs at ~:38-:39 PT, beside wmc writers sharing those minutes (cron.job_run_details,
--     10:33-10:40 PM PT: refresh_wmc_fmv_changed 47 s, heal_wmc_player_names_from_catalog 33 s,
--     edition-offer-seen-stamp 54 s, panini-offer-spread 86 s, wmc-parallel-rekey 22 s).
--   * Arm B is NOT large: every UTC slot joins 3.1k-5.2k rows and 3-30 of them drift.
--   So the per-row cost swings >30x with what else is running; any FIXED row cap is a guess that fails
--   on a busy minute, fails the whole call, and leaves the backlog to grow 1,000/hour.
-- WHAT. Arm A in 200-row chunks under a 45 s elapsed budget (clock_timestamp), then arm B only if the budget
--   is not spent. A busy hour now derives fewer rows instead of none; a quiet one drains the backlog.
--   Chunks still pick only rows WITH a named catalog match (no jam on unmatchable rows).
-- statement_timeout = 90s RESTATED (CREATE OR REPLACE replaces the SET clauses).
-- anon-exec: intentional — unchanged; CREATE OR REPLACE with the same signature keeps the existing grants (postgres + service_role only) (derive_pinnacle_wmc_from_catalog)
-- Pin: supabase/tests/derive_pinnacle_wmc_from_catalog.sql (repointed here; cap cases rewritten for chunks).
-- REVERT: re-apply the function from 20261204014756_audit_20261203_derive_pinnacle_wmc_cap_underived_arm_1200.sql.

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
    AND c.character_name IS NOT NULL
    AND abs(hashtext(c.render_id)) % 24 = v_slot
    AND (
      w.character_name IS DISTINCT FROM c.character_name
      OR w.set_name IS DISTINCT FROM c.set_name
      OR w.image_url IS DISTINCT FROM c.thumbnail_url
      OR w.mint_count IS DISTINCT FROM COALESCE(c.total_minted, w.mint_count)
      OR ((w.player_name IS NULL OR w.player_name = 'Unknown') AND ch.player IS NOT NULL)
    );
  GET DIAGNOSTICS v_drift = ROW_COUNT;
  RETURN v_count + v_drift;
END;
$function$;
