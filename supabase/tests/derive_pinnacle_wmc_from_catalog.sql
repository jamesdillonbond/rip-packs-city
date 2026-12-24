-- DB invariant: public.derive_pinnacle_wmc_from_catalog — the hourly pass (run by
-- /api/cron/pinnacle-wmc-render-id after it resolves render_ids) that copies a pin's
-- catalog facts onto its wallet_moments_cache rows.
--
-- Pins:
--   * character_name / set_name / mint_count / image_url come from the catalog row
--     matched by render_id (Pinnacle rows only);
--   * player_name is FILLED (NULL or 'Unknown' only) with the pin's `characters` trait,
--     formatted as backfill_pinnacle_wmc_metadata_from_editions formats it — one name,
--     "A & B", "A, B & C" — falling back to character_name for a pin with no character;
--   * an existing player_name is never rewritten;
--   * a non-Pinnacle row with the same render_id is untouched;
--   * the return value is the number of rows updated, and a second run updates 0;
--   * the underived arm works in 200-row chunks (time-bounded at 45 s, not testable here), drains the
--     whole matchable backlog when there is time, and never stops early on rows with no named catalog
--     match;
--   * a statement_timeout kill INSIDE the drift arm keeps the underived arm's rows, discards the drift
--     arm's own work, returns the underived count instead of raising, and records the miss as a failed
--     `pinnacle-wmc-drift-arm` run; the next call heals the drift (2026-12-04).
--   * the drift arm writes in 50-row chunks, each in its own subtransaction: a kill in a LATER chunk keeps
--     the earlier chunks' rows and logs them as rows_written, with extra.left = ids not reached (2026-12-05;
--     the 75 s budget is not exercised here). wallet_moments_cache.id is uuid, as in production.
--   * the drift arm is its OWN function on its own :55 job (derive_pinnacle_wmc_drift_slot); the :37 call no
--     longer touches drift, and a kill log carries kept_derived 0 (2026-12-05 afternoon). The cases below
--     run both through _pin_both() unless they test the split.
--   * the name is written and compared TRIMMED in both functions, as the wallet-walk post-pass writes it, and a
--     catalog name that is blank after trimming is no name (2026-12-23).
--
-- The function DDL below is a VERBATIM copy of the committed migration, both functions since 2026-12-23:
-- supabase/migrations/20261224031404_audit_20261223_pinnacle_wmc_mint_sync_and_trimmed_names.sql
-- (before it: 20261205224900_audit_20261205_pinnacle_drift_arm_own_job_at_55.sql for the underived arm, and
-- 20261223022040_audit_20261222_pinnacle_drift_slot_logs_a_finished_slot.sql for the drift slot).
-- __tests__/db-invariants-drift-guard.test.ts fails CI if this copy drifts from it.
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE TABLE public.wallet_moments_cache (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), collection_id uuid, moment_id text, render_id text,
  character_name text, set_name text, mint_count int, image_url text, player_name text);
CREATE TABLE public.pinnacle_catalog (
  render_id text, character_name text, characters text[], set_name text,
  total_minted int, thumbnail_url text);
-- The run log, with the production argument list of the 11-argument log_pipeline_run.
CREATE TABLE public.pipeline_runs (
  id bigserial PRIMARY KEY, pipeline text, collection_slug text, started_at timestamptz,
  finished_at timestamptz, rows_found int, rows_written int, rows_skipped int,
  cursor_before text, cursor_after text, ok boolean, error text, extra jsonb);
CREATE FUNCTION public.log_pipeline_run(
  p_pipeline text, p_started_at timestamptz, p_rows_found int DEFAULT 0, p_rows_written int DEFAULT 0,
  p_rows_skipped int DEFAULT 0, p_ok boolean DEFAULT true, p_error text DEFAULT NULL,
  p_collection_slug text DEFAULT NULL, p_cursor_before text DEFAULT NULL, p_cursor_after text DEFAULT NULL,
  p_extra jsonb DEFAULT NULL) RETURNS bigint LANGUAGE sql AS
