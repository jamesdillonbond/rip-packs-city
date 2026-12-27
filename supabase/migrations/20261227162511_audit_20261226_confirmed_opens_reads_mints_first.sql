-- audit_20261226_confirmed_opens_reads_mints_first — BUILT 2026-12-26 ~11:45 AM PT (Claude Code cloud,
-- evening-audit thread). APPLIED 2026-12-27 8:25 AM PT as version 20261227162511 by the
-- Cowork audit thread (Trevor 6:20 AM PT: "Do what you think is best"; 8:23 AM PT: "Im here"). Handoff queue item 53.
-- Read back: md5(prosrc) 3e50111df5be8fa8f41a83998af2d785 = this file's body; anon=false authenticated=false service_role=true; drop 8433 reads 3,285 blocks, 0.69 s with 1,613 from disk (82,811 blocks before).
--
-- WHAT. topshot_confirmed_opens_as_of (20261103022129) counts a Top Shot drop's opens, up to a stamp,
-- that a primary source confirms: Dapper's pack index (pack_nft_identity) OR the on-chain Minted event
-- (pack_nft_mints). Every Top Shot pack page calls it once per render (lib/pack-dist/fetchers.ts ->
-- observedOpensAsOf), and the chase boards call it for each drop the all-time count refutes.
--
-- It probed pack_nft_identity FIRST, once per opened pack: an index descent plus a heap fetch, about
-- four blocks a pack, scattered over a 412 MB table. The mints arm ran only when that probe missed.
--
-- MEASURED on production 12-26 ~11:30 AM PT (read-only), drop 8433 (19,895 opens, the largest):
--   as shipped             82,811 blocks (2,356 from disk), 2.94 s
--   this body               3,334 blocks (82 from disk),    0.24 s
-- and drop 8750 (2,989 opens): 12,377 blocks, 1.08 s as shipped.
-- pg_stat_statements since 08-11: 130,416 calls, mean 6,368 blocks, mean 901 ms, max 29.9 s.
-- `[pack-dist/observed-as-of]` was the most frequent failed read in the two hours to 11:17 AM PT
-- (15 reads past the 8 s bound, on the pack page and on /api/cron/refresh-insights-cache).
--
-- THE CHANGE. The mints arm goes first and is read ONCE for the whole drop (the drop's mints through
-- pack_nft_mints_dist_id_idx, hashed); the identity probe then runs only for opens the chain did not
-- name. Of drop 8433's 19,895 opens the chain names 19,755, so 140 identity probes replace 19,895.
-- A drop the chain does not cover costs what it costs today (8750: half its opens are in mints).
-- No new index: pack_nft_identity takes 24.1 M updates with 178 of them HOT, so another index there
-- would be paid on every re-check.
--
-- SAME ANSWER. With r.collection_id fixed to Top Shot and r.dist_id = p_dist_id by the WHERE clause,
--   EXISTS (mints m WHERE m.collection_id = r.collection_id AND m.pack_nft_id = r.pack_nft_id AND m.dist_id = r.dist_id)
-- is  r.pack_nft_id IN (mints of that collection and that dist). pack_nft_id is NOT NULL on both
-- tables, so IN has no NULL case. Checked two ways:
--   local Postgres 16 copy (140,300 rips incl. another collection sharing pack and dist ids, wrong-dist
--   and NULL-dist rows in both sources, two rip rows for one pack, stamps on an exact boundary):
--   448 of 448 (dist, stamp) pairs equal, 123 of them non-zero; 7 of 7 planted defects caught
--   (no collection filter on mints, no dist filter on mints, either arm dropped, identity without its
--   dist check, < for <=, count(distinct pack));
--   production, 60 Atlas drops picked by hash at their own stamps: 60 of 60 equal, 27 non-zero,
--   11,171 opens counted both ways.
--
-- Guarded: aborts if the live body is not the 20261103022129 one. Signature, language, volatility,
-- search_path and ACL unchanged.
--
-- anon-exec: unchanged (topshot_confirmed_opens_as_of) — CREATE OR REPLACE of an existing fn; ACL preserved, verified 12-26 anon=false authenticated=false service_role=true.
--
-- REVERT: re-apply the function body from 20261103022129_audit_20261102_confirmed_opens_count_chain_mints.sql.

DO $guard$
DECLARE v_md5 text;
BEGIN
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = 'public.topshot_confirmed_opens_as_of(text, timestamptz)'::regprocedure;
  IF v_md5 <> '6bd22738308345a9feba0db7c4da9e8e' THEN
    RAISE EXCEPTION 'topshot_confirmed_opens_as_of changed since 20261103022129 (live md5 %) -- re-splice', v_md5;
  END IF;
END
$guard$;

CREATE OR REPLACE FUNCTION public.topshot_confirmed_opens_as_of(p_dist_id text, p_at timestamptz)
RETURNS integer
LANGUAGE sql
STABLE
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT count(*)::integer
  FROM public.pack_rips r
  WHERE r.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
    AND r.dist_id = p_dist_id
    AND r.sealed_at <= p_at
    AND (r.pack_nft_id IN (SELECT m.pack_nft_id FROM public.pack_nft_mints m
                            WHERE m.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd' AND m.dist_id = p_dist_id)
      OR EXISTS (SELECT 1 FROM public.pack_nft_identity i
                  WHERE i.collection_id = r.collection_id AND i.pack_nft_id = r.pack_nft_id AND i.dist_id = r.dist_id))
$function$;
