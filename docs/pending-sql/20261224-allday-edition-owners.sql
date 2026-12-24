-- PENDING (12-24, 12:28 PM PT): Trevor said yes in chat, but the database's own confirmation prompt got no answer; nothing was applied.
-- To ship, in this order, BEFORE Mon 01-18 (the next census):
--   1. apply_migration `audit_20261224_allday_edition_owners_from_the_census` with everything below the line;
--   2. save it to supabase/migrations/ under the version Supabase assigns;
--   3. git apply docs/pending-sql/20261224-allday-edition-owners.patch, and put that version in place of __VERSION__ in
--      __tests__/db-invariants-drift-guard.test.ts; preflight; push;
--   4. save the output of `npx tsx scripts/print-top-collector-census-sql.mjs allday` as Dune query 9205183 (updateDuneQuery);
--   5. delete this file and the patch.
-- Skipping it breaks nothing: the January census then runs as it does today.
-- ---------------------------------------------------------------------------------------------------------------
-- audit_20261224_allday_edition_owners_from_the_census
--
-- Trevor 2026-12-24 12:15 PM PT ("Yes do it all"): Top Owners on NFL All Day edition pages, from the January Dune census.
-- The census (lib/dune/top-collector-census.ts, query 9205183) already works out the owner of every All Day Moment; it only
-- returned team and player rows. It now also returns kind 'edition': the top 5 holders of each edition by count (ties by
-- lowest serial), keyed by editions.external_id. This is the DB half; nothing is in it until the next census (Mon 01-18).
--
--   entity_kind 'edition' is allowed on the stage, the leaderboard and its totals; low_serial (NULL except on edition rows).
--   stage_ / finalize_top_collector_census carry the new kind and column; nothing else in them changes.
--   get_allday_edition_top_owners(edition, limit) reads them; same row shape as the other *_edition_top_owners, plus as_of.
--
-- anon-exec: revoked (get_allday_edition_top_owners, stage_top_collector_census, finalize_top_collector_census) — service_role only.
-- Revert: DROP FUNCTION public.get_allday_edition_top_owners(uuid, integer); re-apply both functions from 20261128020000;
--   DELETE the kind='edition' rows from the three tables, restore the old checks, DROP COLUMN low_serial (2 tables).

-- The two live bodies must be the ones this file was written from.
DO $guard$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.stage_top_collector_census(uuid, uuid, jsonb)'::regprocedure) <> 'ba9049cabd0e7a7e645c2e91fd60fbe5'
  OR (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.finalize_top_collector_census(uuid, uuid, integer)'::regprocedure) <> '41986e67eaf9b4433faea1c95062862c' THEN
    RAISE EXCEPTION 'census functions changed since this migration was written';
  END IF;
END $guard$;

ALTER TABLE public.entity_top_fans_census_stage ADD COLUMN IF NOT EXISTS low_serial integer;
ALTER TABLE public.entity_top_fans ADD COLUMN IF NOT EXISTS low_serial integer;
ALTER TABLE public.entity_top_fans_census_stage DROP CONSTRAINT entity_top_fans_census_stage_entity_kind_check,
  ADD CONSTRAINT entity_top_fans_census_stage_entity_kind_check CHECK (entity_kind IN ('team', 'player', 'edition'));
ALTER TABLE public.entity_top_fans DROP CONSTRAINT entity_top_fans_entity_kind_check,
  ADD CONSTRAINT entity_top_fans_entity_kind_check CHECK (entity_kind IN ('team', 'player', 'franchise', 'edition'));
ALTER TABLE public.entity_top_fans_totals DROP CONSTRAINT entity_top_fans_totals_entity_kind_check,
  ADD CONSTRAINT entity_top_fans_totals_entity_kind_check CHECK (entity_kind IN ('team', 'player', 'franchise', 'edition'));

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
REVOKE EXECUTE ON FUNCTION public.stage_top_collector_census(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stage_top_collector_census(uuid, uuid, jsonb) TO postgres, service_role;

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
REVOKE EXECUTE ON FUNCTION public.finalize_top_collector_census(uuid, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_top_collector_census(uuid, uuid, integer) TO postgres, service_role;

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
REVOKE EXECUTE ON FUNCTION public.get_allday_edition_top_owners(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_allday_edition_top_owners(uuid, integer) TO postgres, service_role;
