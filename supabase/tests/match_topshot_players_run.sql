-- DB invariant: the Top Shot player-name walk is gated on the NAMES it reads (2026-12-26).
--   public.match_topshot_players_inputs_fingerprint()  one md5 over what the walk reads
--   public.match_topshot_players_run()                 the walk, behind a gate on that fingerprint
-- Claims they must keep:
--
--   1. The first run after the migration is a full run and records the fingerprint of the inputs
--      as they are at its END (an alias the run itself inserts is part of what it records, so the
--      run after it is gated).
--   2. Nothing touched: the next run is gated, and the gated answer carries the seven keys the
--      callers read.
--   3. THE FIX: a sync that stamps last_synced_at on every player and changes no name leaves the
--      gate shut. (The function this one replaced walked again; the control below shows it.)
--   4. A renamed player (either name column alone), a new player, a removed player, one alias
--      swapped for another (same count, which the replaced function could not see; second control)
--      and an alias pointed at another player each open the gate, once.
--   5. The forced full run is at 6 days 22 hours, not 7 days: 6 d 21 h 59 min after a full run is
--      gated, 7 days less 50 ms walks, 88 minutes after that is gated.
--   6. A state row with no fingerprint never gates.
--   7. The fingerprint is stable, 32 hex characters, and ignores last_synced_at, created_at and an
--      alias's source.
--   8. anon and authenticated can execute neither function; service_role both. CREATE OR REPLACE
--      leaves the walk's ACL as it found it.
--   9. service_role (how the edge function calls it) gets a gated answer, and can do a full run
--      and record it.
--  10. Applying the migration a second time keeps the state row and its fingerprint.
--
-- The two functions below are VERBATIM from the committed migration
-- (supabase/migrations/20261226154804_audit_20261226_match_topshot_players_gate_reads_names_not_the_sync_stamp.sql).
-- __tests__/db-invariants-drift-guard.test.ts fails CI on drift.
--
-- The function it replaced (20260904043939, lines 16 to 163, the state table with it) is installed
-- first for the two controls. Its body is literal; it is created as ref_match_topshot_players_run
-- and renamed at once, so that this file holds ONE declaration of
-- public.match_topshot_players_run for the drift guard to find, and so that the migration's
-- CREATE OR REPLACE lands on the real previous function with production's ACL.
--
-- ⚠ A full run makes three ON COMMIT DROP temp tables. Production runs each call in its own
-- transaction; this file is ONE transaction, so they are dropped by hand after every full run
-- (a plain DROP, which also fails if the run did not walk). now() is the same instant throughout,
-- which makes section 11's 50 ms edge exact instead of a race.
--
-- Needs pg_trgm (similarity) and unaccent. Runs inside a rolled-back transaction so it leaves no
-- residue.

BEGIN;

CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS unaccent WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END $$;
-- Production's service_role has BYPASSRLS. The state table has row level security on and no policy,
-- so a service_role without it would read no state row and never gate (section 15).
ALTER ROLE service_role BYPASSRLS;
GRANT USAGE ON SCHEMA public, extensions TO anon, authenticated, service_role;

CREATE TABLE public.nba_players (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name text NOT NULL,
  full_name_normalized text,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_synced_at timestamptz
);
CREATE TABLE public.nba_player_aliases (
  id bigserial PRIMARY KEY,
  nba_player_id uuid REFERENCES public.nba_players(id),
  alias_normalized text NOT NULL UNIQUE,
  source text
);
CREATE TABLE public.wallet_moments_cache (
  collection_id uuid NOT NULL,
  wallet_address text NOT NULL,
  player_name text
);
GRANT ALL ON public.nba_players, public.nba_player_aliases, public.wallet_moments_cache TO service_role;
GRANT USAGE ON SEQUENCE public.nba_player_aliases_id_seq TO service_role;

