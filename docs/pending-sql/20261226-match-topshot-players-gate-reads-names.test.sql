-- Local test for 20261226-match-topshot-players-gate-reads-names.sql. Throwaway Postgres only.
--
--   M=supabase/migrations/20260904043939_audit_20260904_match_topshot_players_gates_its_walk_behind_its_inputs.sql
--   sed -n '16,163p' $M > /tmp/old-objects.sql     # the state table and the function as they are live
--   createdb match_gate_test
--   psql -v ON_ERROR_STOP=1 -d match_gate_test -v old=/tmp/old-objects.sql \
--        -v new=docs/pending-sql/20261226-match-topshot-players-gate-reads-names.sql -f <this file>
--
-- Run 1:15 AM PT 12-26 on Postgres 16.16: 39 checks (4 controls on the live function, 35 on the queued
-- one), ALL PASSED; 19 single defects planted in the queued file, 19 caught.
--
-- It builds the five objects the function touches, runs the LIVE (old) function first as a control that
-- shows the defect, applies the queued file, and asserts. Every assertion RAISEs on failure; the last line
-- printed is "ALL PASSED".
\set ON_ERROR_STOP 1
\set QUIET 1
SET client_min_messages = warning;

CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS unaccent WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END $$;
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

-- ── The objects as they are in production today ──
\i :old
GRANT ALL ON public.match_topshot_players_state TO service_role;
-- The live ACL (20260904043939 revokes these; has_function_privilege read on production 1:12 AM PT 12-26:
-- anon false, authenticated false, service_role true). The queued file must leave it as it finds it.
REVOKE EXECUTE ON FUNCTION public.match_topshot_players_run() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.match_topshot_players_run() TO service_role;

CREATE FUNCTION pg_temp.expect(p_what text, p_ok boolean) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  IF p_ok IS NOT TRUE THEN RAISE EXCEPTION 'FAILED: %', p_what; END IF;
  RAISE WARNING 'ok      %', p_what;
END $f$;
CREATE FUNCTION pg_temp.daily_sync() RETURNS void LANGUAGE sql AS $f$
  UPDATE public.nba_players SET last_synced_at = clock_timestamp();
$f$;

-- ── CONTROL: the live function. A sync that changes no name makes it walk again. ──
SELECT pg_temp.expect('control: the old function walks on its first call', (public.match_topshot_players_run()->>'gated')::boolean = false);
SELECT pg_temp.expect('control: the old function gates when nothing at all was touched', (public.match_topshot_players_run()->>'gated')::boolean = true);
SELECT pg_temp.daily_sync();
SELECT pg_temp.expect('control: THE DEFECT, a sync that changed no name makes the old function walk', (public.match_topshot_players_run()->>'gated')::boolean = false);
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
SELECT pg_temp.expect('control: THE MIRROR, the old function stays gated when one alias is swapped for another', (public.match_topshot_players_run()->>'gated')::boolean = true);

-- ── Apply the queued file, the way apply_migration does: one transaction ──
BEGIN;
\i :new
COMMIT;

SELECT pg_temp.expect('the new column starts NULL', (SELECT inputs_fingerprint IS NULL FROM public.match_topshot_players_state));

-- 1. first run after the apply is full and records the fingerprint
SELECT pg_temp.expect('1 first run after the apply is a full run', (public.match_topshot_players_run()->>'gated')::boolean = false);
SELECT pg_temp.expect('1 it recorded the fingerprint of the inputs as they are now',
  (SELECT inputs_fingerprint = public.match_topshot_players_inputs_fingerprint() FROM public.match_topshot_players_state));

-- 2. nothing touched: gated
SELECT pg_temp.expect('2 second run is gated', (public.match_topshot_players_run()->>'gated')::boolean = true);

