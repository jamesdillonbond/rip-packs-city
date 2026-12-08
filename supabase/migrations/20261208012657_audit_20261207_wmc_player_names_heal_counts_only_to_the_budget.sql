-- audit_20261207_wmc_player_names_heal_counts_only_to_the_budget
--
-- 2026-12-07 (PT, 5:25 PM; Claude Code local, attended). Inbox 2026-12-08T0106Z (daytime monitor): pg_cron 834
-- (`heal_wmc_player_names_from_catalog(50000)`, every 5 min, postgres, 120 s cap) went from 0 failures 12-01..12-05
-- to 3 on 12-06 and 6 on 12-07, daily max 56 -> 123 s. Every failure is a statement timeout inside the key-selection
-- statement (`SELECT array_agg(k ORDER BY k, c) ... max(cum)`).
--
-- WHY. That statement counted wallet_moments_cache rows for ALL 500 candidate keys, then kept only the prefix whose
-- running count stays under the 20,000-row budget. EXPLAIN (ANALYZE, BUFFERS) at the live cursor (124:4742::1, the
-- Top Shot region): 500 correlated counts = 197k index entries, 52,798 heap fetches, 137k buffers, 90 s (cold) — to
-- keep 41 keys. The Panini `packcard-` region holds no wmc rows, which is why most runs today took < 1 s and the
-- dense Top Shot region is where the cap is hit.
--
-- WHAT. The keys are walked one at a time in the same (external_id, collection_id) order and counting STOPS once the
-- running count reaches the budget. Same selection rule (key i is taken iff the rows counted before it are < the
-- budget; the first key is always taken), same arrays, same cursor, same rows_read. Nothing else in the body changes.
--
-- anon-exec: unchanged (heal_wmc_player_names_from_catalog) — CREATE OR REPLACE of an existing fn, same signature; ACL preserved (service_role only).
-- Revert: re-apply the function from 20261110000023_audit_20261109_wmc_player_names_heal_walks_a_bounded_slice.sql.

DO $assert$ BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.heal_wmc_player_names_from_catalog(integer)'::regprocedure)
     NOT IN ('68c2750497b663027aae4d6021bbdd32', 'c90763b9b0eaf84ec6499ceae633dac4') THEN
    RAISE EXCEPTION 'heal_wmc_player_names_from_catalog drifted from 20261110000023 -- re-read the live body before replacing';
  END IF;
END $assert$;

CREATE OR REPLACE FUNCTION public.heal_wmc_player_names_from_catalog(p_limit integer DEFAULT 50000)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_started    timestamptz := clock_timestamp();
  v_pin        constant uuid := '7dd9dd11-e8b6-45c4-ac99-71331f959714';
  v_row_budget constant integer := 20000;
  v_cap        integer := greatest(coalesce(p_limit, 50000), 0);
  v_from_key   text;
  v_from_coll  uuid;
  v_keys       text[];
  v_colls      uuid[];
  v_rows_seen  bigint;
  v_n          int := 0;
  v_cnt        bigint;
  r            record;