CREATE FUNCTION public.normalize_player_name(p_name text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path TO 'pg_catalog', 'public' AS $f$
  SELECT lower(regexp_replace(extensions.unaccent(coalesce(p_name, '')), '[^a-zA-Z]', '', 'g'));
$f$;

INSERT INTO public.nba_players (full_name, full_name_normalized, created_at, last_synced_at)
SELECT n, public.normalize_player_name(n), now() - interval '90 days', now() - interval '2 days'
FROM unnest(ARRAY['LeBron James','Stephen Curry','Victor Wembanyama','Shai Gilgeous-Alexander','Nikola Jokic']) n;

-- Top Shot holdings: two names that resolve, one that is 0.889 similar to exactly one player and
-- normalizes differently (the walk auto-aliases it), one that matches nobody.
INSERT INTO public.wallet_moments_cache (collection_id, wallet_address, player_name) VALUES
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '0x01', 'LeBron James'),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '0x02', 'Stephen Curry'),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '0x03', 'Shai Gilgeous-Alexander Jr.'),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '0x04', 'Somebody Else Entirely');

-- ── The objects as they were before the migration: 20260904043939, lines 16 to 163, literal ──
-- (one token changed: the function is declared as ref_match_topshot_players_run, see the header)
CREATE TABLE IF NOT EXISTS public.match_topshot_players_state (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  last_full_run_at timestamptz NOT NULL,
  players integer NOT NULL,
  players_newest timestamptz,
  aliases integer NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.match_topshot_players_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.match_topshot_players_state FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.match_topshot_players_state TO service_role;

CREATE OR REPLACE FUNCTION public.ref_match_topshot_players_run()
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public, extensions, pg_temp
SET statement_timeout = '300s'
AS $$
DECLARE
  v_topshot_collection_id uuid := '95f28a17-224a-4025-96ad-adf8a4c63bfd';
  v_skipped int;
  v_auto_aliased int := 0;
  v_total_unresolved int;
  v_needs_review jsonb;
  v_players int;
  v_players_newest timestamptz;
  v_aliases int;
  v_state public.match_topshot_players_state%ROWTYPE;
BEGIN
  -- ── The gate: inputs unchanged and the last full run is younger than 7 days → no walk ──
  SELECT count(*), max(greatest(created_at, last_synced_at)) INTO v_players, v_players_newest FROM public.nba_players;
  SELECT count(*) INTO v_aliases FROM public.nba_player_aliases;
  SELECT * INTO v_state FROM public.match_topshot_players_state WHERE id = true;

  IF FOUND
     AND v_state.last_full_run_at > now() - interval '7 days'
     AND v_state.players = v_players
     AND v_state.players_newest IS NOT DISTINCT FROM v_players_newest
     AND v_state.aliases = v_aliases THEN
    RETURN jsonb_build_object(
      'skipped', 0,
      'auto_aliased', 0,
      'needs_review', '[]'::jsonb,
      'total_unresolved', 0,
      'gated', true,
      'gate_reason', format('inputs unchanged since the last full run at %s (players %s, aliases %s); next full run after %s',
                            to_char(v_state.last_full_run_at, 'YYYY-MM-DD HH24:MI:SS TZ'), v_players, v_aliases,
                            to_char(v_state.last_full_run_at + interval '7 days', 'YYYY-MM-DD HH24:MI:SS TZ')),
      'last_full_run_at', v_state.last_full_run_at
    );
  END IF;

  -- ── Full run (verbatim from the previous body) ──
  CREATE TEMP TABLE _cache_names ON COMMIT DROP AS
  SELECT player_name, COUNT(DISTINCT wallet_address)::int AS owners
  FROM wallet_moments_cache
  WHERE collection_id = v_topshot_collection_id
    AND player_name IS NOT NULL
    AND length(trim(player_name)) > 0
  GROUP BY player_name;

  CREATE TEMP TABLE _resolved ON COMMIT DROP AS
  SELECT cn.player_name
  FROM _cache_names cn
  WHERE EXISTS (
    SELECT 1 FROM nba_players p
    WHERE p.full_name_normalized = normalize_player_name(cn.player_name)
  ) OR EXISTS (
    SELECT 1 FROM nba_player_aliases a
    WHERE a.alias_normalized = normalize_player_name(cn.player_name)
  );

  SELECT COUNT(*) INTO v_skipped FROM _resolved;

  CREATE TEMP TABLE _per_name ON COMMIT DROP AS
  SELECT
    u.player_name,
    u.owners,
    (
      SELECT COUNT(*) FROM nba_players p
      WHERE similarity(p.full_name, u.player_name) >= 0.85
    )::int AS candidate_count,
    (
      SELECT p.id FROM nba_players p
      WHERE similarity(p.full_name, u.player_name) >= 0.85
      ORDER BY similarity(p.full_name, u.player_name) DESC, p.id
      LIMIT 1
    ) AS best_id,
    (
      SELECT MAX(similarity(p.full_name, u.player_name))
      FROM nba_players p
    ) AS best_sim
  FROM _cache_names u
  LEFT JOIN _resolved r ON r.player_name = u.player_name
  WHERE r.player_name IS NULL;

  SELECT COUNT(*) INTO v_total_unresolved FROM _per_name;

  WITH inserts AS (
    INSERT INTO nba_player_aliases (nba_player_id, alias_normalized, source)
    SELECT pn.best_id, normalize_player_name(pn.player_name), 'auto'
    FROM _per_name pn
    WHERE pn.candidate_count = 1 AND pn.best_id IS NOT NULL
    ON CONFLICT (alias_normalized) DO NOTHING
    RETURNING 1
  )
  SELECT COUNT(*) INTO v_auto_aliased FROM inserts;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'name', t.player_name,
        'owners', t.owners,
        'best_sim', t.best_sim,
        'candidate_count', t.candidate_count
      )
      ORDER BY t.owners DESC
    ),
    '[]'::jsonb
  )
  INTO v_needs_review
  FROM (
    SELECT pn.player_name, pn.owners, pn.best_sim, pn.candidate_count
    FROM _per_name pn
    WHERE pn.candidate_count <> 1 AND pn.owners >= 5
  ) t;

  -- Record the inputs AS OF THE END of this run (aliases includes what this run inserted).
  SELECT count(*) INTO v_aliases FROM public.nba_player_aliases;
  INSERT INTO public.match_topshot_players_state AS s (id, last_full_run_at, players, players_newest, aliases, updated_at)
  VALUES (true, now(), v_players, v_players_newest, v_aliases, now())
  ON CONFLICT (id) DO UPDATE SET
    last_full_run_at = EXCLUDED.last_full_run_at,
    players = EXCLUDED.players,
    players_newest = EXCLUDED.players_newest,
    aliases = EXCLUDED.aliases,
    updated_at = now();

  RETURN jsonb_build_object(
    'skipped', v_skipped,
    'auto_aliased', v_auto_aliased,
    'needs_review', v_needs_review,
    'total_unresolved', v_total_unresolved,
    'gated', false,
    'last_full_run_at', now()
  );
