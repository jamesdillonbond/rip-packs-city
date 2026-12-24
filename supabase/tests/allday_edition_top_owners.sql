-- DB invariant: NFL All Day edition owners from the Dune census. Migration: see the drift-guard registration
-- (__tests__/db-invariants-drift-guard.test.ts); the DDL below is a VERBATIM copy. Claims:
--   E1. edition rows are staged and swapped in beside team and player rows, with their lowest serial;
--   E2. a short stage is refused and the previous set, editions included, stays;
--   E3. the reader ranks by count, then lowest serial, returns 5 at most, and carries the census's exact totals and date;
--   E4. it answers nothing for another collection's edition with the same key, or when the set is not a census.
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE TABLE collections (id uuid, slug text);
CREATE TABLE editions (id uuid, collection_id uuid, external_id text);
CREATE TABLE entity_top_fans_census_stage (run_id uuid, collection_id uuid, entity_kind text, entity_key text, owner text, items int NOT NULL,
  special_items int, fmv_usd numeric, fmv_items int, holders int, entity_items bigint, entity_special bigint, low_serial int,
  staged_at timestamptz DEFAULT now(), PRIMARY KEY (run_id, entity_kind, entity_key, owner));
CREATE TABLE entity_top_fans (collection_id uuid, entity_kind text, entity_key text, owner text, items int, special_items int, fmv_usd numeric,
  fmv_items int, low_serial int, PRIMARY KEY (collection_id, entity_kind, entity_key, owner));
CREATE TABLE entity_top_fans_totals (collection_id uuid, entity_kind text, entity_key text, holders int, items bigint, special_items bigint);
CREATE TABLE entity_top_fans_runs (collection_id uuid PRIMARY KEY, refreshed_at timestamptz, source text, items bigint, owners int);
CREATE FUNCTION queue_top_collector_usernames(uuid) RETURNS int LANGUAGE sql AS 'SELECT 0';
INSERT INTO collections VALUES ('dee28451-5d62-409e-a1ad-a83f763ac070', 'nfl_all_day'), ('06248cc4-b85f-47cd-af67-1855d14acd75', 'laliga_golazos');
INSERT INTO editions VALUES ('00000000-0000-0000-0000-000000000001', 'dee28451-5d62-409e-a1ad-a83f763ac070', '77'),
                            ('00000000-0000-0000-0000-000000000002', '06248cc4-b85f-47cd-af67-1855d14acd75', '77');

-- >>> BEGIN verbatim stage_top_collector_census (keep byte-identical to the migration) >>>
CREATE OR REPLACE FUNCTION public.stage_top_collector_census(p_run_id uuid, p_collection_id uuid, p_rows jsonb)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_n integer := 0;
BEGIN
  IF p_run_id IS NULL OR p_collection_id IS NULL OR p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' THEN
    RAISE EXCEPTION 'stage_top_collector_census: run, collection and a rows array are required';
  END IF;
  IF p_collection_id NOT IN (SELECT id FROM collections WHERE slug IN ('nba_top_shot', 'nfl_all_day', 'laliga_golazos', 'disney_pinnacle')) THEN
    RAISE EXCEPTION 'stage_top_collector_census: no census for collection %', p_collection_id;
  END IF;
  INSERT INTO entity_top_fans_census_stage
    (run_id, collection_id, entity_kind, entity_key, owner, items, special_items, fmv_usd, fmv_items, holders, entity_items, entity_special, low_serial)
  SELECT p_run_id, p_collection_id, r.entity_kind, r.entity_key, lower(r.owner), r.items,
         coalesce(r.special_items, 0), r.fmv_usd, coalesce(r.fmv_items, 0),
         coalesce(r.holders, 0), coalesce(r.entity_items, 0), coalesce(r.entity_special, 0), r.low_serial
    FROM jsonb_to_recordset(p_rows) AS r(entity_kind text, entity_key text, owner text, items integer, special_items integer,
                                         fmv_usd numeric, fmv_items integer, holders integer, entity_items bigint, entity_special bigint, low_serial integer)
   WHERE r.entity_kind IN ('team', 'player', 'edition') AND coalesce(r.entity_key, '') <> '' AND r.owner ~* '^0x[0-9a-f]{16}$' AND r.items IS NOT NULL
  ON CONFLICT (run_id, entity_kind, entity_key, owner) DO NOTHING;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$$;
-- <<< END verbatim stage_top_collector_census <<<

