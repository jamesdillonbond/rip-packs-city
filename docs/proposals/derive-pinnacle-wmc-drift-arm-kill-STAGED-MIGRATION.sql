-- ⏸ STAGED 2026-12-04 ~5:52 AM PT — NOT APPLIED. Proven on a local Postgres 16; the apply needs an operator.
--
-- Why it is staged: this session's `apply_migration` was held for an operator confirmation at
-- ~11:40 PM PT 12-03 and nobody was there, so no migration was sent again. Live
-- derive_pinnacle_wmc_from_catalog is still the 20261204071537 body (whitespace-normalised prosrc md5
-- 1206a831aa8b323abba83d53c325cfd3, read ~5:50 AM PT 12-04; the migration file's body hashes the same).
--
-- TO APPLY (attended, ~10 minutes; not at :35–:42 past the hour, when pinnacle-wmc-render-id calls it):
--   1. Re-read the base: select md5(trim(regexp_replace(prosrc,'\s+',' ','g'))) from pg_proc
--      where oid = 'public.derive_pinnacle_wmc_from_catalog()'::regprocedure;
--      -- must be 1206a831aa8b323abba83d53c325cfd3 (the DO block below refuses otherwise)
--   2. apply_migration, name `audit_20261204_derive_pinnacle_wmc_drift_arm_kill_keeps_underived`, with
--      everything below the STAGED block.
--   3. Post-check: the same md5 query returns 7119ffc57de7edc78059d308a6833f8a; proconfig is still
--      {search_path=public, statement_timeout=90s}; has_function_privilege('anon', oid, 'EXECUTE') and
--      ('authenticated', …) are still false and ('service_role', …) still true;
--      select jsonb_array_length(check_when_others_timeout_blind()) is 0.
--   4. Copy this file (minus this STAGED block) to
--      supabase/migrations/<applied version>_audit_20261204_derive_pinnacle_wmc_drift_arm_kill_keeps_underived.sql.
--   5. Replace supabase/tests/derive_pinnacle_wmc_from_catalog.sql with
--      docs/proposals/derive-pinnacle-wmc-drift-arm-kill-STAGED-pin.sql (replace __VERSION__ in its header),
--      and repoint the `derive_pinnacle_wmc_from_catalog` entry's `migration:` in
--      __tests__/db-invariants-drift-guard.test.ts to the new file.
--   6. Run the pin (psql -v ON_ERROR_STOP=1 -f supabase/tests/_helpers.sql -f supabase/tests/derive_pinnacle_wmc_from_catalog.sql)
--      and `npm run preflight`.
--   7. Delete both STAGED files from docs/proposals/ and ledger it.
-- What to expect after applying: a `pinnacle-wmc-drift-arm` row appears in pipeline_runs ONLY when the
--   drift arm is killed (ok=false, rows_written 0, extra.slot, extra.kept_derived). get_pipeline_alerts()
--   may list it as an `info` running_but_not_succeeding row; that row is true. The same slot failing day
--   after day (same extra.slot) means that slot's drift is not healing and the arm needs its own budget.
-- Falsifier: after applying, a `pinnacle-wmc-render-id` run with derive_error 'canceling statement due to
--   statement timeout' AND derived 0 whose postgres_logs context is the drift arm's UPDATE means this did
--   not take. (A kill in the underived arm still surfaces as before; it cannot happen while a chunk
--   takes under 45 s.)
-- Not changed: the caller's re-send on 57014 (app/api/cron/pinnacle-wmc-render-id/route.ts) stays; after
--   this it only fires for a kill outside the drift arm. The silent skip of the drift arm when the
--   underived arm used the 45 s budget is unchanged and still unrecorded.
-- ─────────────────────────────── end of STAGED block ───────────────────────────────

-- audit_20261204_derive_pinnacle_wmc_drift_arm_kill_keeps_underived
--
-- Claude Code cloud, written 2026-12-04 ~5:52 AM PT (autonomous session). One function:
-- derive_pinnacle_wmc_from_catalog (called hourly at :37 PT by /api/cron/pinnacle-wmc-render-id).
--
-- WHY. The time-bounded rewrite (20261204071537) bounds the underived arm and then runs the rotating
-- drift arm with no budget of its own. On 2026-12-04 the 1:37 AM PT call was killed by statement_timeout
-- at 1:39:42 AM PT at function line 85, the drift arm's UPDATE (postgres_logs; no lock-wait line), and
-- because the whole call is one transaction the underived arm's chunks rolled back with it: derived 0.
-- Measured ~1:45 AM PT, read-only: that arm's join for the current slot is 4,375 rows and 3,440 blocks
-- read from disk in 4.8 s on a quiet minute, and 25 ms with 0 disk reads straight after. The cost is cold
-- wallet_moments_cache pages. The caller has re-sent the derive once on 57014 since 1:57 AM PT
-- (e83e2b605), which carried the 4:37 AM PT tick on its second call; that is a mitigation, and it redoes
-- the underived arm's writes.
-- WHAT. The drift arm's UPDATE runs in its own BEGIN … EXCEPTION WHEN query_canceled block. A kill there
-- discards the drift arm only (subtransaction), keeps the underived arm's rows, logs one failed
-- `pinnacle-wmc-drift-arm` run, and returns the underived count. Nothing else changes: the underived arm,
-- its chunks and budget, the drift arm's statement, the slot rule and the return value on a clean call
-- are byte-identical to 20261204071537.
-- Proof (local Postgres 16, docs/proposals/derive-pinnacle-wmc-drift-arm-kill-STAGED-pin.sql): the
-- previous body dies at line 85 on the pin's kill section, the same line production logged. Six planted
-- defects each fail the pin: no catch; a catch that logs nothing; WHEN OTHERS without query_canceled;
-- a catch of every error; the miss logged ok=true; the kept rows logged as the drift arm's rows_written.
-- statement_timeout = 90s and search_path RESTATED (CREATE OR REPLACE replaces the SET clauses).
-- anon-exec: intentional — unchanged; CREATE OR REPLACE with the same signature keeps the existing grants, verified 12-04 5:50 AM PT anon=false authenticated=false service_role=true (derive_pinnacle_wmc_from_catalog)
-- Pin: supabase/tests/derive_pinnacle_wmc_from_catalog.sql (the staged pin replaces it).
-- REVERT: re-apply the function from 20261204071537_audit_20261203_derive_pinnacle_wmc_time_bounded_chunks.sql.

DO $guard$
DECLARE
  v_md5 text;
BEGIN
  SELECT md5(trim(regexp_replace(prosrc, '\s+', ' ', 'g'))) INTO v_md5
    FROM pg_proc WHERE oid = 'public.derive_pinnacle_wmc_from_catalog()'::regprocedure;
  IF v_md5 IS DISTINCT FROM '1206a831aa8b323abba83d53c325cfd3' THEN
    RAISE EXCEPTION 'derive_pinnacle_wmc_from_catalog is not the 20261204071537 body this was written against (md5 %); re-read it before replacing', v_md5;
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
  EXCEPTION WHEN query_canceled THEN
    v_drift := 0;
    PERFORM public.log_pipeline_run('pinnacle-wmc-drift-arm', v_t0, NULL, 0, NULL, false,
                                    SQLSTATE || ': ' || SQLERRM, 'disney_pinnacle', NULL, NULL,
                                    jsonb_build_object('slot', v_slot, 'kept_derived', v_count,
                                                       'elapsed_ms', (extract(epoch from clock_timestamp() - v_t0) * 1000)::int));
  END;
  RETURN v_count + v_drift;
END;
$function$;