END;
$$;
ALTER FUNCTION public.ref_match_topshot_players_run() RENAME TO match_topshot_players_run;
GRANT ALL ON public.match_topshot_players_state TO service_role;
-- The live ACL (20260904043939 revokes these; has_function_privilege read on production 1:12 AM PT 12-26:
-- anon false, authenticated false, service_role true). The migration must leave it as it finds it.
REVOKE EXECUTE ON FUNCTION public.match_topshot_players_run() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.match_topshot_players_run() TO service_role;

CREATE FUNCTION pg_temp.daily_sync() RETURNS void LANGUAGE sql AS $f$
  UPDATE public.nba_players SET last_synced_at = clock_timestamp();
$f$;

-- ── CONTROL: the replaced function. A sync that changes no name makes it walk again. ──
SELECT _assert((public.match_topshot_players_run()->>'gated')::boolean = false, 'control: the old function walks on its first call');
DROP TABLE pg_temp._cache_names, pg_temp._resolved, pg_temp._per_name;
SELECT _assert((public.match_topshot_players_run()->>'gated')::boolean = true, 'control: the old function gates when nothing at all was touched');
SELECT pg_temp.daily_sync();
SELECT _assert((public.match_topshot_players_run()->>'gated')::boolean = false, 'control: THE DEFECT, a sync that changed no name makes the old function walk');
DROP TABLE pg_temp._cache_names, pg_temp._resolved, pg_temp._per_name;
-- and the mirror: one alias swapped for another leaves the old count gate shut
DO $$
DECLARE v_id uuid;
BEGIN
  SELECT id INTO v_id FROM public.nba_players WHERE full_name = 'LeBron James';
  INSERT INTO public.nba_player_aliases (nba_player_id, alias_normalized, source) VALUES (v_id, 'kingjames', 'manual');
  PERFORM public.match_topshot_players_run();  -- walks: the count moved
  DELETE FROM public.nba_player_aliases WHERE alias_normalized = 'kingjames';
  INSERT INTO public.nba_player_aliases (nba_player_id, alias_normalized, source) VALUES (v_id, 'bron', 'manual');
