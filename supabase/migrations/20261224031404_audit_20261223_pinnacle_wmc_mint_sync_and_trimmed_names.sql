-- audit_20261223_pinnacle_wmc_mint_sync_and_trimmed_names — 2026-12-23 ~7 PM PT (Claude Code cloud; Trevor,
-- on the 6:20 PM PT verification: "Have it go faster, don't settle for poor performance").
--
-- FINDING (docs/handoff-2026-12-22-overnight-pass.md, "scheduled verification"). 2,346 Pinnacle wallet rows read as
-- drifted from their catalog row while the drift arm was healthy (24 of 24 runs ok, nothing left unwritten):
--   * 2,314 were mint_count only. The catalogue route (app/api/admin/backfill-pinnacle-catalog) raises
--     pinnacle_catalog.total_minted on every run while a set is still minting (minted_raised 21-94 per run, 94 at
--     5:45 PM PT 12-23), and a wallet row only followed on its render's hour of the 24-slot rotation: up to 24 h
--     behind. Slots healed at 1:55-4:55 PM PT were behind again after the 5:45 PM PT raise.
--   * 32 were character_name. Two catalog names carry a stray space ("Angus " on LEEV1-YOTH-ANGU-E6,
--     " DUM-Series Pit Droid" on LEV2-SWDR-PIT-S6). The two derive functions wrote the name as it is;
--     backfill_pinnacle_wmc_metadata_from_editions (the wallet-walk post-pass) writes NULLIF(btrim(...), ''). Each
--     undid the other, so 64 rows on those two renders were rewritten over and over (seen in motion at 6:49 PM PT:
--     32 padded rows from the 6:55 AM PT slot, 9 already trimmed back).
--
-- WHAT.
--   1. NEW sync_pinnacle_wmc_mint_counts(render_ids, limit) -> {"picked": n, "written": m}. For the renders named,
--      sets mint_count on the Pinnacle wallet rows that differ from pinnacle_catalog.total_minted, at most `limit`
--      rows a call (default 200, clamped 1-1000). The route calls it right after it has changed total_minted, for
--      exactly the renders it changed, and repeats while picked = limit. Row-bounded because each row is a non-HOT
--      update through 22 indexes (mint_count is INCLUDEd in idx_wmc_wallet_coll_ek_fmv_tier) and service_role's
--      statement_timeout is 30 s; the largest render holds 346 wallet rows. A row the call fixed no longer matches,
--      so each call starts on what is left. Read measured on production before this apply: catalog by primary key,
--      one idx_wmc_render_id probe per render, 200 rows in 523 wallet-side buffers (1.3 s with 455 cold reads).
--      SECURITY INVOKER: only the server (service_role) may run it, and it needs nothing the caller lacks.
--   2. derive_pinnacle_wmc_from_catalog and derive_pinnacle_wmc_drift_slot write and compare the name TRIMMED, and
--      treat a blank-after-trim catalog name as no name (0 such rows today, 0 NULL names). Nothing else changes in
--      either body: slot rule, chunks, budgets, the other four drift arms and the log shape are as they were.
--      The 24-slot rotation stays as the backstop for every other writer of the catalog.
--
-- NOT changed: the catalog keeps the names as Dapper sends them (lib/pinnacle/atlas-disney.ts keeps list values
-- verbatim on purpose); 397 catalog set_names also carry a stray space, but no writer trims set_name, so there
-- is no disagreement to heal there.
--
-- anon-exec: REVOKED (sync_pinnacle_wmc_mint_counts) — a wallet-cache writer for the catalogue route; service_role only.
-- anon-exec: unchanged (derive_pinnacle_wmc_from_catalog) — CREATE OR REPLACE of an existing fn; ACL preserved, has_function_privilege anon=false, authenticated=false read 6:50 PM PT 12-23.
-- anon-exec: unchanged (derive_pinnacle_wmc_drift_slot) — CREATE OR REPLACE of an existing fn; ACL preserved, has_function_privilege anon=false, authenticated=false read 6:50 PM PT 12-23.
--
-- Tests: supabase/tests/sync_pinnacle_wmc_mint_counts.sql (new pin); supabase/tests/derive_pinnacle_wmc_from_catalog.sql
-- (verbatim copies + the trimmed-name cases). Both replaced bodies are guarded on the live md5 read at 6:50 PM PT.
-- REVERT: DROP FUNCTION public.sync_pinnacle_wmc_mint_counts(text[], integer); (the route then records
-- "wmc mint sync: ..." as its run error until its call is reverted too) and re-apply the two bodies from
-- 20261205224900_audit_20261205_pinnacle_drift_arm_own_job_at_55.sql (derive_pinnacle_wmc_from_catalog) and
-- 20261223022040_audit_20261222_pinnacle_drift_slot_logs_a_finished_slot.sql (derive_pinnacle_wmc_drift_slot),
-- after re-reading live prosrc.
DO $guard$
DECLARE v text;
BEGIN
  SELECT md5(prosrc) INTO v FROM pg_proc WHERE oid = 'public.derive_pinnacle_wmc_from_catalog()'::regprocedure;
  IF v IS DISTINCT FROM '6f5179bab61361dc88cd6180a27c9cf7' THEN
    RAISE EXCEPTION 'derive_pinnacle_wmc_from_catalog changed since it was read (md5 %); re-read it before replacing', v;
  END IF;
  SELECT md5(prosrc) INTO v FROM pg_proc WHERE oid = 'public.derive_pinnacle_wmc_drift_slot()'::regprocedure;
  IF v IS DISTINCT FROM '6e592f13dc22869ce55748f775295c51' THEN
    RAISE EXCEPTION 'derive_pinnacle_wmc_drift_slot changed since it was read (md5 %); re-read it before replacing', v;
  END IF;
