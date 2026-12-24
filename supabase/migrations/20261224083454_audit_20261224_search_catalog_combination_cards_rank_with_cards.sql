-- audit_20261224_search_catalog_combination_cards_rank_with_cards
--
-- Claude Code cloud, 2026-12-24 about 12:35 AM PT (unattended pass; queue item 8 of
-- docs/handoff-2026-12-23-evening-full-audit.md). One function: rpc_search_catalog(text, uuid, integer),
-- the catalog search behind /api/search.
--
-- WHAT WAS WRONG (read on production 12-24 12:22 AM PT, the function called directly, limit 14):
--   "lebron" -> LeBron James (Panini), LeBron James (Top Shot), then EIGHT Panini combination cards
--   ("LeBron James | LeBron James", "LeBron James | Luka Doncic", ... 1 to 4 editions each), then
--   Team LeBron (26 editions) and The Anthology: LeBron James (9). At the search box's shorter list
--   the team and the set were not shown at all.
-- WHY. A combination card is a `players` row whose name lists several people, joined by "|" (299 rows
-- with " | ", plus the five-name football cards without spaces; all Panini). It starts with the name
-- typed, so it took the +0.5 prefix bonus, the player keyword weight (0.35) and both popularity terms,
-- as if the card were the person.
--
-- CHANGE (six in-place splices of the LIVE body, each asserted to occur exactly once, the same shape
-- as 20261204152605; the live body has no committed literal):
--   1-4. When every word typed sits inside ONE of the card's names (so the query names a person) and
--        the label is not an exact hit, the card gets no prefix bonus, no popularity term, and the
--        keyword weight of a matched edition (0.12). It then ranks among single cards.
--   5.   The flag itself, one LATERAL beside the 12-04 word-start flag.
--   6.   c.slug is the last ORDER BY key. One player in two collections ties on score, count, label
--        and slug ("Dell Curry"), and the two rows swapped between calls.
-- Not changed: a query that spans two of the names ("lebron luka" keeps "LeBron James | Luka Doncic"
-- first), an exact hit on the whole label, and every row that is not a combination card.
--
-- MEASURED BEFORE THE APPLY (a pg_temp copy of the new body against the live function, limit 50, 24
-- queries: lebron, lebron james, lebron luka, james, luka, curry, messi, mbappe, doncic, kobe, stephen
-- curry, trail blazers, metallic gold le, buzzer beater, d.j. moore, wall-e, cj stroud, oneal, davis,
-- lebron within Panini, the full label "lebron james | luka doncic", trae young, rip city, 95:2585):
--   rows that are not combination cards whose score changed: 0 in all 24.
--   such rows present before and absent after: 0 in all 24.
--   combination cards whose score rose: 0. Lowered: 7, 6, 0, 0, 9, 1, 3, 2, 5, 0, 3, 0, 0, 0, 0, 0, 4, 1,
--   0, 7, 0, 2, 0, 0.
--   rows out of the new deterministic order: 0 in all 24.
--   "lebron" after: LeBron James, LeBron James, Team LeBron, LeBron James | LeBron James,
--   The Anthology: LeBron James, then single cards.
--
-- anon-exec: unchanged (rpc_search_catalog) — CREATE OR REPLACE of an existing fn, same signature; ACL preserved, verified has_function_privilege anon=false, authenticated=false before the apply.
--
-- REVERT: the same DO block with each o/n pair swapped, the guard md5 set to
-- ad9e4d91c7bc41730ea9a19939e00918 (the body this file leaves) and the closing check set to
-- 9305d44f1697f41fc3bbb71be643d43c (the body before it).