END $$;
DROP TABLE pg_temp._cache_names, pg_temp._resolved, pg_temp._per_name;
SELECT _assert((public.match_topshot_players_run()->>'gated')::boolean = true, 'control: THE MIRROR, the old function stays gated when one alias is swapped for another');

-- ── The migration's statements, in its order (lines 77 to 245) ──
SET LOCAL lock_timeout = '3s';

ALTER TABLE public.match_topshot_players_state ADD COLUMN IF NOT EXISTS inputs_fingerprint text;

-- >>> BEGIN verbatim match_topshot_players_inputs_fingerprint (keep byte-identical to the migration) >>>
CREATE OR REPLACE FUNCTION public.match_topshot_players_inputs_fingerprint()
RETURNS text
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT md5(
    coalesce((
      SELECT string_agg(
               p.id::text || '|' || coalesce(p.full_name, '') || '|' || coalesce(p.full_name_normalized, ''),
               E'\n' ORDER BY p.id)
      FROM public.nba_players p), '')
    || E'\n--aliases--\n' ||
    coalesce((
      SELECT string_agg(
               coalesce(a.alias_normalized, '') || '|' || coalesce(a.nba_player_id::text, ''),
               E'\n' ORDER BY a.alias_normalized, a.nba_player_id)
      FROM public.nba_player_aliases a), '')
  );
$$;
-- <<< END verbatim match_topshot_players_inputs_fingerprint <<<

REVOKE EXECUTE ON FUNCTION public.match_topshot_players_inputs_fingerprint() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.match_topshot_players_inputs_fingerprint() TO service_role;

-- >>> BEGIN verbatim match_topshot_players_run (keep byte-identical to the migration) >>>
CREATE OR REPLACE FUNCTION public.match_topshot_players_run()
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public, extensions, pg_temp
SET statement_timeout = '300s'
AS $$
DECLARE
  v_topshot_collection_id uuid := '95f28a17-224a-4025-96ad-adf8a4c63bfd';
  v_skipped int;
  v_auto_aliased int := 0;
  v_total_unresolved int;
  v_needs_review jsonb;
  v_players int;
  v_players_newest timestamptz;
  v_aliases int;
  v_fingerprint text;
  v_state public.match_topshot_players_state%ROWTYPE;