END
$guard$;

CREATE OR REPLACE FUNCTION public.sync_pinnacle_wmc_mint_counts(p_render_ids text[], p_limit integer DEFAULT 200)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  v_limit   integer := LEAST(GREATEST(COALESCE(p_limit, 200), 1), 1000);
  v_picked  integer := 0;
  v_written integer := 0;
BEGIN
  -- 2026-12-23: the catalogue route's own heal for the mint counts it has just changed. `picked` is the rows
  --   found behind (at most v_limit), `written` the UPDATE's own ROW_COUNT; picked = v_limit means "call again".
  --   The pick starts from the named catalog rows (primary key) and probes each render's wallet rows by
  --   idx_wmc_render_id; the OFFSET 0 fence keeps it a per-render probe, as in derive_pinnacle_wmc_drift_slot.
  --   A NULL catalog count is never written (the derive functions keep the row's own count there too).
  IF p_render_ids IS NULL OR cardinality(p_render_ids) = 0 THEN
    RETURN jsonb_build_object('picked', 0, 'written', 0);
  END IF;
  WITH pick AS MATERIALIZED (
    SELECT w0.id, c.total_minted
      FROM pinnacle_catalog c
      CROSS JOIN LATERAL (
        SELECT w1.id
          FROM wallet_moments_cache w1
         WHERE w1.render_id = c.render_id
           AND w1.collection_id = '7dd9dd11-e8b6-45c4-ac99-71331f959714'
           AND w1.mint_count IS DISTINCT FROM c.total_minted
        OFFSET 0
      ) w0
     WHERE c.render_id = ANY (p_render_ids)
       AND c.total_minted IS NOT NULL
     LIMIT v_limit
  ),
  upd AS (
    UPDATE wallet_moments_cache w
       SET mint_count = p.total_minted
      FROM pick p
     WHERE w.id = p.id
       AND w.mint_count IS DISTINCT FROM p.total_minted
    RETURNING 1
  )
  SELECT (SELECT count(*) FROM pick)::int, (SELECT count(*) FROM upd)::int INTO v_picked, v_written;
  RETURN jsonb_build_object('picked', v_picked, 'written', v_written);
END;
$function$;

REVOKE ALL ON FUNCTION public.sync_pinnacle_wmc_mint_counts(text[], integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_pinnacle_wmc_mint_counts(text[], integer) TO service_role;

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
  -- 2026-12-23: the name is written TRIMMED, and a catalog name that is blank after trimming counts as no name.
  --   Two catalog names carry a stray space ("Angus " and " DUM-Series Pit Droid"). This arm and the drift slot
  --   wrote them as they are; backfill_pinnacle_wmc_metadata_from_editions (the wallet-walk post-pass) writes
  --   NULLIF(btrim(...), ''). Each undid the other: 64 wallet rows on those two renders were rewritten day after
  --   day, and 32 always read as drifted. All three writers now agree on the post-pass's expression.
  LOOP
  UPDATE wallet_moments_cache w
  SET character_name = btrim(c.character_name),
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
    AND NULLIF(btrim(c.character_name), '') IS NOT NULL
    AND w.id IN (
      SELECT u.id
        FROM wallet_moments_cache u
        JOIN pinnacle_catalog uc ON uc.render_id = u.render_id
       WHERE u.collection_id = '7dd9dd11-e8b6-45c4-ac99-71331f959714'
         AND u.render_id IS NOT NULL
         AND u.character_name IS NULL
         AND NULLIF(btrim(uc.character_name), '') IS NOT NULL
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
  -- 2026-12-23: the name is compared and written TRIMMED (see derive_pinnacle_wmc_from_catalog), so a row the
  --   wallet-walk post-pass trimmed is no longer "drifted" and is not rewritten with the catalog's stray space.
  --   A catalog name that is blank after trimming counts as no name, as a NULL one always has.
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
     WHERE NULLIF(btrim(c.character_name), '') IS NOT NULL
       AND abs(hashtext(c.render_id)) % 24 = v_slot
       AND (
         w.character_name IS DISTINCT FROM btrim(c.character_name)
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
    SET character_name = btrim(c.character_name),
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
      AND NULLIF(btrim(c.character_name), '') IS NOT NULL
      AND abs(hashtext(c.render_id)) % 24 = v_slot
      AND (
        w.character_name IS DISTINCT FROM btrim(c.character_name)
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