-- >>> BEGIN verbatim finalize_top_collector_census (keep byte-identical to the migration) >>>
CREATE OR REPLACE FUNCTION public.finalize_top_collector_census(p_run_id uuid, p_collection_id uuid, p_expected_rows integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_slug     text;
  v_staged   integer;
  v_rows     integer;
  v_entities integer;
  v_owners   integer;
  v_items    bigint;
  v_queued   integer := NULL;
  v_qerr     text := NULL;
BEGIN
  SELECT slug INTO v_slug FROM collections WHERE id = p_collection_id;
  IF v_slug IS NULL OR v_slug NOT IN ('nba_top_shot', 'nfl_all_day', 'laliga_golazos', 'disney_pinnacle') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'no census for this collection');
  END IF;

  SELECT count(*) INTO v_staged FROM entity_top_fans_census_stage WHERE run_id = p_run_id AND collection_id = p_collection_id;
  -- A short or empty stage is refused: the previous leaderboard stays (an absent census is not "no fans").
  IF v_staged = 0 OR p_expected_rows IS NULL OR v_staged <> p_expected_rows THEN
    DELETE FROM entity_top_fans_census_stage WHERE run_id = p_run_id;
    RETURN jsonb_build_object('ok', false, 'error', format('stage holds %s rows, expected %s', v_staged, p_expected_rows));
  END IF;

  DELETE FROM entity_top_fans        WHERE collection_id = p_collection_id;
  DELETE FROM entity_top_fans_totals WHERE collection_id = p_collection_id;

  INSERT INTO entity_top_fans_totals (collection_id, entity_kind, entity_key, holders, items, special_items)
  SELECT p_collection_id, s.entity_kind, s.entity_key, max(s.holders), max(s.entity_items),
         CASE WHEN v_slug = 'disney_pinnacle' THEN NULL ELSE max(s.entity_special) END
    FROM entity_top_fans_census_stage s
   WHERE s.run_id = p_run_id
   GROUP BY s.entity_kind, s.entity_key;
  GET DIAGNOSTICS v_entities = ROW_COUNT;

  -- Pinnacle has no serial numbers in RPC's model: special serials are NOT TRACKED (NULL), never 0.
  INSERT INTO entity_top_fans (collection_id, entity_kind, entity_key, owner, items, special_items, fmv_usd, fmv_items, low_serial)
  SELECT p_collection_id, s.entity_kind, s.entity_key, s.owner, s.items,
         CASE WHEN v_slug = 'disney_pinnacle' THEN NULL ELSE s.special_items END,
         round(s.fmv_usd, 2), s.fmv_items, s.low_serial
    FROM entity_top_fans_census_stage s
   WHERE s.run_id = p_run_id;
  GET DIAGNOSTICS v_rows = ROW_COUNT;

  -- runs.items / runs.owners: for a census these describe the LEADERBOARD set (top rows per entity), not the
  -- whole collection — Dune returns only the ranked rows. Nothing renders them.
  SELECT count(DISTINCT s.owner), coalesce(sum(s.items), 0) INTO v_owners, v_items
    FROM entity_top_fans_census_stage s WHERE s.run_id = p_run_id;
  INSERT INTO entity_top_fans_runs (collection_id, refreshed_at, source, items, owners)
  VALUES (p_collection_id, now(), 'dune_census', v_items, v_owners)
  ON CONFLICT (collection_id) DO UPDATE
    SET refreshed_at = EXCLUDED.refreshed_at, source = EXCLUDED.source, items = EXCLUDED.items, owners = EXCLUDED.owners;

  DELETE FROM entity_top_fans_census_stage WHERE run_id = p_run_id OR staged_at < now() - interval '2 days';

  -- Name the new owners (most were never walked, so no username lane has seen them). A failure here must not
  -- undo the swap, so it is caught and reported.
  BEGIN
    v_queued := public.queue_top_collector_usernames(p_collection_id);
  EXCEPTION WHEN OTHERS THEN
    v_qerr := SQLERRM;
  END;

  RETURN jsonb_build_object('ok', true, 'rows', v_rows, 'entities', v_entities, 'owners', v_owners,
                            'usernames_queued', v_queued, 'usernames_error', v_qerr);
END;
$$;
-- <<< END verbatim finalize_top_collector_census <<<

-- >>> BEGIN verbatim get_allday_edition_top_owners (keep byte-identical to the migration) >>>
CREATE OR REPLACE FUNCTION public.get_allday_edition_top_owners(p_edition_id uuid, p_limit integer DEFAULT 5)
RETURNS TABLE(owner_address text, moment_count integer, low_serial integer, total_holders integer, total_moments integer, as_of timestamptz)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT f.owner, f.items, f.low_serial, t.holders, t.items::int, r.refreshed_at
    FROM editions e
    JOIN entity_top_fans_runs r ON r.collection_id = e.collection_id AND r.source = 'dune_census'
    JOIN entity_top_fans f ON f.collection_id = e.collection_id AND f.entity_kind = 'edition' AND f.entity_key = e.external_id
    JOIN entity_top_fans_totals t ON t.collection_id = f.collection_id AND t.entity_kind = 'edition' AND t.entity_key = f.entity_key
   WHERE e.id = p_edition_id AND e.collection_id = 'dee28451-5d62-409e-a1ad-a83f763ac070'
   ORDER BY f.items DESC, f.low_serial ASC NULLS LAST, f.owner
   LIMIT greatest(1, least(coalesce(p_limit, 5), 5))
