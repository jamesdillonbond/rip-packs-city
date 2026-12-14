-- 2026-12-13 · topshot_serial_board_candidates reads each edition's LATEST FMV with one index
-- probe, instead of walking every Top Shot snapshot ever written.
--
-- Why: the residential listings feeder (scripts/ingest-topshot-active-listings.mjs, laptop, every
-- 3 h at :13) reads its targets through topshot_serial_board_targets -> this function. Even
-- after the 12-12 55 s function ceiling (20261213074654) and the 3-attempt retry (0f123ded9),
-- EVERY 5:13 PM and 8:13 PM PT sweep on 12-11, 12-12 and 12-13 died FATAL on "canceling
-- statement due to statement timeout" (laptop ingest.log), while every other sweep passed.
--
-- MEASURED 12-13 ~6:40 PM PT (evening), buffers not seconds:
--   latest_fmv as shipped: DISTINCT ON over the Top Shot slice of fmv_snapshots = an index walk
--     of 2,051,914 entries to keep 15,667. Base join alone: 197,097 hit + 27,857 READ,
--     18.7 s, 17.5 s of it disk reads.
--   this change: per-edition LATERAL (... ORDER BY computed_at DESC LIMIT 1) on the covering
--     fmv_snapshots_2026_coll_ed_ct_fmv_conf_idx (collection_id, edition_id, computed_at DESC)
--     INCLUDE (fmv_usd, confidence): base join 114,650 hit + 364 read, 0.34 s.
--   Whole function, warm vs warm: 321,162 buffers / 4.2 s (as shipped) -> 203,116 / 1.5 s.
--   The cold-read count, the thing an evening IO spell multiplies, falls ~77x.
--
-- EQUIVALENCE, over the whole population (p_min_no1_estimate = 0): 7,345 rows each, EXCEPT ALL
-- both directions 0 / 0 on all 11 columns. Positive control: the same compare with ASC (oldest
-- snapshot) in the LATERAL differs on 7,324 rows. The output contract is unchanged: same
-- columns, same filters, same ordering. latest-FMV-wins is still pinned by the eStale case in
-- supabase/tests/topshot_serial_board_candidates.sql.
--
-- Only caller: topshot_serial_board_targets (pg_proc prosrc census; no view, no cron job, no repo
-- caller, 12-13).
--
-- anon-exec: unchanged (topshot_serial_board_candidates) — CREATE OR REPLACE of an existing fn, same signature; ACL preserved, verified has_function_privilege anon=false authenticated=false 12-13.
--
-- Revert: re-apply the body of
-- supabase/migrations/20260726012000_audit_20260726_serial_board_candidates_pooled_edition_id.sql

CREATE OR REPLACE FUNCTION public.topshot_serial_board_candidates(p_min_no1_estimate numeric DEFAULT 0)
 RETURNS TABLE(rpc_edition_id uuid, external_id text, set_id_onchain integer, play_id_onchain integer, series smallint, tier text, circulation_count integer, edition_fmv_usd numeric, confidence text, no1_estimate_usd numeric, perfect_estimate_usd numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  -- Latest FMV per edition = ONE probe of (collection_id, edition_id, computed_at DESC) per
  -- edition. A DISTINCT ON over the collection's whole snapshot history read 2M index entries
  -- to keep ~16k and timed out every evening (12-11..13).
  WITH base AS (
    SELECT e.id AS rpc_edition_id, e.external_id,
           e.set_id_onchain, e.play_id_onchain, e.series, e.tier::text AS tier,
           e.circulation_count, lf.fmv_usd AS edition_fmv_usd, lf.confidence,
           (serial_fmv_estimate('95f28a17-224a-4025-96ad-adf8a4c63bfd', 1, e.circulation_count, e.tier::text, lf.fmv_usd, lf.confidence, e.id) ->> 'estimate_usd')::numeric AS no1_estimate_usd,
           (serial_fmv_estimate('95f28a17-224a-4025-96ad-adf8a4c63bfd', e.circulation_count, e.circulation_count, e.tier::text, lf.fmv_usd, lf.confidence, e.id) ->> 'estimate_usd')::numeric AS perfect_estimate_usd
    FROM editions e
    CROSS JOIN LATERAL (
      SELECT fs.fmv_usd, fs.confidence::text AS confidence
      FROM fmv_snapshots fs
      WHERE fs.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
        AND fs.edition_id = e.id
      ORDER BY fs.computed_at DESC
      LIMIT 1
    ) lf
    WHERE e.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
      AND e.set_id_onchain IS NOT NULL
      AND e.play_id_onchain IS NOT NULL
      AND e.circulation_count > 0
      AND lf.confidence IN ('HIGH','MEDIUM')
  )
  SELECT rpc_edition_id, external_id, set_id_onchain, play_id_onchain, series, tier,
         circulation_count, edition_fmv_usd, confidence, no1_estimate_usd, perfect_estimate_usd
  FROM base
  WHERE COALESCE(no1_estimate_usd, perfect_estimate_usd) IS NOT NULL
    AND COALESCE(no1_estimate_usd, 0) >= p_min_no1_estimate
  ORDER BY no1_estimate_usd DESC NULLS LAST;
$function$;