DO $mig$
DECLARE
  v_def  text;
  v_md5  text;
  v_hits int;
  o1 CONSTANT text := $o$+ CASE WHEN u.prefix OR w.wstart THEN 0.5 ELSE 0 END$o$;
  n1 CONSTANT text := $n$+ CASE WHEN (u.prefix OR w.wstart) AND NOT m.combo THEN 0.5 ELSE 0 END$n$;
  o2 CONSTANT text := $o$+ u.kw$o$;
  n2 CONSTANT text := $n$+ CASE WHEN m.combo THEN 0.12::real ELSE u.kw END$n$;
  o3 CONSTANT text := $o$+ CASE WHEN (u.prefix OR w.wstart) AND NOT coalesce(u.exact, false)$o$;
  n3 CONSTANT text := $n$+ CASE WHEN (u.prefix OR w.wstart) AND NOT m.combo AND NOT coalesce(u.exact, false)$n$;
  o4 CONSTANT text := $o$+ CASE WHEN u.k = 'player' AND (u.prefix OR w.wstart) AND NOT coalesce(u.exact, false)$o$;
  n4 CONSTANT text := $n$+ CASE WHEN u.k = 'player' AND (u.prefix OR w.wstart) AND NOT m.combo AND NOT coalesce(u.exact, false)$n$;
  o5 CONSTANT text := $o$JOIN public.collections c ON c.id = u.cid$o$;
  n5 CONSTANT text := $n$-- 2026-12-24: a Panini COMBINATION CARD is a players row whose name lists several people
  -- ("LeBron James | Luka Doncic", 1 to 4 editions each). When every word typed sits inside ONE of
  -- those names the query names a person, and the card is one card of theirs, not the person: it
  -- then gets no prefix bonus, no popularity term, and the keyword weight of a matched edition
  -- (0.12), so it ranks with single cards. "lebron" listed eight such cards above Team LeBron and
  -- The Anthology: LeBron James. A query that spans two of the names ("lebron luka") is unchanged,
  -- and so is an exact hit on the whole label.
  CROSS JOIN LATERAL (
    SELECT (u.k = 'player' AND position('|' in u.lbl) > 0 AND NOT coalesce(u.exact, false)
            AND EXISTS (SELECT 1 FROM unnest(string_to_array(lower(extensions.unaccent(u.lbl)), '|')) AS part
                         WHERE part LIKE ALL (v_pats_a)
                            OR (v_pats_f IS NOT NULL
                                AND regexp_replace(part, '[^a-z0-9 ]+', '', 'g') LIKE ALL (v_pats_f)))) AS combo
  ) m
  JOIN public.collections c ON c.id = u.cid$n$;
  o6 CONSTANT text := $o$ORDER BY score DESC, u.n DESC, u.lbl ASC, u.sl ASC$o$;
  n6 CONSTANT text := $n$-- 2026-12-24: c.slug breaks the LAST tie. One player in two collections ties on score, count,
  -- label and slug ("Dell Curry", Panini and Top Shot), and the two rows swapped between calls.
  ORDER BY score DESC, u.n DESC, u.lbl ASC, u.sl ASC, c.slug ASC$n$;
BEGIN
  SELECT md5(trim(regexp_replace(prosrc, '\s+', ' ', 'g'))) INTO v_md5
    FROM pg_proc WHERE oid = 'public.rpc_search_catalog(text,uuid,integer)'::regprocedure;
  IF v_md5 IS DISTINCT FROM '9305d44f1697f41fc3bbb71be643d43c' THEN
    RAISE EXCEPTION 'rpc_search_catalog is not the body this splice was written against (md5 %); re-read it', v_md5;
  END IF;
  v_def := pg_get_functiondef('public.rpc_search_catalog(text,uuid,integer)'::regprocedure);
  v_hits := (length(v_def) - length(replace(v_def, o4, ''))) / length(o4);
  IF v_hits <> 1 THEN RAISE EXCEPTION 'splice player popularity: expected 1 occurrence, found %', v_hits; END IF;
  v_def := replace(v_def, o4, n4);
  v_hits := (length(v_def) - length(replace(v_def, o3, ''))) / length(o3);
  IF v_hits <> 1 THEN RAISE EXCEPTION 'splice popularity: expected 1 occurrence, found %', v_hits; END IF;
  v_def := replace(v_def, o3, n3);
  v_hits := (length(v_def) - length(replace(v_def, o1, ''))) / length(o1);
  IF v_hits <> 1 THEN RAISE EXCEPTION 'splice prefix bonus: expected 1 occurrence, found %', v_hits; END IF;
  v_def := replace(v_def, o1, n1);
  v_hits := (length(v_def) - length(replace(v_def, o2, ''))) / length(o2);
  IF v_hits <> 1 THEN RAISE EXCEPTION 'splice keyword weight: expected 1 occurrence, found %', v_hits; END IF;
  v_def := replace(v_def, o2, n2);
  v_hits := (length(v_def) - length(replace(v_def, o5, ''))) / length(o5);
  IF v_hits <> 1 THEN RAISE EXCEPTION 'splice join: expected 1 occurrence, found %', v_hits; END IF;
  v_def := replace(v_def, o5, n5);
  v_hits := (length(v_def) - length(replace(v_def, o6, ''))) / length(o6);
  IF v_hits <> 1 THEN RAISE EXCEPTION 'splice order: expected 1 occurrence, found %', v_hits; END IF;
  v_def := replace(v_def, o6, n6);
  EXECUTE v_def;
  SELECT md5(trim(regexp_replace(prosrc, '\s+', ' ', 'g'))) INTO v_md5
    FROM pg_proc WHERE oid = 'public.rpc_search_catalog(text,uuid,integer)'::regprocedure;
  IF v_md5 IS DISTINCT FROM 'ad9e4d91c7bc41730ea9a19939e00918' THEN
    RAISE EXCEPTION 'rpc_search_catalog after the splice is not the body that was measured (md5 %)', v_md5;
  END IF;
END $mig$;
