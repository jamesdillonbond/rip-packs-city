-- Edition pages, "% Listed" on All Day and Golazos: a re-check counts as fresh, not only a new listing (2027-01-01).
--
-- The tile shows a count only while the feed is alive, and tested that with cached_listings_v2.ingested_at inside 48 h.
-- ingested_at is the day a listing was FIRST stored; the two-hourly storefront re-check stamps verified_at instead. So
-- a quiet market read as a dead feed: no new Golazos listing since 2026-12-29 8:37 PM PT, and all 575 Golazos edition
-- pages showed a dash from 12-31 8:37 PM PT, though all 4,235 open listings were re-checked at 10:44 AM PT today.
-- After: 575 of 575 answer, 4,235 listed in all, 0 differ from the table, 0 above the edition's supply.
-- It was also the busiest edition-page read: the test walked open listings until it met a new one. 150 random editions
-- each, blocks a call: All Day 1,521 -> 104, Golazos 1,940 -> 110. All Day, Top Shot, Candy and Panini answers: 0 of 600
-- differ. If neither stamp is inside 48 h the tile still shows a dash.
-- anon-exec: unchanged (get_edition_market_bundle) — in-place splice, same signature; ACL asserted equal below, anon=false.
-- Revert: the inverse replace (drop the verified_at arm) on pg_get_functiondef; body md5 42ffb7d3... -> 87039d8a...
SET LOCAL lock_timeout = '3s';
DO $mig$
DECLARE
  c_old_md5 constant text := '87039d8ab3f2cb4379fce31804e4fa64';
  c_anchor  constant text := $a$AND f.ingested_at > now() - interval '48 hours'$a$;
  c_new     constant text := $n$-- 2027-01-01: a re-check counts as fresh. ingested_at is the day a listing was first
              -- stored, so a quiet market (no new listing for 48 h) read as a dead feed.
              AND (f.verified_at > now() - interval '48 hours'
                OR f.ingested_at > now() - interval '48 hours')$n$;
  v_oid oid := 'public.get_edition_market_bundle(uuid,text)'::regprocedure;
  v_src text; v_def text; v_n integer; v_acl text;
BEGIN
  SELECT prosrc, proacl::text INTO v_src, v_acl FROM pg_proc WHERE oid = v_oid;
  IF md5(v_src) <> c_old_md5 THEN
    RAISE EXCEPTION 'get_edition_market_bundle is not the body this was written against (live md5 %)', md5(v_src);
  END IF;
  v_def := pg_get_functiondef(v_oid);
  v_n := (length(v_def) - length(replace(v_def, c_anchor, ''))) / length(c_anchor);
  IF v_n <> 1 THEN RAISE EXCEPTION 'the anchor occurs % times, expected 1', v_n; END IF;
  EXECUTE replace(v_def, c_anchor, c_new);
  IF strpos((SELECT prosrc FROM pg_proc WHERE oid = v_oid), 'f.verified_at > now()') = 0 THEN
    RAISE EXCEPTION 'get_edition_market_bundle did not take the splice';
  END IF;
  IF (SELECT proacl::text FROM pg_proc WHERE oid = v_oid) IS DISTINCT FROM v_acl THEN
    RAISE EXCEPTION 'get_edition_market_bundle changed its ACL';
  END IF;
END $mig$;