$$;
-- <<< END verbatim get_allday_edition_top_owners <<<

CREATE FUNCTION t_owner(n int) RETURNS text LANGUAGE sql AS $$ SELECT '0x' || lpad(n::text, 16, '0') $$;

-- E1: six holders of edition 77 (one more than the page shows), a team row, and an unknown kind that must not be written.
SELECT _assert_eq(stage_top_collector_census('10000000-0000-0000-0000-000000000000', 'dee28451-5d62-409e-a1ad-a83f763ac070',
  (SELECT jsonb_agg(jsonb_build_object('entity_kind','edition','entity_key','77','owner',t_owner(n),'items',i,'low_serial',s,'holders',40,'entity_items',90))
     FROM (VALUES (1,3,50),(2,9,12),(3,3,7),(4,1,1),(5,2,NULL),(6,1,4)) x(n,i,s))
  || jsonb_build_array(jsonb_build_object('entity_kind','team','entity_key','x','owner',t_owner(1),'items',5,'holders',9,'entity_items',20),
                       jsonb_build_object('entity_kind','franchise','entity_key','x','owner',t_owner(1),'items',5)))::text, '7', 'E1 staged');
SELECT _assert_eq((SELECT finalize_top_collector_census('10000000-0000-0000-0000-000000000000', 'dee28451-5d62-409e-a1ad-a83f763ac070', 7)->>'ok'), 'true', 'E1 finalized');
SELECT _assert_eq((SELECT count(*)::text || ':' || count(low_serial) FROM entity_top_fans WHERE entity_kind = 'edition'), '6:5', 'E1 low serial kept, NULL stays NULL');

-- E3
SELECT _assert_eq((SELECT string_agg(right(owner_address, 1) || '=' || moment_count, ',' ORDER BY o) FROM (SELECT *, row_number() OVER () o
  FROM get_allday_edition_top_owners('00000000-0000-0000-0000-000000000001', 99)) z), '2=9,3=3,1=3,5=2,4=1', 'E3 count, then lowest serial, five at most');
SELECT _assert_eq((SELECT DISTINCT total_holders || ':' || total_moments || ':' || (as_of IS NOT NULL) FROM get_allday_edition_top_owners('00000000-0000-0000-0000-000000000001')),
  '40:90:true', 'E3 exact totals and the census date');

-- E2
SELECT stage_top_collector_census('20000000-0000-0000-0000-000000000000', 'dee28451-5d62-409e-a1ad-a83f763ac070',
  jsonb_build_array(jsonb_build_object('entity_kind','edition','entity_key','77','owner',t_owner(9),'items',1)));
SELECT _assert_eq((SELECT finalize_top_collector_census('20000000-0000-0000-0000-000000000000', 'dee28451-5d62-409e-a1ad-a83f763ac070', 2)->>'ok'), 'false', 'E2 short stage refused');
SELECT _assert_eq((SELECT count(*)::text FROM entity_top_fans WHERE entity_kind = 'edition'), '6', 'E2 previous owners stay');

-- E4
INSERT INTO entity_top_fans_runs VALUES ('06248cc4-b85f-47cd-af67-1855d14acd75', now(), 'dune_census', 1, 1);
INSERT INTO entity_top_fans VALUES ('06248cc4-b85f-47cd-af67-1855d14acd75', 'edition', '77', t_owner(1), 5, 0, NULL, 0, 1);
INSERT INTO entity_top_fans_totals VALUES ('06248cc4-b85f-47cd-af67-1855d14acd75', 'edition', '77', 1, 5, 0);
SELECT _assert_eq((SELECT count(*)::text FROM get_allday_edition_top_owners('00000000-0000-0000-0000-000000000002')), '0', 'E4 another collection, nothing');
UPDATE entity_top_fans_runs SET source = 'wallet_moments_cache' WHERE collection_id = 'dee28451-5d62-409e-a1ad-a83f763ac070';
SELECT _assert_eq((SELECT count(*)::text FROM get_allday_edition_top_owners('00000000-0000-0000-0000-000000000001')), '0', 'E4 not a census, nothing');

ROLLBACK;
