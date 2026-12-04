-- audit_20261204_search_catalog_last_names_and_dotted_initials
--
-- Claude Code cloud, 2026-12-04 ~7:26 AM PT (attended; Trevor approved the queue). One function:
-- rpc_search_catalog(text, uuid, integer), the catalog search behind /api/search and the concierge.
--
-- WHAT WAS WRONG (read on production 12-04 ~7:20 AM PT, the function called directly):
--   "curry"      -> Seth Curry (23 editions, score 1.500) above Steph Curry (235 editions, 1.497).
--   "james"      -> James Cook, James Wood, James Harden ...; LeBron James (289) not in the first ten.
--   "davis"      -> Davis Mills, Davis Bertans, Davis Allen ...; Anthony Davis (90) not in the first ten.
--   "d.j. moore" -> 0 rows, so /api/search fell back to closest spellings and listed A.J. Moore Jr. first.
--   "cj stroud", "oneal" -> 0 rows (the same fallback happened to find C.J. Stroud).
-- WHY. (1) Only a name that STARTS with the query got the +0.5 prefix bonus and the 11-07 popularity term, so
-- a last name never competed with a first name; among last-name hits the order was trigram similarity, which
-- only measures how short the rest of the name is. (2) The player arm compared the raw tokens with the name,
-- so "d.j." never matched "DJ" and "cj" never matched "C.J.".
--
-- CHANGE (eight in-place splices of the LIVE body, each asserted to occur exactly once; the live body has
-- drifted from every committed copy since 20261107182853, which is why this is a splice and not a literal):
--   1. The player arm also matches with punctuation dropped on both sides (name and each query token).
--      Exact and prefix are judged the same way, so "cj stroud" is an EXACT hit for "C.J. Stroud".
--   2. A player with any word of the name starting with the query's anchor counts as a prefix hit (+0.5).
--   3. Among those non-exact player hits, popularity counts ln(1 + min(n, 500)) / 8 instead of / 20.
--      Sets, teams and editions are not touched (the word-start flag is false for them).
--
-- AFTER (same production read, 7:27 AM PT): "curry" -> Steph Curry (235), Steph Curry (130), Seth Curry;
-- "james" -> LeBron James (289), LeBron James (146), James Harden; "davis" -> Anthony Davis (90), (71),
-- Gabe Davis; "d.j. moore" -> DJ Moore (26), DJ Moore (20); "oneal" -> Shaquille O'Neal (23), Royce O'Neale;
-- "cj stroud" -> C.J. Stroud (114). Unchanged (compared before the apply against a pg_temp copy of the new
-- body): "luka", "stephen curry", "lebron", "trail blazers", "metallic gold le", "buzzer beater".
-- One widening to know about: "wall-e" still leads with WALL•E (now an exact hit) and now also lists Darren
-- Waller below it, because "walle" is inside "waller".
-- COST: two calls each of "james" 0.25 s and "an" 2.5 s after, against 0.22 s and 2.7 s for two calls before.
--
-- anon-exec: unchanged (rpc_search_catalog) — CREATE OR REPLACE of an existing fn, same signature; ACL preserved, verified has_function_privilege anon=false, authenticated=false, service_role=true before and after (12-04 ~7:27 AM PT).
--
-- REVERT: the same DO block with each o/n pair swapped and the guard md5 set to
-- 9305d44f1697f41fc3bbb71be643d43c (the body this file leaves; the body before it was dfee26ae14da6e7558339337135400bf).

DO $mig$
DECLARE
  v_def text := pg_get_functiondef('public.rpc_search_catalog(text,uuid,integer)'::regprocedure);
  v_md5 text;
  v_hits int;
  o0 text := $o0$  v_pats_a text[];
$o0$;
  n0 text := $n0$  v_pats_a text[];
  -- 2026-12-04: the PLAYER arm also matches with punctuation dropped on both sides, so "d.j. moore"
  -- finds "DJ Moore", "cj stroud" finds "C.J. Stroud" and "oneal" finds "O'Neal". Each found nothing
  -- here, and the closest-spelling fallback then answered instead (A.J. Moore Jr. above DJ Moore).
  v_qf     text;
  v_anchor_f text;
  v_pats_f text[];