BEGIN
  -- ── The gate: inputs unchanged and the last full run is recent → no walk ──
  -- "Inputs" are what the walk READS (player ids and names, the alias set), as one fingerprint.
  -- The count and the newest stamp are still read and recorded, for the reason text only.
  SELECT count(*), max(greatest(created_at, last_synced_at)) INTO v_players, v_players_newest FROM public.nba_players;
  SELECT count(*) INTO v_aliases FROM public.nba_player_aliases;
  v_fingerprint := public.match_topshot_players_inputs_fingerprint();
  SELECT * INTO v_state FROM public.match_topshot_players_state WHERE id = true;

  IF FOUND
     AND v_state.last_full_run_at > now() - interval '6 days 22 hours'
     AND v_state.inputs_fingerprint IS NOT NULL
     AND v_state.inputs_fingerprint = v_fingerprint THEN
    RETURN jsonb_build_object(
      'skipped', 0,
      'auto_aliased', 0,
      'needs_review', '[]'::jsonb,
      'total_unresolved', 0,
      'gated', true,
      'gate_reason', format('inputs unchanged since the last full run at %s (players %s, aliases %s); next full run after %s',
                            to_char(v_state.last_full_run_at, 'YYYY-MM-DD HH24:MI:SS TZ'), v_players, v_aliases,
                            to_char(v_state.last_full_run_at + interval '6 days 22 hours', 'YYYY-MM-DD HH24:MI:SS TZ')),
      'last_full_run_at', v_state.last_full_run_at
    );
  END IF;

  -- ── Full run (verbatim from the previous body) ──
  CREATE TEMP TABLE _cache_names ON COMMIT DROP AS
  SELECT player_name, COUNT(DISTINCT wallet_address)::int AS owners
  FROM wallet_moments_cache
  WHERE collection_id = v_topshot_collection_id
    AND player_name IS NOT NULL
    AND length(trim(player_name)) > 0
  GROUP BY player_name;

  CREATE TEMP TABLE _resolved ON COMMIT DROP AS
  SELECT cn.player_name
  FROM _cache_names cn
  WHERE EXISTS (
    SELECT 1 FROM nba_players p
    WHERE p.full_name_normalized = normalize_player_name(cn.player_name)
  ) OR EXISTS (
    SELECT 1 FROM nba_player_aliases a
    WHERE a.alias_normalized = normalize_player_name(cn.player_name)
  );

  SELECT COUNT(*) INTO v_skipped FROM _resolved;

  CREATE TEMP TABLE _per_name ON COMMIT DROP AS
  SELECT
    u.player_name,
    u.owners,
    (
      SELECT COUNT(*) FROM nba_players p
      WHERE similarity(p.full_name, u.player_name) >= 0.85
    )::int AS candidate_count,
    (
      SELECT p.id FROM nba_players p
      WHERE similarity(p.full_name, u.player_name) >= 0.85
      ORDER BY similarity(p.full_name, u.player_name) DESC, p.id
      LIMIT 1
    ) AS best_id,
    (
      SELECT MAX(similarity(p.full_name, u.player_name))
      FROM nba_players p
    ) AS best_sim
  FROM _cache_names u
  LEFT JOIN _resolved r ON r.player_name = u.player_name
  WHERE r.player_name IS NULL;

  SELECT COUNT(*) INTO v_total_unresolved FROM _per_name;

  WITH inserts AS (
    INSERT INTO nba_player_aliases (nba_player_id, alias_normalized, source)
    SELECT pn.best_id, normalize_player_name(pn.player_name), 'auto'
    FROM _per_name pn
    WHERE pn.candidate_count = 1 AND pn.best_id IS NOT NULL
    ON CONFLICT (alias_normalized) DO NOTHING
    RETURNING 1
  )
  SELECT COUNT(*) INTO v_auto_aliased FROM inserts;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'name', t.player_name,
        'owners', t.owners,
        'best_sim', t.best_sim,
        'candidate_count', t.candidate_count
      )
      ORDER BY t.owners DESC
    ),
    '[]'::jsonb
  )
  INTO v_needs_review
  FROM (
    SELECT pn.player_name, pn.owners, pn.best_sim, pn.candidate_count
    FROM _per_name pn
    WHERE pn.candidate_count <> 1 AND pn.owners >= 5
  ) t;

  -- Record the inputs AS OF THE END of this run (aliases includes what this run inserted).
  SELECT count(*) INTO v_aliases FROM public.nba_player_aliases;
  v_fingerprint := public.match_topshot_players_inputs_fingerprint();
  INSERT INTO public.match_topshot_players_state AS s (id, last_full_run_at, players, players_newest, aliases, inputs_fingerprint, updated_at)
  VALUES (true, now(), v_players, v_players_newest, v_aliases, v_fingerprint, now())
  ON CONFLICT (id) DO UPDATE SET
    last_full_run_at = EXCLUDED.last_full_run_at,
    players = EXCLUDED.players,
    players_newest = EXCLUDED.players_newest,
    aliases = EXCLUDED.aliases,
    inputs_fingerprint = EXCLUDED.inputs_fingerprint,
    updated_at = now();

  RETURN jsonb_build_object(
    'skipped', v_skipped,
    'auto_aliased', v_auto_aliased,
    'needs_review', v_needs_review,
    'total_unresolved', v_total_unresolved,
    'gated', false,
    'last_full_run_at', now()
  );