-- 3. THE FIX: a sync that changes no name does not open the gate
SELECT pg_temp.daily_sync();
SELECT pg_temp.expect('3 a sync that changed no name leaves it gated', (public.match_topshot_players_run()->>'gated')::boolean = true);
SELECT pg_temp.expect('3 and the gated answer still carries the keys the callers read',
  (SELECT r ?& ARRAY['skipped','auto_aliased','needs_review','total_unresolved','gated','gate_reason','last_full_run_at']
   FROM (SELECT public.match_topshot_players_run() r) x));

-- 4. a renamed player opens it, once
UPDATE public.nba_players SET full_name = 'Steph Curry', full_name_normalized = public.normalize_player_name('Steph Curry') WHERE full_name = 'Stephen Curry';
SELECT pg_temp.expect('4 a renamed player makes it walk', (public.match_topshot_players_run()->>'gated')::boolean = false);
SELECT pg_temp.expect('4 then it is gated again', (public.match_topshot_players_run()->>'gated')::boolean = true);

-- 5. a name changed in ONE of the two name columns only
UPDATE public.nba_players SET full_name_normalized = 'stephencurry' WHERE full_name = 'Steph Curry';
SELECT pg_temp.expect('5 a change to the normalized name alone makes it walk', (public.match_topshot_players_run()->>'gated')::boolean = false);
UPDATE public.nba_players SET full_name = 'Stephen Curry' WHERE full_name = 'Steph Curry';
SELECT pg_temp.expect('5 a change to the display name alone makes it walk', (public.match_topshot_players_run()->>'gated')::boolean = false);

-- 6. a new player
INSERT INTO public.nba_players (full_name, full_name_normalized) VALUES ('Cooper Flagg', public.normalize_player_name('Cooper Flagg'));
SELECT pg_temp.expect('6 a new player makes it walk', (public.match_topshot_players_run()->>'gated')::boolean = false);
SELECT pg_temp.expect('6 then gated', (public.match_topshot_players_run()->>'gated')::boolean = true);

-- 7. a removed player
DELETE FROM public.nba_players WHERE full_name = 'Cooper Flagg';
SELECT pg_temp.expect('7 a removed player makes it walk', (public.match_topshot_players_run()->>'gated')::boolean = false);

-- 8. one alias swapped for another (same count): the case the old gate could not see
DO $$
DECLARE v_id uuid;
BEGIN
  SELECT id INTO v_id FROM public.nba_players WHERE full_name = 'LeBron James';
  DELETE FROM public.nba_player_aliases WHERE alias_normalized = 'bron';
  INSERT INTO public.nba_player_aliases (nba_player_id, alias_normalized, source) VALUES (v_id, 'kingjames', 'manual');
END $$;
SELECT pg_temp.expect('8 one alias swapped for another makes it walk', (public.match_topshot_players_run()->>'gated')::boolean = false);
SELECT pg_temp.expect('8 then gated', (public.match_topshot_players_run()->>'gated')::boolean = true);

-- 9. an alias re-pointed at another player (same text, same count)
UPDATE public.nba_player_aliases SET nba_player_id = (SELECT id FROM public.nba_players WHERE full_name = 'Stephen Curry') WHERE alias_normalized = 'kingjames';
SELECT pg_temp.expect('9 an alias pointed at another player makes it walk', (public.match_topshot_players_run()->>'gated')::boolean = false);

-- 10. a walk that inserts an alias itself records the inputs as of its END, so the next run is gated
DELETE FROM public.nba_player_aliases WHERE source = 'auto';
SELECT pg_temp.expect('10 (setup) removing the auto alias makes it walk, and the walk puts it back',
  (SELECT (r->>'gated')::boolean = false AND (r->>'auto_aliased')::int = 1 FROM (SELECT public.match_topshot_players_run() r) x));
SELECT pg_temp.expect('10 the run after a walk that wrote an alias is gated', (public.match_topshot_players_run()->>'gated')::boolean = true);

