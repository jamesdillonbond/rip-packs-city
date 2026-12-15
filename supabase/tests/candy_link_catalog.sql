-- DB invariant: public.candy_link_catalog — gives every Candy MLB edition a player_id.
-- 2026-12-15 (deep-audit C-5): a label that is a spelling VARIANT of an existing player
-- ("Bobby Witt, Jr.", "Steven  Kwan") is linked to that player by slug, unless the player already
-- holds an edition on a DIFFERENT team (two people, one slug: never merged).
-- The function DDL below is VERBATIM from the committed migration
-- (supabase/migrations/20261215234630_audit_20261215_candy_link_catalog_links_spelling_variants_by_slug.sql);
-- __tests__/db-invariants-drift-guard.test.ts fails CI on drift.
--
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE TABLE players (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), external_id text UNIQUE,
  collection_id uuid, collection text, name text, is_active boolean);
CREATE TABLE editions (id serial PRIMARY KEY, collection_id uuid, player_id uuid, player_name text, team_name text);

-- BEGIN verbatim
CREATE OR REPLACE FUNCTION public.candy_link_catalog()
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_players integer;
  v_linked integer;
  v_linked_slug integer;
BEGIN
  INSERT INTO players (external_id, collection_id, collection, name, is_active)
  SELECT DISTINCT ON (slug) 'candy-' || slug, '209ade70-32c5-4470-bc7c-4793d660f713'::uuid, 'candy_mlb', player_name, true
    FROM (
      SELECT e.player_name,
             trim(both '-' from regexp_replace(regexp_replace(replace(lower(e.player_name), ' ', '-'), '[^a-z0-9-]', '', 'g'), '-+', '-', 'g')) AS slug
        FROM editions e
       WHERE e.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'::uuid
         AND e.player_id IS NULL AND e.player_name IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM players p
                          WHERE p.collection_id = e.collection_id AND p.name = e.player_name)
    ) n
   WHERE slug <> ''
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS v_players = ROW_COUNT;

  UPDATE editions e
     SET player_id = p.id
    FROM players p
   WHERE e.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'::uuid
     AND e.player_id IS NULL
     AND p.collection_id = e.collection_id
     AND p.name = e.player_name;
  GET DIAGNOSTICS v_linked = ROW_COUNT;

  -- 2026-12-15 (deep-audit C-5): a label that is a spelling VARIANT of an existing player
  -- ("Bobby Witt, Jr." / "Steven  Kwan" beside "Bobby Witt Jr." / "Steven Kwan") produced the
  -- existing player's slug, so the insert above skipped it ON CONFLICT, and the exact-name link
  -- never matched: 26 editions sat unlinked with no player page. Link them by the SAME slug the
  -- insert keys on (players.external_id = 'candy-' || slug) — but only when none of that
  -- player's linked editions carries a DIFFERENT non-null team, so two people who share a slug
  -- (the 2026-11-15 Luis Garcia / Luis García Jr. case) are never merged; such a row stays unlinked.
  UPDATE editions e
     SET player_id = p.id
    FROM players p
   WHERE e.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'::uuid
     AND e.player_id IS NULL
     AND e.player_name IS NOT NULL
     AND p.collection_id = e.collection_id
     AND p.external_id = 'candy-' || trim(both '-' from regexp_replace(regexp_replace(replace(lower(e.player_name), ' ', '-'), '[^a-z0-9-]', '', 'g'), '-+', '-', 'g'))
     AND NOT EXISTS (
       SELECT 1 FROM editions o
        WHERE o.collection_id = e.collection_id
          AND o.player_id = p.id
          AND o.team_name IS NOT NULL AND e.team_name IS NOT NULL
          AND o.team_name <> e.team_name);
  GET DIAGNOSTICS v_linked_slug = ROW_COUNT;

  RETURN jsonb_build_object('players_created', v_players, 'editions_linked', v_linked + v_linked_slug,
                            'editions_linked_by_slug', v_linked_slug);
END;
$$;
-- END verbatim

INSERT INTO players (id, external_id, collection_id, collection, name, is_active) VALUES
  ('00000000-0000-0000-0000-00000000000a', 'candy-bobby-witt-jr', '209ade70-32c5-4470-bc7c-4793d660f713', 'candy_mlb', 'Bobby Witt Jr.', true),
  ('00000000-0000-0000-0000-00000000000b', 'candy-pat-smith',     '209ade70-32c5-4470-bc7c-4793d660f713', 'candy_mlb', 'Pat Smith', true);
INSERT INTO editions (collection_id, player_id, player_name, team_name) VALUES
  ('209ade70-32c5-4470-bc7c-4793d660f713', '00000000-0000-0000-0000-00000000000a', 'Bobby Witt Jr.', 'Kansas City Royals'),
  ('209ade70-32c5-4470-bc7c-4793d660f713', '00000000-0000-0000-0000-00000000000b', 'Pat Smith', 'Houston Astros'),
  ('209ade70-32c5-4470-bc7c-4793d660f713', NULL, 'Bobby Witt, Jr.', 'Kansas City Royals'),   -- variant, same team
  ('209ade70-32c5-4470-bc7c-4793d660f713', NULL, 'Bobby Witt, Jr.', NULL),                      -- variant, no team
  ('209ade70-32c5-4470-bc7c-4793d660f713', NULL, 'Pat  Smith', 'Washington Nationals'),     -- same slug, other team: another person
  ('209ade70-32c5-4470-bc7c-4793d660f713', NULL, 'New Guy', 'Seattle Mariners'),             -- a new player
  ('00000000-0000-0000-0000-0000000000ff', NULL, 'Bobby Witt, Jr.', 'Kansas City Royals');  -- another collection

SELECT _assert_eq((SELECT public.candy_link_catalog()->>'editions_linked_by_slug'), '2',
  'the two Witt variants are linked by slug');
SELECT _assert_eq((SELECT count(*)::text FROM editions WHERE player_name = 'Bobby Witt, Jr.'
    AND player_id = '00000000-0000-0000-0000-00000000000a'), '2',
  'a spelling variant (comma; with or without a team) reaches the existing player');
SELECT _assert((SELECT player_id IS NULL FROM editions WHERE player_name = 'Pat  Smith'),
  'a label sharing a slug with a player on ANOTHER team is not merged into that player');
SELECT _assert_eq((SELECT p.name FROM editions e JOIN players p ON p.id = e.player_id WHERE e.player_name = 'New Guy'),
  'New Guy', 'a new name still creates and links its own player');
SELECT _assert((SELECT player_id IS NULL FROM editions WHERE collection_id = '00000000-0000-0000-0000-0000000000ff'),
  'another collection is never touched');
SELECT _assert_eq((SELECT public.candy_link_catalog()->>'editions_linked'), '0',
  'a second run links nothing new (idempotent)');

SELECT '✓ candy_link_catalog: all assertions passed' AS result;
ROLLBACK;