'INSERT INTO pipeline_runs (pipeline, collection_slug, started_at, finished_at, rows_found, rows_written,
   rows_skipped, cursor_before, cursor_after, ok, error, extra)
 VALUES (p_pipeline, p_collection_slug, p_started_at, clock_timestamp(), p_rows_found, p_rows_written,
   p_rows_skipped, p_cursor_before, p_cursor_after, p_ok, p_error, p_extra) RETURNING id';

-- >>> BEGIN verbatim derive_pinnacle_wmc_from_catalog (keep byte-identical to the migration) >>>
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

-- <<< END verbatim derive_pinnacle_wmc_from_catalog <<<

-- >>> BEGIN verbatim derive_pinnacle_wmc_drift_slot (keep byte-identical to the migration) >>>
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
-- <<< END verbatim derive_pinnacle_wmc_drift_slot <<<

-- The two calls the hour now makes (:37 the underived arm, :55 the drift slot), back to back, so the cases
-- written for the one combined call keep their meaning. 2026-12-05 afternoon.
CREATE FUNCTION public._pin_both() RETURNS integer LANGUAGE sql AS
'SELECT public.derive_pinnacle_wmc_from_catalog() + public.derive_pinnacle_wmc_drift_slot()';

\set pin '''7dd9dd11-e8b6-45c4-ac99-71331f959714'''
\set ts  '''95f28a17-224a-4025-96ad-adf8a4c63bfd'''

INSERT INTO public.pinnacle_catalog VALUES
  ('R-ONE',   'Django',                 ARRAY['Django'],                      'Ratatouille Vol.2', 100, 'https://img/one'),
  ('R-TWO',   'Poe Dameron',            ARRAY['Poe Dameron', ' BB-8 '],       'Resistance',        50,  'https://img/two'),
  ('R-THREE', 'Simba',                  ARRAY['Simba', 'Timon', '', 'Pumbaa'],'Pride Rock',        NULL,'https://img/three'),
  ('R-OBJ',   'The Millennium Falcon',  ARRAY[]::text[],                      'Ships',             10,  'https://img/obj');

INSERT INTO public.wallet_moments_cache (collection_id, moment_id, render_id, player_name, mint_count) VALUES
  (:pin::uuid, 'm1', 'R-ONE',   NULL,          NULL),   -- fill
  (:pin::uuid, 'm2', 'R-TWO',   'Unknown',     NULL),   -- replace the literal Unknown
  (:pin::uuid, 'm3', 'R-THREE', NULL,          7),      -- three characters, empty one dropped; NULL total keeps 7
  (:pin::uuid, 'm4', 'R-OBJ',   NULL,          NULL),   -- no character: falls back to character_name
  (:pin::uuid, 'm5', 'R-ONE',   'Remy & Django', NULL), -- an existing name is NEVER rewritten
  (:ts::uuid,  'm6', 'R-ONE',   NULL,          NULL);   -- not Pinnacle: untouched

SELECT _assert_eq(public._pin_both()::text, '5', 'five Pinnacle rows updated, the Top Shot row not');

SELECT _assert_eq((SELECT player_name FROM public.wallet_moments_cache WHERE moment_id='m1'), 'Django', 'NULL player_name filled from the characters trait');
SELECT _assert_eq((SELECT player_name FROM public.wallet_moments_cache WHERE moment_id='m2'), 'Poe Dameron & BB-8', 'the literal Unknown replaced; two characters joined with &, trimmed');
SELECT _assert_eq((SELECT player_name FROM public.wallet_moments_cache WHERE moment_id='m3'), 'Simba, Timon & Pumbaa', 'three characters: commas then &; the empty element dropped');
SELECT _assert_eq((SELECT player_name FROM public.wallet_moments_cache WHERE moment_id='m4'), 'The Millennium Falcon', 'an object pin with no character reads as its character_name');
SELECT _assert_eq((SELECT player_name FROM public.wallet_moments_cache WHERE moment_id='m5'), 'Remy & Django', 'an existing player_name is never rewritten');
SELECT _assert((SELECT player_name FROM public.wallet_moments_cache WHERE moment_id='m6') IS NULL, 'a non-Pinnacle row is untouched');
SELECT _assert((SELECT character_name FROM public.wallet_moments_cache WHERE moment_id='m6') IS NULL, 'a non-Pinnacle row gets no catalog facts either');