BEGIN
  SELECT last_key, last_coll INTO v_from_key, v_from_coll
    FROM public.wmc_player_name_heal_cursor WHERE id = 1 FOR UPDATE;
  IF NOT FOUND THEN
    INSERT INTO public.wmc_player_name_heal_cursor (id) VALUES (1);
    v_from_key := ''; v_from_coll := NULL;
  END IF;

  -- The next keys in (external_id, collection_id) order, taken while the running wmc row count
  -- stays under the budget. The first key is always taken, however many rows it holds.
  -- 2026-12-07: counted one key at a time and STOPPED at the budget. The single statement this
  -- replaces counted wmc rows for all 500 candidate keys and then kept the prefix under the
  -- budget: at cursor 124:4742::1 it counted 197k rows (52,798 heap fetches) to keep 41 keys, and
  -- that count is what hit the 120 s cap (6 failures 12-07). Same keys, same order, same cursor.
  v_keys := ARRAY[]::text[];
  v_colls := ARRAY[]::uuid[];
  v_rows_seen := 0;
  FOR r IN
    SELECT e.external_id::text AS k, e.collection_id AS c
      FROM public.editions e
      JOIN public.players p ON p.id = e.player_id AND p.collection_id = e.collection_id
     WHERE e.collection_id <> v_pin
       AND p.name IS NOT NULL AND btrim(p.name) <> ''
       AND (v_from_coll IS NULL AND e.external_id::text > v_from_key
            OR (e.external_id::text, e.collection_id) > (v_from_key, v_from_coll))
     ORDER BY e.external_id, e.collection_id
     LIMIT 500
  LOOP
    EXIT WHEN v_rows_seen >= v_row_budget;
    SELECT count(*) INTO v_cnt FROM public.wallet_moments_cache w
     WHERE w.collection_id = r.c AND w.edition_key = r.k;
    v_keys := v_keys || r.k;
    v_colls := v_colls || r.c;
    v_rows_seen := v_rows_seen + v_cnt;
  END LOOP;
  IF array_length(v_keys, 1) IS NULL THEN
    v_keys := NULL;
    v_colls := NULL;
    v_rows_seen := NULL;
  END IF;

  IF v_keys IS NULL THEN
    -- End of a pass: start again from the top on the next call.
    UPDATE public.wmc_player_name_heal_cursor
       SET last_key = '', last_coll = NULL, passes = passes + 1, updated_at = now()
     WHERE id = 1;
    PERFORM public.log_pipeline_run(
      'wmc-player-names-follow-catalog', v_started,
      0, 0, 0,
      true, NULL, NULL, v_from_key, '',
      jsonb_build_object('rewrites', 0, 'target', 'linked_person', 'limit', p_limit, 'pass_restarted', true));
    RETURN jsonb_build_object('ok', true, 'rewrites', 0, 'pass_restarted', true);
  END IF;

  WITH k AS (
    SELECT unnest(v_keys) AS k, unnest(v_colls) AS c
  ), cand AS (
    SELECT w.id, p.name AS person_name
      FROM k
      JOIN public.editions e ON e.external_id = k.k AND e.collection_id = k.c
      JOIN public.players p ON p.id = e.player_id AND p.collection_id = e.collection_id
      JOIN public.wallet_moments_cache w ON w.collection_id = k.c AND w.edition_key = k.k
     WHERE w.player_name IS DISTINCT FROM p.name
     LIMIT v_cap
  ), upd AS (
    UPDATE public.wallet_moments_cache w
       SET player_name = c.person_name
      FROM cand c
     WHERE w.id = c.id
    RETURNING 1
  )
  SELECT count(*) INTO v_n FROM upd;

  -- A call that hit p_limit leaves the cursor where it was: the same keys are re-read next call
  -- and finished. Otherwise the cursor moves past the last key read.
  IF v_n < v_cap THEN
    UPDATE public.wmc_player_name_heal_cursor
       SET last_key = v_keys[array_length(v_keys, 1)],
           last_coll = v_colls[array_length(v_colls, 1)],
           updated_at = now()
     WHERE id = 1;
  END IF;

  -- rows_written = rows actually updated (RETURNING), never the candidate count.
  PERFORM public.log_pipeline_run(
    'wmc-player-names-follow-catalog', v_started,
    v_n, v_n, 0,
    true, NULL, NULL, v_from_key, v_keys[array_length(v_keys, 1)],
    jsonb_build_object('rewrites', v_n, 'target', 'linked_person', 'limit', p_limit,
                       'keys', array_length(v_keys, 1), 'rows_read', v_rows_seen,
                       'capped', v_n >= v_cap));

  RETURN jsonb_build_object('ok', true, 'rewrites', v_n, 'keys', array_length(v_keys, 1));
END
$function$;