$n0$;
  o1 text := $o1$  SELECT array_agg('%' || lower(extensions.unaccent(t)) || '%') INTO v_pats_a FROM unnest(v_tokens) AS t;
$o1$;
  n1 text := $n1$  SELECT array_agg('%' || lower(extensions.unaccent(t)) || '%') INTO v_pats_a FROM unnest(v_tokens) AS t;
  v_qf := btrim(regexp_replace(regexp_replace(v_qa, '[^a-z0-9 ]+', '', 'g'), ' +', ' ', 'g'));
  v_anchor_f := regexp_replace(v_anchor_a, '[^a-z0-9]+', '', 'g');
  SELECT array_agg('%' || s.f || '%') INTO v_pats_f
    FROM (SELECT regexp_replace(lower(extensions.unaccent(t)), '[^a-z0-9]+', '', 'g') AS f FROM unnest(v_tokens) AS t) s
   WHERE s.f <> '';
$n1$;
  o2 text := $o2$           -- 2026-10-23: a name with a joiner ($o2$;
  n2 text := $n2$           -- 2026-12-04: or the name matches with punctuation dropped on both sides.
           OR (v_pats_f IS NOT NULL
               AND regexp_replace(lower(extensions.unaccent(p.name)), '[^a-z0-9 ]+', '', 'g') LIKE ALL (v_pats_f))
           -- 2026-10-23: a name with a joiner ($n2$;
  o3 text := $o3$      bool_or(lower(extensions.unaccent(nm)) = v_qa
$o3$;
  n3 text := $n3$      bool_or(lower(extensions.unaccent(nm)) = v_qa
              OR (v_qf <> '' AND btrim(regexp_replace(regexp_replace(lower(extensions.unaccent(nm)), '[^a-z0-9 ]+', '', 'g'), ' +', ' ', 'g')) = v_qf)
$n3$;
  o4 text := $o4$      bool_or(lower(extensions.unaccent(nm)) LIKE v_anchor_a || '%'
$o4$;
  n4 text := $n4$      bool_or(lower(extensions.unaccent(nm)) LIKE v_anchor_a || '%'
              OR (v_anchor_f <> '' AND regexp_replace(lower(extensions.unaccent(nm)), '[^a-z0-9 ]+', '', 'g') LIKE v_anchor_f || '%')
$n4$;
  o5 text := $o5$      + CASE WHEN u.prefix THEN 0.5 ELSE 0 END
$o5$;
  n5 text := $n5$      -- 2026-12-04: a player with ANY word of the name starting with the query is a prefix hit too.
      -- "james" listed James Cook, James Wood, James Harden and LeBron James nowhere in the first ten;
      -- "davis" led with Davis Mills and never reached Anthony Davis.
      + CASE WHEN u.prefix OR w.wstart THEN 0.5 ELSE 0 END
$n5$;
  o6 text := $o6$      + CASE WHEN u.prefix AND NOT coalesce(u.exact, false)
             THEN ln(1 + least(coalesce(u.n, 0), 500)) / 20.0 ELSE 0 END
$o6$;
  n6 text := $n6$      + CASE WHEN (u.prefix OR w.wstart) AND NOT coalesce(u.exact, false)
             THEN ln(1 + least(coalesce(u.n, 0), 500)) / 20.0 ELSE 0 END
      -- 2026-12-04: for PLAYERS the same term counts 2.5x (ln/8 in total, 0 to 0.78). Among names that all
      -- carry the word typed, trigram similarity only measures how SHORT the rest of the name is:
      -- "curry" put Seth Curry (23 editions) above Steph Curry (235). An exact hit still wins: it scores
      -- at least 3.3, which a non-exact player hit could reach only with similarity above 0.97.
      + CASE WHEN u.k = 'player' AND (u.prefix OR w.wstart) AND NOT coalesce(u.exact, false)
             THEN ln(1 + least(coalesce(u.n, 0), 500)) * 0.075 ELSE 0 END
$n6$;
  o7 text := $o7$  FROM unioned u
  -- 2026-10-14: Panini is published$o7$;
  n7 text := $n7$  FROM unioned u
  -- 2026-12-04: does a word of this PLAYER label start with the query's anchor? Read both with
  -- punctuation as a word break ("karl-anthony" has the word "anthony") and with it dropped
  -- ("o'neal" is the word "oneal").
  CROSS JOIN LATERAL (
    SELECT (u.k = 'player' AND v_anchor_f <> ''
            AND ((' ' || regexp_replace(lower(extensions.unaccent(u.lbl)), '[^a-z0-9]+', ' ', 'g')) LIKE '% ' || v_anchor_f || '%'
                 OR (' ' || regexp_replace(lower(extensions.unaccent(u.lbl)), '[^a-z0-9 ]+', '', 'g')) LIKE '% ' || v_anchor_f || '%')) AS wstart
  ) w
  -- 2026-10-14: Panini is published$n7$;
BEGIN
  SELECT md5(trim(regexp_replace(prosrc, '\s+', ' ', 'g'))) INTO v_md5 FROM pg_proc WHERE oid = 'public.rpc_search_catalog(text,uuid,integer)'::regprocedure;
  IF v_md5 IS DISTINCT FROM 'dfee26ae14da6e7558339337135400bf' THEN
    RAISE EXCEPTION 'rpc_search_catalog is not the body this splice was written against (md5 %); re-read it', v_md5;
  END IF;
  v_hits := (length(v_def) - length(replace(v_def, o0, ''))) / length(o0);
  IF v_hits <> 1 THEN RAISE EXCEPTION 'splice declare: expected 1 occurrence, found %', v_hits; END IF;
  v_def := replace(v_def, o0, n0);
  v_hits := (length(v_def) - length(replace(v_def, o1, ''))) / length(o1);
  IF v_hits <> 1 THEN RAISE EXCEPTION 'splice assign: expected 1 occurrence, found %', v_hits; END IF;
  v_def := replace(v_def, o1, n1);
  v_hits := (length(v_def) - length(replace(v_def, o2, ''))) / length(o2);
  IF v_hits <> 1 THEN RAISE EXCEPTION 'splice match: expected 1 occurrence, found %', v_hits; END IF;
  v_def := replace(v_def, o2, n2);
  v_hits := (length(v_def) - length(replace(v_def, o3, ''))) / length(o3);
  IF v_hits <> 1 THEN RAISE EXCEPTION 'splice exact: expected 1 occurrence, found %', v_hits; END IF;
  v_def := replace(v_def, o3, n3);
  v_hits := (length(v_def) - length(replace(v_def, o4, ''))) / length(o4);
  IF v_hits <> 1 THEN RAISE EXCEPTION 'splice prefix: expected 1 occurrence, found %', v_hits; END IF;
  v_def := replace(v_def, o4, n4);
  v_hits := (length(v_def) - length(replace(v_def, o5, ''))) / length(o5);
  IF v_hits <> 1 THEN RAISE EXCEPTION 'splice bonus: expected 1 occurrence, found %', v_hits; END IF;
  v_def := replace(v_def, o5, n5);
  v_hits := (length(v_def) - length(replace(v_def, o6, ''))) / length(o6);
  IF v_hits <> 1 THEN RAISE EXCEPTION 'splice popularity: expected 1 occurrence, found %', v_hits; END IF;
  v_def := replace(v_def, o6, n6);
  v_hits := (length(v_def) - length(replace(v_def, o7, ''))) / length(o7);
  IF v_hits <> 1 THEN RAISE EXCEPTION 'splice from: expected 1 occurrence, found %', v_hits; END IF;
  v_def := replace(v_def, o7, n7);
  EXECUTE v_def;
END $mig$;