END;
$$;
-- <<< END verbatim match_topshot_players_run <<<

SELECT _assert((SELECT inputs_fingerprint IS NULL FROM public.match_topshot_players_state), 'the new column starts NULL');

-- 1. first run after the apply is full and records the fingerprint
SELECT _assert((public.match_topshot_players_run()->>'gated')::boolean = false, '1 first run after the apply is a full run');
DROP TABLE pg_temp._cache_names, pg_temp._resolved, pg_temp._per_name;
SELECT _assert((SELECT inputs_fingerprint = public.match_topshot_players_inputs_fingerprint() FROM public.match_topshot_players_state),
  '1 it recorded the fingerprint of the inputs as they are now');

-- 2. nothing touched: gated
SELECT _assert((public.match_topshot_players_run()->>'gated')::boolean = true, '2 second run is gated');

-- 3. THE FIX: a sync that changes no name does not open the gate
SELECT pg_temp.daily_sync();
SELECT _assert((public.match_topshot_players_run()->>'gated')::boolean = true, '3 a sync that changed no name leaves it gated');
SELECT _assert(
  (SELECT r ?& ARRAY['skipped','auto_aliased','needs_review','total_unresolved','gated','gate_reason','last_full_run_at']
   FROM (SELECT public.match_topshot_players_run() r) x),
  '3 and the gated answer still carries the keys the callers read');

-- 4. a renamed player opens it, once
UPDATE public.nba_players SET full_name = 'Steph Curry', full_name_normalized = public.normalize_player_name('Steph Curry') WHERE full_name = 'Stephen Curry';
SELECT _assert((public.match_topshot_players_run()->>'gated')::boolean = false, '4 a renamed player makes it walk');
DROP TABLE pg_temp._cache_names, pg_temp._resolved, pg_temp._per_name;
SELECT _assert((public.match_topshot_players_run()->>'gated')::boolean = true, '4 then it is gated again');

-- 5. a name changed in ONE of the two name columns only
UPDATE public.nba_players SET full_name_normalized = 'stephencurry' WHERE full_name = 'Steph Curry';
SELECT _assert((public.match_topshot_players_run()->>'gated')::boolean = false, '5 a change to the normalized name alone makes it walk');
DROP TABLE pg_temp._cache_names, pg_temp._resolved, pg_temp._per_name;
UPDATE public.nba_players SET full_name = 'Stephen Curry' WHERE full_name = 'Steph Curry';
SELECT _assert((public.match_topshot_players_run()->>'gated')::boolean = false, '5 a change to the display name alone makes it walk');
DROP TABLE pg_temp._cache_names, pg_temp._resolved, pg_temp._per_name;