SELECT _assert_eq((SELECT character_name || '|' || set_name || '|' || image_url FROM public.wallet_moments_cache WHERE moment_id='m1'), 'Django|Ratatouille Vol.2|https://img/one', 'catalog facts copied');
SELECT _assert_eq((SELECT mint_count::text FROM public.wallet_moments_cache WHERE moment_id='m1'), '100', 'mint_count from the catalog');
SELECT _assert_eq((SELECT mint_count::text FROM public.wallet_moments_cache WHERE moment_id='m3'), '7', 'a NULL catalog total keeps the row''s own mint_count');

SELECT _assert_eq(public._pin_both()::text, '0', 'idempotent: a second run updates nothing');

-- 2026-12-03 — the ROTATING drift arm. A row that is already derived (character_name set) but disagrees
-- with its catalog row is fixed only on its catalog render's UTC-hour slot (abs(hashtext) % 24), and a
-- render in another slot is left for its own hour. now() is fixed inside this transaction, so the slot
-- computed here is the one the function sees. Render ids are picked so one is IN the slot, one is NOT.
CREATE TEMP TABLE _slot AS
  SELECT (SELECT 'R-IN-'  || g FROM generate_series(1,500) g WHERE abs(hashtext('R-IN-'  || g)) % 24 =  extract(hour FROM (now() AT TIME ZONE 'UTC'))::int LIMIT 1) AS r_in,
         (SELECT 'R-OUT-' || g FROM generate_series(1,500) g WHERE abs(hashtext('R-OUT-' || g)) % 24 <> extract(hour FROM (now() AT TIME ZONE 'UTC'))::int LIMIT 1) AS r_out;
INSERT INTO public.pinnacle_catalog SELECT r_in,  'Nemo', ARRAY['Nemo'], 'Reef NEW', 5, 'https://img/in'  FROM _slot;
INSERT INTO public.pinnacle_catalog SELECT r_out, 'Dory', ARRAY['Dory'], 'Reef NEW', 5, 'https://img/out' FROM _slot;
INSERT INTO public.wallet_moments_cache (collection_id, moment_id, render_id, character_name, set_name, image_url, player_name, mint_count)
  SELECT :pin::uuid, 'd-in',  r_in,  'Nemo', 'Reef OLD', 'https://img/in',  'Nemo', 5 FROM _slot;
INSERT INTO public.wallet_moments_cache (collection_id, moment_id, render_id, character_name, set_name, image_url, player_name, mint_count)
  SELECT :pin::uuid, 'd-out', r_out, 'Dory', 'Reef OLD', 'https://img/out', 'Dory', 5 FROM _slot;
-- an UNDERIVED row on the out-of-slot render: arm A must still fill it this hour
INSERT INTO public.wallet_moments_cache (collection_id, moment_id, render_id)
  SELECT :pin::uuid, 'u-out', r_out FROM _slot;

SELECT _assert_eq(public.derive_pinnacle_wmc_from_catalog()::text, '1', 'the :37 call fills the underived row and no longer touches drift (2026-12-05)');
SELECT _assert_eq((SELECT set_name FROM public.wallet_moments_cache WHERE moment_id='d-in'), 'Reef OLD', 'the :37 call leaves in-slot drift to the :55 call');
SELECT _assert_eq(public.derive_pinnacle_wmc_drift_slot()::text, '1', 'the :55 call heals the one drifted row in this hour''s slot; the out-of-slot drift waits');
SELECT _assert_eq((SELECT set_name FROM public.wallet_moments_cache WHERE moment_id='d-in'),  'Reef NEW', 'drift on a render in this hour''s slot is healed');
SELECT _assert_eq((SELECT set_name FROM public.wallet_moments_cache WHERE moment_id='d-out'), 'Reef OLD', 'drift on a render in ANOTHER slot is left for its own hour');
SELECT _assert_eq((SELECT character_name || '|' || set_name || '|' || player_name FROM public.wallet_moments_cache WHERE moment_id='u-out'), 'Dory|Reef NEW|Dory', 'an underived row is filled whatever its slot (arm A)');
SELECT _assert_eq(public._pin_both()::text, '0', 'idempotent within the hour');

