-- audit_20261218_topshot_pct_listed_from_top_shots_own_count
--
-- 2026-12-18 1:45 PM PT (claude.ai cloud chat; Trevor 1:13 PM PT: "Keep going").
--
-- WHAT. get_edition_market_bundle answers a Top Shot edition's listed count ("% Listed" on the edition
-- page) from Top Shot's own numListed, kept in topshot_atlas_edition_listed since 20261218211716, while
-- that count was read within the last 6 hours. Older than that, or no row: the arm falls through to the
-- rule it had (RPC's own count, only when the edition's whole book was re-seen in 24 hours; else NULL).
--
-- WHY. #149 (2026-09-26) made the arm answer NULL whenever RPC's 24-hour window could not vouch for the
-- whole book, which was right and left most editions with an em-dash: 13,408 of 15,679 canonical Top Shot
-- editions on 12-18 1:25 PM PT. Top Shot publishes the count itself, in the editions page RPC already reads.
--
-- IS IT THE SAME NUMBER? Compared 12-18 1:43 PM PT with RPC's verification lane
-- (topshot_atlas_edition_verified.open_listings, a full re-read of one edition's book), editions with a
-- complete verification in the 4 hours before:
--   100 editions: 88 equal, 11 off by one, 1 off by two (Top Shot 724 copies in all, RPC 729).
--   Read within 30 minutes of each other: 22 editions, 18 equal, 4 off by one, 0 off by more.
-- The falsifier set at 1:23 PM PT (more than one copy apart on more than 5 % of same-half-hour pairs) did
-- not trip. The other half of that exit, a row for every mapped edition, was NOT waited for: 3,124 of
-- 15,554 had one. An edition without a row takes the older rule exactly as before, so partial coverage
-- changes nothing for it.
--
-- 6 HOURS is the same freshness gate the arm already used for its own feed. The walk re-reads every set
-- about every two hours, so a count older than 6 hours means the walk is stuck, and the page goes back to
-- the older rule rather than showing a stale count.
--
-- HOW. In-place splice (md5 premise on the live body, one anchor that must occur exactly once).
--
-- anon-exec: unchanged (get_edition_market_bundle) — in-place splice of an existing fn, same signature; ACL preserved, asserted below against the value read before the splice.
--
-- Revert: the inverse replace on pg_get_functiondef (remove the COALESCE( … numListed subselect and
--   restore "THEN ("), or re-apply the function from 20261026233943. The table can stay.

DO $mig$
DECLARE
  c_old_md5 constant text := '8b19e172fa92292800d8bd40ba6fee58';
  c_anchor  constant text := $a$THEN (
          CASE WHEN (SELECT max(ingested_at) FROM ts_listings) > now() - interval '6 hours'$a$;
  c_new     constant text := $n$THEN COALESCE(
          -- 2026-12-18: Top Shot's OWN count of copies listed (Atlas SearchEditions numListed), read with
          -- the edition page about every two hours (topshot_atlas_edition_listed, 20261218211716). Used
          -- while it was read within 6 h; otherwise the rule below, unchanged.
          (SELECT l.num_listed
             FROM public.topshot_atlas_edition_map m
             JOIN public.topshot_atlas_edition_listed l ON l.atlas_edition_id = m.atlas_edition_id
            WHERE m.rpc_edition_id = ed.id
              AND l.seen_at > now() - interval '6 hours'),
          CASE WHEN (SELECT max(ingested_at) FROM ts_listings) > now() - interval '6 hours'$n$;
  v_oid oid; v_src text; v_def text; v_n integer; v_anon boolean; v_auth boolean;
BEGIN
  SELECT count(*) INTO v_n FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'get_edition_market_bundle';
  IF v_n <> 1 THEN RAISE EXCEPTION 'get_edition_market_bundle has % definitions, expected 1', v_n; END IF;
  SELECT oid, prosrc INTO v_oid, v_src FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'get_edition_market_bundle';
  IF md5(v_src) <> c_old_md5 THEN
    RAISE EXCEPTION 'get_edition_market_bundle is not the body this migration was written against (live md5 %, expected %)', md5(v_src), c_old_md5;
  END IF;
  v_anon := has_function_privilege('anon', v_oid, 'EXECUTE');
  v_auth := has_function_privilege('authenticated', v_oid, 'EXECUTE');
  v_def := pg_get_functiondef(v_oid);
  v_n := (length(v_def) - length(replace(v_def, c_anchor, ''))) / length(c_anchor);
  IF v_n <> 1 THEN RAISE EXCEPTION 'the anchor occurs % times in get_edition_market_bundle, expected 1', v_n; END IF;
  EXECUTE replace(v_def, c_anchor, c_new);
  SELECT prosrc INTO v_src FROM pg_proc WHERE oid = v_oid;
  IF strpos(v_src, 'public.topshot_atlas_edition_listed') = 0 THEN
    RAISE EXCEPTION 'get_edition_market_bundle did not take the splice';
  END IF;
  IF has_function_privilege('anon', v_oid, 'EXECUTE') IS DISTINCT FROM v_anon
     OR has_function_privilege('authenticated', v_oid, 'EXECUTE') IS DISTINCT FROM v_auth THEN
    RAISE EXCEPTION 'get_edition_market_bundle changed its ACL';
  END IF;
END $mig$;