-- 6. a new player
INSERT INTO public.nba_players (full_name, full_name_normalized) VALUES ('Cooper Flagg', public.normalize_player_name('Cooper Flagg'));
SELECT _assert((public.match_topshot_players_run()->>'gated')::boolean = false, '6 a new player makes it walk');
DROP TABLE pg_temp._cache_names, pg_temp._resolved, pg_temp._per_name;
SELECT _assert((public.match_topshot_players_run()->>'gated')::boolean = true, '6 then gated');

-- 7. a removed player
DELETE FROM public.nba_players WHERE full_name = 'Cooper Flagg';
SELECT _assert((public.match_topshot_players_run()->>'gated')::boolean = false, '7 a removed player makes it walk');
DROP TABLE pg_temp._cache_names, pg_temp._resolved, pg_temp._per_name;

-- 8. one alias swapped for another (same count): the case the old gate could not see
DO $$
DECLARE v_id uuid;
BEGIN
  SELECT id INTO v_id FROM public.nba_players WHERE full_name = 'LeBron James';
  DELETE FROM public.nba_player_aliases WHERE alias_normalized = 'bron';
  INSERT INTO public.nba_player_aliases (nba_player_id, alias_normalized, source) VALUES (v_id, 'kingjames', 'manual');
END $$;
SELECT _assert((public.match_topshot_players_run()->>'gated')::boolean = false, '8 one alias swapped for another makes it walk');
DROP TABLE pg_temp._cache_names, pg_temp._resolved, pg_temp._per_name;
SELECT _assert((public.match_topshot_players_run()->>'gated')::boolean = true, '8 then gated');

-- 9. an alias re-pointed at another player (same text, same count)
UPDATE public.nba_player_aliases SET nba_player_id = (SELECT id FROM public.nba_players WHERE full_name = 'Stephen Curry') WHERE alias_normalized = 'kingjames';
SELECT _assert((public.match_topshot_players_run()->>'gated')::boolean = false, '9 an alias pointed at another player makes it walk');
DROP TABLE pg_temp._cache_names, pg_temp._resolved, pg_temp._per_name;

-- 10. a walk that inserts an alias itself records the inputs as of its END, so the next run is gated
DELETE FROM public.nba_player_aliases WHERE source = 'auto';
SELECT _assert(
  (SELECT (r->>'gated')::boolean = false AND (r->>'auto_aliased')::int = 1 FROM (SELECT public.match_topshot_players_run() r) x),
  '10 (setup) removing the auto alias makes it walk, and the walk puts it back');
DROP TABLE pg_temp._cache_names, pg_temp._resolved, pg_temp._per_name;
SELECT _assert((public.match_topshot_players_run()->>'gated')::boolean = true, '10 the run after a walk that wrote an alias is gated');

-- 11. the forced weekly run: the 11:32 PM tick a week later walks, the 1:00 AM tick after it does not
UPDATE public.match_topshot_players_state SET last_full_run_at = now() - interval '6 days 21 hours 59 minutes';
SELECT _assert((public.match_topshot_players_run()->>'gated')::boolean = true, '11 6 days 21 h 59 min after a full run: still gated');
UPDATE public.match_topshot_players_state SET last_full_run_at = now() - interval '7 days' + interval '50 milliseconds';
SELECT _assert((public.match_topshot_players_run()->>'gated')::boolean = false, '11 a week later to within milliseconds (the pg_cron tick): walks');
DROP TABLE pg_temp._cache_names, pg_temp._resolved, pg_temp._per_name;
UPDATE public.match_topshot_players_state SET last_full_run_at = now() - interval '88 minutes';
SELECT _assert((public.match_topshot_players_run()->>'gated')::boolean = true, '11 88 minutes after that (the edge tick): gated');

-- 12. a state row with no fingerprint never gates
UPDATE public.match_topshot_players_state SET inputs_fingerprint = NULL;
SELECT _assert((public.match_topshot_players_run()->>'gated')::boolean = false, '12 a NULL fingerprint never gates');
DROP TABLE pg_temp._cache_names, pg_temp._resolved, pg_temp._per_name;