-- 11. the forced weekly run: the 11:32 PM tick a week later walks, the 1:00 AM tick after it does not
UPDATE public.match_topshot_players_state SET last_full_run_at = now() - interval '6 days 21 hours 59 minutes';
SELECT pg_temp.expect('11 6 days 21 h 59 min after a full run: still gated', (public.match_topshot_players_run()->>'gated')::boolean = true);
UPDATE public.match_topshot_players_state SET last_full_run_at = now() - interval '7 days' + interval '50 milliseconds';
SELECT pg_temp.expect('11 a week later to within milliseconds (the pg_cron tick): walks', (public.match_topshot_players_run()->>'gated')::boolean = false);
UPDATE public.match_topshot_players_state SET last_full_run_at = now() - interval '88 minutes';
SELECT pg_temp.expect('11 88 minutes after that (the edge tick): gated', (public.match_topshot_players_run()->>'gated')::boolean = true);

-- 12. a state row with no fingerprint never gates
UPDATE public.match_topshot_players_state SET inputs_fingerprint = NULL;
SELECT pg_temp.expect('12 a NULL fingerprint never gates', (public.match_topshot_players_run()->>'gated')::boolean = false);

-- 13. the fingerprint itself
SELECT pg_temp.expect('13 the fingerprint is the same on two reads', public.match_topshot_players_inputs_fingerprint() = public.match_topshot_players_inputs_fingerprint());
SELECT pg_temp.expect('13 it is 32 hex characters', public.match_topshot_players_inputs_fingerprint() ~ '^[0-9a-f]{32}$');
DO $$
DECLARE a text; b text;
BEGIN
  a := public.match_topshot_players_inputs_fingerprint();
  PERFORM pg_temp.daily_sync();
  UPDATE public.nba_players SET created_at = now();
  UPDATE public.nba_player_aliases SET source = 'manual';
  b := public.match_topshot_players_inputs_fingerprint();
  PERFORM pg_temp.expect('13 it ignores the sync stamp, created_at and an alias''s source', a = b);
END $$;

-- 14. who may call what
SELECT pg_temp.expect('14 anon cannot run the walk', NOT has_function_privilege('anon', 'public.match_topshot_players_run()', 'EXECUTE'));
SELECT pg_temp.expect('14 authenticated cannot run the walk', NOT has_function_privilege('authenticated', 'public.match_topshot_players_run()', 'EXECUTE'));
SELECT pg_temp.expect('14 service_role can run the walk', has_function_privilege('service_role', 'public.match_topshot_players_run()', 'EXECUTE'));
SELECT pg_temp.expect('14 anon cannot read the fingerprint', NOT has_function_privilege('anon', 'public.match_topshot_players_inputs_fingerprint()', 'EXECUTE'));
SELECT pg_temp.expect('14 authenticated cannot read the fingerprint', NOT has_function_privilege('authenticated', 'public.match_topshot_players_inputs_fingerprint()', 'EXECUTE'));
SELECT pg_temp.expect('14 service_role can read the fingerprint', has_function_privilege('service_role', 'public.match_topshot_players_inputs_fingerprint()', 'EXECUTE'));

-- 15. as the edge function calls it: service_role, not the owner
SET ROLE service_role;
SELECT pg_temp.expect('15 service_role gets a gated answer', (public.match_topshot_players_run()->>'gated')::boolean = true);
RESET ROLE;
UPDATE public.match_topshot_players_state SET inputs_fingerprint = NULL;
SET ROLE service_role;
SELECT pg_temp.expect('15 service_role can do a full run and record it', (public.match_topshot_players_run()->>'gated')::boolean = false);
RESET ROLE;
SELECT pg_temp.expect('15 and that run recorded the fingerprint', (SELECT inputs_fingerprint IS NOT NULL FROM public.match_topshot_players_state));

-- 16. the file can be applied twice
BEGIN;
\i :new
COMMIT;
SELECT pg_temp.expect('16 after a second apply the state row and its fingerprint are still there, and it gates',
  (public.match_topshot_players_run()->>'gated')::boolean = true);

\echo ALL PASSED