-- 2026-12-03 — the underived arm works in 200-row CHUNKS (each derived row is a non-HOT write through 22
-- indexes in production; the 45 s budget is not exercised here). 1,201 matchable underived rows + 5 underived
-- rows whose render has NO named catalog row (unmatchable, inserted FIRST so a chunk that picked them would
-- come back short and stop the loop): one call derives all 1,201, the unmatchable rows are never counted.
INSERT INTO public.pinnacle_catalog VALUES ('R-CAP', 'Stitch', ARRAY['Stitch'], 'Ohana', 9, 'https://img/cap');
INSERT INTO public.pinnacle_catalog VALUES ('R-NONAME', NULL, ARRAY[]::text[], 'Ohana', 9, 'https://img/noname');
INSERT INTO public.wallet_moments_cache (collection_id, moment_id, render_id)
  SELECT :pin::uuid, 'jam-' || g, CASE WHEN g % 2 = 0 THEN 'R-NONAME' ELSE 'R-NOT-IN-CATALOG' END FROM generate_series(1, 5) g;
INSERT INTO public.wallet_moments_cache (collection_id, moment_id, render_id)
  SELECT :pin::uuid, 'cap-' || g, 'R-CAP' FROM generate_series(1, 1201) g;
SELECT _assert_eq(public._pin_both()::text, '1201', 'chunks drain the whole matchable backlog in one call (7 chunks of <= 200)');
SELECT _assert_eq((SELECT count(*) FROM public.wallet_moments_cache WHERE moment_id LIKE 'cap-%' AND character_name IS NULL)::text, '0', 'no matchable row left');
SELECT _assert_eq((SELECT count(*) FROM public.wallet_moments_cache WHERE moment_id LIKE 'jam-%' AND character_name IS NULL)::text, '5', 'rows with no named catalog match stay underived and uncounted');
SELECT _assert_eq(public._pin_both()::text, '0', 'idempotent after the drain');

-- Nothing above was killed, so nothing above may have logged a drift-arm miss.
SELECT _assert_eq((SELECT count(*)::text FROM public.pipeline_runs WHERE NOT ok), '0', 'a clean call logs no FAILED drift-arm run');
-- 2026-12-22 evening: each finished drift call logs one ok row. Six drift calls so far (five through _pin_both, one
-- direct), and between them they healed one row (d-in).
SELECT _assert_eq((SELECT count(*)::text || '|' || sum(rows_written)::text || '|' || sum((extra->>'left')::int)::text
                     FROM public.pipeline_runs WHERE ok AND pipeline = 'pinnacle-wmc-drift-arm'),
  '6|1|0', 'every finished drift call logs an ok row; together they wrote the one healed row and left nothing');

-- 2026-12-04 — a statement_timeout kill INSIDE the drift arm. Seed first: the in-slot render drifts again
-- and three new underived rows arrive. Then a trigger makes any update of an ALREADY-DERIVED row slow, which
-- is the drift arm's rows and only those (the underived arm's rows have no character_name before the update).
-- The timer is armed as its own statement; the function's own SET statement_timeout does not re-arm it.
UPDATE public.wallet_moments_cache SET set_name = 'Reef OLD' WHERE moment_id = 'd-in';
INSERT INTO public.wallet_moments_cache (collection_id, moment_id, render_id)
  SELECT :pin::uuid, 'k-' || g, 'R-CAP' FROM generate_series(1, 3) g;
CREATE FUNCTION _slow_drift() RETURNS trigger LANGUAGE plpgsql AS $sl$
BEGIN
  PERFORM pg_sleep(10);
  RETURN NEW;
