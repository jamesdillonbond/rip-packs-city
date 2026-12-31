-- The insider run's All Day "early buyers" candidate count stops being killed at 60 s on every sample.
--
-- WHY. run-insider-detectors counts candidates every 6 hours (telemetry only; no page reads it). The All Day early_buyers
-- count was killed at 60 s on 11 of 11 samples in the last three days (pipeline_runs, 2026-12-31 PT). The 11-10 rewrite
-- copied the detector's query but not the MATERIALIZED fence the detector got the same day (detect_new_edition_early_buyers),
-- so the per-edition min(sold_at) is inlined into the join filter and re-run.
-- WHAT. One word: `efs AS MATERIALIZED`. Same rows by definition; no other change.
-- MEASURED through the function on All Day: 4.8 s (31,204 blocks from memory, 6,180 from disk). With a cold cache the bare
-- query took 39.9 s, 39.6 s of it waiting on disk; in production it runs straight after the detector read the same pages.
-- anon-exec: unchanged (count_insider_detector_candidates) — CREATE OR REPLACE of an existing fn; ACL preserved (postgres, service_role).
-- Revert: the function block of 20261110214948_audit_20261110_insider_early_buyer_candidate_count_reads_the_recent_window.sql.

DO $guard$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.count_insider_detector_candidates(text,text)'::regprocedure)
       IS DISTINCT FROM '40d41cd32286771e0acd2421e8a587dc' THEN
    RAISE EXCEPTION 'count_insider_detector_candidates changed since 20261110214948; re-read live prosrc before replacing';
  END IF;
END
$guard$;

CREATE OR REPLACE FUNCTION public.count_insider_detector_candidates(
  p_slug text,
  p_detector text
)
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
SET statement_timeout TO '60s'
AS $function$
DECLARE
  v_collection_id uuid;
  v_count int := 0;
BEGIN
  SELECT id INTO v_collection_id FROM public.collections WHERE slug = p_slug;
  IF v_collection_id IS NULL THEN
    RETURN -1;
  END IF;

  IF p_detector = 'unusual_volume' THEN
    SELECT COUNT(*) INTO v_count FROM (
      SELECT s.edition_id
      FROM public.sales_market s
      WHERE s.collection_id = v_collection_id
        AND s.sold_at > NOW() - INTERVAL '24 hours'
        AND s.edition_id IS NOT NULL
      GROUP BY s.edition_id
      HAVING COUNT(*) >= 5
    ) t;
  ELSIF p_detector = 'floor_drops' THEN
    SELECT COUNT(*) INTO v_count FROM (
      SELECT s.edition_id
      FROM public.sales_market s
      WHERE s.collection_id = v_collection_id
        AND s.sold_at > NOW() - INTERVAL '24 hours'
        AND s.edition_id IS NOT NULL
      GROUP BY s.edition_id
      HAVING COUNT(*) >= 3
    ) t;
  ELSIF p_detector = 'concentration_buys' THEN
    SELECT COUNT(*) INTO v_count FROM (
      SELECT s.edition_id, s.buyer_address
      FROM public.sales_market s
      WHERE s.collection_id = v_collection_id
        AND s.sold_at > NOW() - INTERVAL '24 hours'
        AND s.edition_id IS NOT NULL
        AND s.buyer_address IS NOT NULL
        AND s.buyer_address NOT IN ('0x3cdbb3d569211ff3','0xedf9df96c92f4595','0xc1e4f4f4c4257510')
      GROUP BY s.edition_id, s.buyer_address
      HAVING COUNT(*) >= 5
    ) t;
  ELSIF p_detector = 'early_buyers' THEN
    SELECT COUNT(*) INTO v_count FROM (
      -- 2026-11-10: the detector's own shape (detect_new_edition_early_buyers, parity-verified 07-16):
      -- "first-ever sale < 7 d old" == has a sale in the last 7 d AND none before. The full-history
      -- GROUP BY grouped every sale of the collection and ran past the 60 s limit on 4 of the last 5
      -- sampled All Day runs (candidates_status "failed"); this form is 3 s there, 13 s on Top Shot.
      WITH efs_recent AS (
        SELECT DISTINCT s.edition_id
        FROM public.sales_market s
        WHERE s.collection_id = v_collection_id AND s.edition_id IS NOT NULL
          AND s.sold_at > NOW() - INTERVAL '7 days'
      ),
      -- 2026-12-31: MATERIALIZED, as the detector has had since 11-10. Inlined, the per-edition min() is re-run inside
      -- the join filter and All Day ran past 60 s on every sample (4 of 4 in 24 h).
      efs AS MATERIALIZED (
        SELECT r.edition_id,
               (SELECT min(s2.sold_at) FROM public.sales_market s2
                 WHERE s2.edition_id = r.edition_id AND s2.collection_id = v_collection_id) AS first_sale_at
        FROM efs_recent r
        WHERE NOT EXISTS (
          SELECT 1 FROM public.sales_market s3
          WHERE s3.edition_id = r.edition_id AND s3.collection_id = v_collection_id
            AND s3.sold_at <= NOW() - INTERVAL '7 days'
        )
      )
      SELECT s.edition_id, s.buyer_address
      FROM public.sales_market s
      JOIN efs ON efs.edition_id = s.edition_id
      WHERE s.collection_id = v_collection_id
        AND s.sold_at <= efs.first_sale_at + INTERVAL '48 hours'
        AND s.buyer_address IS NOT NULL
        AND s.buyer_address NOT IN ('0x3cdbb3d569211ff3','0xedf9df96c92f4595','0xc1e4f4f4c4257510')
      GROUP BY s.edition_id, s.buyer_address
      HAVING COUNT(*) >= 3
    ) t;
  ELSE
    RETURN -1;
  END IF;

  RETURN v_count;
END;
$function$;
