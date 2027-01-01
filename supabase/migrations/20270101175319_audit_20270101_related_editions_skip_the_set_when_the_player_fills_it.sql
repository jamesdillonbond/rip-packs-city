-- Edition pages, "More from this player / set": the set is read only when the player leaves room (2027-01-01).
--
-- get_edition_related returns the player's other editions first and fills what is left of six from the set. It always
-- read the whole set (580 editions on average), though 85 % of Top Shot and 83 % of Panini editions have six from the
-- player alone. 72,630 calls in 24 hours, 112 minutes, no slow tail: the busiest read on edition pages.
-- Over the same 250 random editions: 819 -> 434 blocks a call. Same rows: 1,200 random editions at limits 6 and 3
-- against the body it replaces with the same tiebreak, 0 different (player only, both legs and set only all present).
-- Also an `id` tiebreak in both sorts: editions equal in price and mint count came back in an arbitrary order (3 of 250).
-- Applied as an md5-guarded splice (e444f102... -> 9289f87e...); the full DDL below is what the pin compares.
-- anon-exec: unchanged (get_edition_related) — CREATE OR REPLACE of the same signature keeps its ACL (postgres + service_role).
-- Revert: re-apply the get_edition_related block of 20261021134844.
CREATE OR REPLACE FUNCTION public.get_edition_related(p_edition_id uuid, p_limit int DEFAULT 6)
RETURNS TABLE (
  id uuid,
  external_id text,
  player_name text,
  team_name text,
  set_name text,
  tier text,
  series smallint,
  circulation_count integer,
  thumbnail_url text,
  fmv_usd numeric,
  relation text,
  badges text[]
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
SET statement_timeout = '5s'
AS $$
WITH src AS (
  SELECT e.id, e.collection_id, e.player_name, e.set_name, e.player_id
  FROM editions e
  WHERE e.id = p_edition_id
),
by_player AS (
  SELECT e.id, e.external_id::text, e.player_name, e.team_name, e.set_name,
         e.tier::text AS tier, e.series, e.circulation_count, e.thumbnail_url,
         f.fmv_usd, 'player'::text AS relation, e.badges
  FROM editions e
  JOIN src s ON e.collection_id = s.collection_id AND e.id <> s.id AND e.player_name = s.player_name
  LEFT JOIN LATERAL (
    SELECT fs.fmv_usd FROM fmv_snapshots fs
    WHERE fs.edition_id = e.id AND fs.computed_at > now() - interval '400 days'
    ORDER BY fs.computed_at DESC LIMIT 1
  ) f ON true
  WHERE s.player_name IS NOT NULL
    AND e.external_id IS NOT NULL
    AND e.external_id !~ '^[0-9a-f]{8}-'
    -- 2026-10-21: a shared LABEL is not a shared PERSON (rule 2). Marvin Harrison Jr.'s Rookie Revelation
    -- (label "Marvin Harrison") listed Sr.'s Colts editions as "More Marvin Harrison Editions". Skip a
    -- candidate when player_relations records its linked player and the source's as different people,
    -- in either direction (a name_change row is keyed on the renamed player, who may be either side).
    AND NOT public.edition_player_is_other_person(e.player_id, s.player_id)
    AND NOT public.edition_player_is_other_person(s.player_id, e.player_id)
  ORDER BY f.fmv_usd DESC NULLS LAST, e.circulation_count ASC NULLS LAST, e.id
  LIMIT GREATEST(p_limit, 0)
),
set_ids AS (
  SELECT e.id
  FROM editions e
  JOIN src s ON e.collection_id = s.collection_id AND e.id <> s.id AND e.set_name = s.set_name
  WHERE s.set_name IS NOT NULL
    AND e.external_id IS NOT NULL
    AND e.external_id !~ '^[0-9a-f]{8}-'
    AND e.id NOT IN (SELECT bp.id FROM by_player bp)
    -- The player's own editions come first under one LIMIT, so once they fill it no row of this leg can be returned.
    -- The test is evaluated once and the set (580 editions on average) is then never read.
    AND (SELECT count(*) FROM by_player) < GREATEST(p_limit, 0)
  ORDER BY e.circulation_count ASC NULLS LAST, e.id
  LIMIT GREATEST(p_limit, 0)
),
by_set AS (
  SELECT e.id, e.external_id::text, e.player_name, e.team_name, e.set_name,
         e.tier::text AS tier, e.series, e.circulation_count, e.thumbnail_url,
         f.fmv_usd, 'set'::text AS relation, e.badges
  FROM set_ids si
  JOIN editions e ON e.id = si.id
  LEFT JOIN LATERAL (
    SELECT fs.fmv_usd FROM fmv_snapshots fs
    WHERE fs.edition_id = e.id AND fs.computed_at > now() - interval '400 days'
    ORDER BY fs.computed_at DESC LIMIT 1
  ) f ON true
),
u AS (
  SELECT bp.*, 0 AS leg FROM by_player bp
  UNION ALL
  SELECT bs.*, 1 AS leg FROM by_set bs
)
SELECT u.id, u.external_id, u.player_name, u.team_name, u.set_name, u.tier, u.series,
       u.circulation_count, u.thumbnail_url, u.fmv_usd, u.relation, u.badges
FROM u
ORDER BY u.leg, u.fmv_usd DESC NULLS LAST, u.circulation_count ASC NULLS LAST, u.id
LIMIT GREATEST(p_limit, 0)
$$;