END $sl$;
CREATE TRIGGER _slow_drift BEFORE UPDATE ON public.wallet_moments_cache
  FOR EACH ROW WHEN (OLD.character_name IS NOT NULL) EXECUTE FUNCTION _slow_drift();
SET LOCAL statement_timeout = '1500ms';
CREATE TEMP TABLE _killed AS SELECT public._pin_both() AS n;
SET LOCAL statement_timeout = 0;
DROP TRIGGER _slow_drift ON public.wallet_moments_cache;
SELECT _assert_eq((SELECT n::text FROM _killed), '3', '57014 in the drift arm: the call returns the underived arm''s count instead of raising');
SELECT _assert_eq((SELECT count(*)::text FROM public.wallet_moments_cache WHERE moment_id LIKE 'k-%' AND character_name = 'Stitch'), '3',
  '57014 in the drift arm: the rows the underived arm named stay named');
SELECT _assert_eq((SELECT set_name FROM public.wallet_moments_cache WHERE moment_id = 'd-in'), 'Reef OLD',
  '57014 in the drift arm: the drift arm''s own work is discarded, not half-applied');
SELECT _assert_eq((SELECT count(*)::text FROM public.pipeline_runs WHERE NOT ok), '1', '57014 in the drift arm: exactly one FAILED run is logged');
SELECT _assert_eq((SELECT count(*)::text FROM public.pipeline_runs WHERE ok), '6', '57014 in the drift arm: the killed call logs no ok row');
SELECT _assert_eq(
  (SELECT pipeline || '|' || ok::text || '|' || rows_written::text || '|' || collection_slug || '|' || (extra->>'kept_derived') || '|' || (extra->>'slot')
     FROM public.pipeline_runs ORDER BY id DESC LIMIT 1),
  'pinnacle-wmc-drift-arm|false|0|disney_pinnacle|0|' || extract(hour FROM (now() AT TIME ZONE 'UTC'))::int::text,
  '57014 in the drift arm: logged as a FAILED pinnacle-wmc-drift-arm run with 0 rows written, the rows kept and the slot missed');
SELECT _assert((SELECT error LIKE '57014:%statement timeout%' FROM public.pipeline_runs ORDER BY id DESC LIMIT 1),
  '57014 in the drift arm: the cancel text is recorded');
-- The next call in the hour is not killed: it heals the drift and logs nothing new.
SELECT _assert_eq(public._pin_both()::text, '1', 'the call after a killed drift arm heals the drift it missed');
SELECT _assert_eq((SELECT set_name FROM public.wallet_moments_cache WHERE moment_id = 'd-in'), 'Reef NEW', 'the missed drift is healed');
SELECT _assert_eq((SELECT count(*)::text FROM public.pipeline_runs WHERE NOT ok), '1', 'a clean drift arm logs no failed run');
SELECT _assert_eq((SELECT ok::text || '|' || rows_found::text || '|' || rows_written::text || '|' || (extra->>'left') FROM public.pipeline_runs ORDER BY id DESC LIMIT 1),
  'true|1|1|0', 'the healing call logs an ok row with the one id it read and the one row it wrote');

-- 2026-12-05 — a kill in the SECOND chunk keeps the FIRST. 60 drifted rows on the in-slot render; a trigger
-- lets the first 50 updates through and sleeps on the 51st, so chunk 1 (50 rows) completes and chunk 2 is killed.
INSERT INTO public.wallet_moments_cache (collection_id, moment_id, render_id, character_name, set_name, image_url, player_name, mint_count)
  SELECT :pin::uuid, 'c2-' || g, r_in, 'Nemo', 'Reef OLD', 'https://img/in', 'Nemo', 5 FROM _slot, generate_series(1, 60) g;
CREATE SEQUENCE _ctr;
CREATE FUNCTION _slow_after_50() RETURNS trigger LANGUAGE plpgsql AS $sa$
BEGIN
  IF nextval('_ctr') > 50 THEN PERFORM pg_sleep(10); END IF;
  RETURN NEW;
END $sa$;
CREATE TRIGGER _slow_after_50 BEFORE UPDATE ON public.wallet_moments_cache
  FOR EACH ROW WHEN (OLD.character_name IS NOT NULL) EXECUTE FUNCTION _slow_after_50();
