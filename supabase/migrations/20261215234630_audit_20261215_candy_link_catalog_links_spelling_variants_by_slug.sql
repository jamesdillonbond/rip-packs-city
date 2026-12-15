-- 2026-12-15 (PT): candy_link_catalog links a spelling-variant label to its player by slug (deep-audit C-5).
-- 26 Candy editions had no player_id: "Bobby Witt, Jr." (18) and "Steven  Kwan" (double space, 8),
-- beside 48 "Bobby Witt Jr." and 12 "Steven Kwan" editions linked to players candy-bobby-witt-jr /
-- candy-steven-kwan. Mechanism: the insert pass keys a new player on the label's slug, and both
-- variants produce the EXISTING player's slug, so ON CONFLICT DO NOTHING skipped them; the link pass
-- matches the exact label, so it never linked them either. Unlinked = no player page, no hub, no
-- top-fans entry for those editions.
-- Change: a second link pass, by the same slug the insert keys on (players.external_id), skipped when
-- the candidate player already holds an edition with a DIFFERENT non-null team — so two people sharing
-- a slug (Luis Garcia / Luis García Jr., 20261115180005) are never merged; such a label stays unlinked
-- as it is today. Return gains editions_linked_by_slug; editions_linked now counts both passes.
-- Preview on prod before apply (the pass as a SELECT): exactly 26 rows — Witt, Jr. 17 Royals + 1 no-team
-- -> Bobby Witt Jr.; Steven  Kwan 8 Guardians -> Steven Kwan. No other row qualifies.
-- The 26 link at the next candy-editions-ingest run (5:22 / 8:22 PM PT) — this migration writes no data.
-- Identity note: CLAUDE.md "a NAME is not a PERSON" — the team guard is what makes this a person match;
-- the label itself (editions.player_name) is left as the source wrote it.
-- Base prosrc md5 a9c3c0c40a4c87951db5ddf54eb7b700 = 20261108190334, re-read right before.
-- Pinned: supabase/tests/candy_link_catalog.sql (new).
--
-- anon-exec: unchanged (candy_link_catalog) — CREATE OR REPLACE of an existing fn; ACL preserved.
--
-- Revert: re-apply candy_link_catalog from 20261108190334_audit_20261108_candy_multi_set_catalog.sql
-- (already-linked editions keep their player_id; only player_id IS NULL rows are ever touched).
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