-- 13. the fingerprint itself
SELECT _assert(public.match_topshot_players_inputs_fingerprint() = public.match_topshot_players_inputs_fingerprint(), '13 the fingerprint is the same on two reads');
SELECT _assert(public.match_topshot_players_inputs_fingerprint() ~ '^[0-9a-f]{32}$', '13 it is 32 hex characters');
DO $$
DECLARE a text; b text;
BEGIN
  a := public.match_topshot_players_inputs_fingerprint();
  PERFORM pg_temp.daily_sync();
  UPDATE public.nba_players SET created_at = now();
  UPDATE public.nba_player_aliases SET source = 'manual';
  b := public.match_topshot_players_inputs_fingerprint();
  PERFORM _assert(a = b, '13 it ignores the sync stamp, created_at and an alias''s source');
END $$;

-- 14. who may call what
SELECT _assert(NOT has_function_privilege('anon', 'public.match_topshot_players_run()', 'EXECUTE'), '14 anon cannot run the walk');
SELECT _assert(NOT has_function_privilege('authenticated', 'public.match_topshot_players_run()', 'EXECUTE'), '14 authenticated cannot run the walk');
SELECT _assert(has_function_privilege('service_role', 'public.match_topshot_players_run()', 'EXECUTE'), '14 service_role can run the walk');
SELECT _assert(NOT has_function_privilege('anon', 'public.match_topshot_players_inputs_fingerprint()', 'EXECUTE'), '14 anon cannot read the fingerprint');
SELECT _assert(NOT has_function_privilege('authenticated', 'public.match_topshot_players_inputs_fingerprint()', 'EXECUTE'), '14 authenticated cannot read the fingerprint');
SELECT _assert(has_function_privilege('service_role', 'public.match_topshot_players_inputs_fingerprint()', 'EXECUTE'), '14 service_role can read the fingerprint');

-- 15. as the edge function calls it: service_role, not the owner
SET LOCAL ROLE service_role;
SELECT _assert((public.match_topshot_players_run()->>'gated')::boolean = true, '15 service_role gets a gated answer');
RESET ROLE;
UPDATE public.match_topshot_players_state SET inputs_fingerprint = NULL;
SET LOCAL ROLE service_role;
SELECT _assert((public.match_topshot_players_run()->>'gated')::boolean = false, '15 service_role can do a full run and record it');
RESET ROLE;
DROP TABLE pg_temp._cache_names, pg_temp._resolved, pg_temp._per_name;
SELECT _assert((SELECT inputs_fingerprint IS NOT NULL FROM public.match_topshot_players_state), '15 and that run recorded the fingerprint');

-- 16. the migration can be applied twice. Its statements again, in its order; the two function blocks are
-- re-created from the catalog (pg_get_functiondef of what the verbatim blocks above installed) and not pasted
-- a second time: the drift guard reads the FIRST declaration in this file only, so a second pasted copy
-- would be a copy nothing checks.
SET LOCAL lock_timeout = '3s';
ALTER TABLE public.match_topshot_players_state ADD COLUMN IF NOT EXISTS inputs_fingerprint text;
DO $$ BEGIN EXECUTE pg_get_functiondef('public.match_topshot_players_inputs_fingerprint()'::regprocedure); END $$;
REVOKE EXECUTE ON FUNCTION public.match_topshot_players_inputs_fingerprint() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.match_topshot_players_inputs_fingerprint() TO service_role;
DO $$ BEGIN EXECUTE pg_get_functiondef('public.match_topshot_players_run()'::regprocedure); END $$;
SELECT _assert((public.match_topshot_players_run()->>'gated')::boolean = true,
  '16 after a second apply the state row and its fingerprint are still there, and it gates');

DO $$ BEGIN RAISE NOTICE '✓ match_topshot_players_run: a sync that changes no name leaves the gate shut; a renamed, added or removed player and any change to the alias set open it once; forced run at 6 d 22 h; browser roles shut out'; END $$;

ROLLBACK;