SET LOCAL statement_timeout = '2500ms';
CREATE TEMP TABLE _killed2 AS SELECT public._pin_both() AS n;
SET LOCAL statement_timeout = 0;
DROP TRIGGER _slow_after_50 ON public.wallet_moments_cache;
SELECT _assert_eq((SELECT n::text FROM _killed2), '50', 'a kill in chunk 2: the call returns chunk 1''s 50 rows instead of raising');
SELECT _assert_eq((SELECT count(*)::text FROM public.wallet_moments_cache WHERE moment_id LIKE 'c2-%' AND set_name = 'Reef NEW'), '50',
  'a kill in chunk 2: chunk 1''s rows stay healed');
SELECT _assert_eq((SELECT count(*)::text FROM public.wallet_moments_cache WHERE moment_id LIKE 'c2-%' AND set_name = 'Reef OLD'), '10',
  'a kill in chunk 2: chunk 2''s own work is discarded, not half-applied');
SELECT _assert_eq(
  (SELECT ok::text || '|' || rows_found::text || '|' || rows_written::text || '|' || (extra->>'kept_drift') || '|' || (extra->>'left')
     FROM public.pipeline_runs ORDER BY id DESC LIMIT 1),
  'false|60|50|50|10',
  'a kill in chunk 2: logged as a failed run with 60 ids read, 50 kept and 10 not reached');
SELECT _assert_eq(public._pin_both()::text, '10', 'the next call heals the 10 chunk 2 missed');
SELECT _assert_eq((SELECT count(*)::text FROM public.wallet_moments_cache WHERE moment_id LIKE 'c2-%' AND set_name = 'Reef OLD'), '0', 'all 60 healed');
SELECT _assert_eq((SELECT count(*)::text FROM public.pipeline_runs WHERE NOT ok), '2', 'a clean chunked call logs no failed run');
SELECT _assert_eq((SELECT ok::text || '|' || rows_found::text || '|' || rows_written::text || '|' || (extra->>'left') FROM public.pipeline_runs ORDER BY id DESC LIMIT 1),
  'true|10|10|0', 'the call after a chunk-2 kill logs an ok row with the 10 it healed');

-- Any OTHER error in the drift arm still fails the call (only query_canceled is caught).
CREATE FUNCTION _boom() RETURNS trigger LANGUAGE plpgsql AS $bm$
BEGIN
  RAISE EXCEPTION 'boom' USING ERRCODE = '23514';
END $bm$;
UPDATE public.wallet_moments_cache SET set_name = 'Reef OLD' WHERE moment_id = 'd-in';
CREATE TRIGGER _boom BEFORE UPDATE ON public.wallet_moments_cache
  FOR EACH ROW WHEN (OLD.character_name IS NOT NULL) EXECUTE FUNCTION _boom();
DO $chk$
BEGIN
  PERFORM public._pin_both();
  RAISE EXCEPTION 'ASSERT FAILED: an error other than a cancel in the drift arm must still fail the call';
EXCEPTION WHEN check_violation THEN
  NULL;
END $chk$;
DROP TRIGGER _boom ON public.wallet_moments_cache;
SELECT _assert_eq((SELECT count(*) FILTER (WHERE NOT ok)::text || '|' || count(*) FILTER (WHERE ok)::text FROM public.pipeline_runs), '2|8',
  'an uncaught drift-arm error logs no drift-arm run, failed or ok (the caller records it)');

-- 2026-12-23 — the name is written and compared TRIMMED. Two catalog names carry a stray space ("Angus " and
-- " DUM-Series Pit Droid"); the wallet-walk post-pass (backfill_pinnacle_wmc_metadata_from_editions) writes the
-- trimmed name, and until now both functions here wrote it back padded, so the same rows were rewritten day after
-- day and 32 always read as drifted. p-trim is a row the post-pass trimmed (must NOT be rewritten), p-pad one
-- these functions padded earlier (healed once), p-new an underived row (filled trimmed). A catalog name that is
-- blank after trimming is no name at all: the underived row on it stays underived (and does not jam the chunk
-- loop), and a named row on it is not erased. Both renders are picked IN this hour's slot. d-in is still drifted
-- from the case above, so the first call heals it too.
CREATE TEMP TABLE _slot2 AS
  SELECT (SELECT 'R-PAD-' || g FROM generate_series(1,500) g WHERE abs(hashtext('R-PAD-' || g)) % 24 = extract(hour FROM (now() AT TIME ZONE 'UTC'))::int LIMIT 1) AS r_pad,
         (SELECT 'R-BLK-' || g FROM generate_series(1,500) g WHERE abs(hashtext('R-BLK-' || g)) % 24 = extract(hour FROM (now() AT TIME ZONE 'UTC'))::int LIMIT 1) AS r_blk;
INSERT INTO public.pinnacle_catalog SELECT r_pad, ' Angus ', ARRAY['Angus '], 'Highlands', 5, 'https://img/pad' FROM _slot2;
INSERT INTO public.pinnacle_catalog SELECT r_blk, '   ',     ARRAY[]::text[], 'Highlands', 5, 'https://img/blk' FROM _slot2;
INSERT INTO public.wallet_moments_cache (collection_id, moment_id, render_id, character_name, set_name, image_url, player_name, mint_count)
  SELECT :pin::uuid, 'p-trim', r_pad, 'Angus',   'Highlands', 'https://img/pad', 'Angus', 5 FROM _slot2;
INSERT INTO public.wallet_moments_cache (collection_id, moment_id, render_id, character_name, set_name, image_url, player_name, mint_count)
  SELECT :pin::uuid, 'p-pad',  r_pad, ' Angus ', 'Highlands', 'https://img/pad', 'Angus', 5 FROM _slot2;
INSERT INTO public.wallet_moments_cache (collection_id, moment_id, render_id)
  SELECT :pin::uuid, 'p-new', r_pad FROM _slot2;
INSERT INTO public.wallet_moments_cache (collection_id, moment_id, render_id)
  SELECT :pin::uuid, 'b-new', r_blk FROM _slot2;
INSERT INTO public.wallet_moments_cache (collection_id, moment_id, render_id, character_name, set_name, image_url, player_name, mint_count)
  SELECT :pin::uuid, 'b-old', r_blk, 'Kept', 'Highlands', 'https://img/blk', 'Kept', 5 FROM _slot2;
SELECT _assert_eq(public._pin_both()::text, '3',
  'three rows written: the underived row, the padded row and d-in. The trimmed row and both rows on the blank-named render are not');
SELECT _assert_eq((SELECT string_agg(moment_id || '=[' || character_name || ']', ',' ORDER BY moment_id) FROM public.wallet_moments_cache WHERE moment_id LIKE 'p-%'),
  'p-new=[Angus],p-pad=[Angus],p-trim=[Angus]', 'a padded catalog name is written trimmed, and a trimmed row is NOT padded again');
SELECT _assert_eq((SELECT player_name FROM public.wallet_moments_cache WHERE moment_id = 'p-new'), 'Angus', 'the filled player_name is trimmed as before');
SELECT _assert((SELECT character_name FROM public.wallet_moments_cache WHERE moment_id = 'b-new') IS NULL, 'a blank catalog name is no name: the underived row stays underived');
SELECT _assert_eq((SELECT character_name FROM public.wallet_moments_cache WHERE moment_id = 'b-old'), 'Kept', 'a blank catalog name never erases a name a row already has');
SELECT _assert_eq(public._pin_both()::text, '0', 'idempotent: the trimmed rows are not drift, so the next call writes nothing');
SELECT _assert_eq((SELECT ok::text || '|' || rows_found::text || '|' || rows_written::text || '|' || (extra->>'left') FROM public.pipeline_runs ORDER BY id DESC LIMIT 1),
  'true|0|0|0', 'and its drift call reads 0 ids: the 32-row standing remainder is gone');

SELECT '✓ derive_pinnacle_wmc_from_catalog: all assertions passed' AS result;

ROLLBACK;
