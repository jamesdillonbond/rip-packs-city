-- 2026-12-19 — fmv_clamp_disconnected_ask reads the latest snapshot only for editions that can be a target, by one
-- LIMIT 1 walk each, instead of a DISTINCT ON over every snapshot of every collection in scope.
--
-- Why: the daily full-scope run (pg_cron job 69, 12:55 AM PT) averaged ~2.5M buffers and 64 s per call
-- (pg_stat_statements, 123 calls), 65-290 s on the last 10 days. Nearly all of that was `latest`: a DISTINCT ON over
-- ~4.3M fmv_snapshots rows, of which `targets` keeps only editions with n_real >= 5 and p90 > 0 in s90 (10,828 of
-- them on 12-19). Reading the latest row for those editions only (idx (edition_id, computed_at DESC), collection
-- still filtered by = ANY(v_ids)) measured 65k buffers for that step; the whole dry-run read 286k buffers, 30 s cold.
-- Equivalence: `targets` inner-joins latest to s90 under the same gate, so an edition outside the gate never
-- reached a target; for each gated edition LIMIT 1 over the same predicate and order is DISTINCT ON's row. Old vs new
-- latest rows on the gated editions, read side by side 12-19 ~3:10 PM PT: All Day 2,145 = 2,145, Golazos + Candy + UFC
-- 351 = 351, md5 of (id:fmv) identical. Top Shot's old-form read does not fit an interactive statement.
-- Thresholds, scope, the Pinnacle exclusion, the write and the heartbeat are unchanged.
-- anon-exec: not granted, unchanged — fmv_clamp_disconnected_ask stays postgres/service_role/cron_heavy only; CREATE
-- OR REPLACE keeps a function ACL.
-- Revert: re-apply the body from 20261122150304 (CREATE OR REPLACE).

SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public.fmv_clamp_disconnected_ask(p_collection_id uuid DEFAULT NULL, p_dry_run boolean DEFAULT false)
 RETURNS TABLE(rows_examined bigint, rows_clamped bigint, dollars_removed numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '120s'
AS $function$
DECLARE
  c_pinnacle uuid := '7dd9dd11-e8b6-45c4-ac99-71331f959714';
  v_ids uuid[];
  v_started timestamptz := clock_timestamp();
  v_examined bigint := 0;
  v_clamped  bigint := 0;
  v_dollars  numeric := 0;
BEGIN
  -- Resolve the collection scope into an ARRAY so every downstream predicate can
  -- stay an index condition. Pinnacle never participates: its FMV is render-keyed
  -- in pinnacle_fmv_history, so a median taken from fmv_snapshots would be wrong.
  IF p_collection_id IS NOT NULL THEN
    IF p_collection_id = c_pinnacle THEN
      RETURN QUERY SELECT 0::bigint, 0::bigint, 0::numeric;
      RETURN;
    END IF;
    v_ids := ARRAY[p_collection_id];
  ELSE
    SELECT array_agg(c.id) INTO v_ids FROM public.collections c WHERE c.id <> c_pinnacle;
  END IF;

  IF v_ids IS NULL OR array_length(v_ids, 1) IS NULL THEN
    RETURN QUERY SELECT 0::bigint, 0::bigint, 0::numeric;
    RETURN;
  END IF;

  IF p_dry_run THEN
    WITH s90 AS (
      SELECT s.edition_id,
        count(*) FILTER (WHERE s.price_usd > 0.10) AS n_real,
        percentile_cont(0.9) WITHIN GROUP (ORDER BY s.price_usd) FILTER (WHERE s.price_usd > 0.10) AS p90,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY s.price_usd) FILTER (WHERE s.price_usd > 0.10) AS med
      FROM public.sales_market s
      WHERE s.collection_id = ANY(v_ids) AND s.sold_at >= now() - interval '90 days'
      GROUP BY s.edition_id
    ),
    -- 2026-12-19: the latest snapshot is read only for editions that can be a target (n_real >= 5, p90 > 0 —
    -- the same gate `targets` applies), one LIMIT 1 walk of (edition_id, computed_at DESC) each, instead of a
    -- DISTINCT ON over every snapshot of every collection in scope (job 69: ~2.5M buffers, 65-290 s a day).
    latest AS (
      SELECT l.id, l.edition_id, l.fmv_usd, l.confidence
      FROM s90 q
      CROSS JOIN LATERAL (
        SELECT fs.id, fs.edition_id, fs.fmv_usd, fs.confidence
        FROM public.fmv_snapshots fs
        WHERE fs.collection_id = ANY(v_ids) AND fs.edition_id = q.edition_id
        ORDER BY fs.computed_at DESC
        LIMIT 1) l
      WHERE q.n_real >= 5 AND q.p90 > 0
    ),
    targets AS (
      SELECT l.id AS snapshot_id, l.fmv_usd AS old_fmv,
             ROUND(GREATEST(s.p90 * 1.5, s.med)::numeric, 2) AS new_fmv
      FROM latest l
      JOIN s90 s ON s.edition_id = l.edition_id
      JOIN public.editions e ON e.id = l.edition_id
      WHERE l.confidence IN ('LOW','ASK_ONLY')
        AND s.n_real >= 5 AND s.p90 > 0
        AND l.fmv_usd > s.med * 3
        AND l.fmv_usd > s.p90 * 1.5
        AND l.fmv_usd > ROUND(GREATEST(s.p90 * 1.5, s.med)::numeric, 2)
    )
    SELECT count(*), COALESCE(sum(old_fmv - new_fmv), 0) INTO v_examined, v_dollars FROM targets;
    v_clamped := v_examined;
  ELSE
    WITH s90 AS (
      SELECT s.edition_id,
        count(*) FILTER (WHERE s.price_usd > 0.10) AS n_real,
        percentile_cont(0.9) WITHIN GROUP (ORDER BY s.price_usd) FILTER (WHERE s.price_usd > 0.10) AS p90,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY s.price_usd) FILTER (WHERE s.price_usd > 0.10) AS med
      FROM public.sales_market s
      WHERE s.collection_id = ANY(v_ids) AND s.sold_at >= now() - interval '90 days'
      GROUP BY s.edition_id
    ),
    -- 2026-12-19: the latest snapshot is read only for editions that can be a target (n_real >= 5, p90 > 0 —
    -- the same gate `targets` applies), one LIMIT 1 walk of (edition_id, computed_at DESC) each, instead of a
    -- DISTINCT ON over every snapshot of every collection in scope (job 69: ~2.5M buffers, 65-290 s a day).
    latest AS (
      SELECT l.id, l.edition_id, l.fmv_usd, l.confidence
      FROM s90 q
      CROSS JOIN LATERAL (
        SELECT fs.id, fs.edition_id, fs.fmv_usd, fs.confidence
        FROM public.fmv_snapshots fs
        WHERE fs.collection_id = ANY(v_ids) AND fs.edition_id = q.edition_id
        ORDER BY fs.computed_at DESC
        LIMIT 1) l
      WHERE q.n_real >= 5 AND q.p90 > 0
    ),
    targets AS (
      SELECT l.id AS snapshot_id, l.fmv_usd AS old_fmv,
             ROUND(GREATEST(s.p90 * 1.5, s.med)::numeric, 2) AS new_fmv
      FROM latest l
      JOIN s90 s ON s.edition_id = l.edition_id
      JOIN public.editions e ON e.id = l.edition_id
      WHERE l.confidence IN ('LOW','ASK_ONLY')
        AND s.n_real >= 5 AND s.p90 > 0
        AND l.fmv_usd > s.med * 3
        AND l.fmv_usd > s.p90 * 1.5
        AND l.fmv_usd > ROUND(GREATEST(s.p90 * 1.5, s.med)::numeric, 2)
    ),
    upd AS (
      UPDATE public.fmv_snapshots fs
      SET fmv_usd = t.new_fmv,
          algo_version = CASE WHEN RIGHT(COALESCE(fs.algo_version,''),9) = '_p90clamp'
                              THEN fs.algo_version
                              ELSE COALESCE(fs.algo_version,'') || '_p90clamp' END
      FROM targets t
      WHERE fs.id = t.snapshot_id
      RETURNING (t.old_fmv - t.new_fmv) AS delta
    )
    SELECT count(*), COALESCE(sum(delta), 0) INTO v_clamped, v_dollars FROM upd;
    v_examined := v_clamped;

    -- 2026-11-22: a FULL-scope run (the daily pg_cron job 69) now logs every time, so the
    -- unwatched-pipeline arm sees a heartbeat on days nothing needed clamping (it read the lane
    -- "silent 4331 min" on 11-22 while job 69 had succeeded daily -- 3 no-op days in a row).
    -- A scoped no-op stays silent, as before. rows_written now carries the clamp count
    -- (it was never set, so clamping days read 0 written in pipeline_runs_daily).
    IF v_clamped > 0 OR p_collection_id IS NULL THEN
      INSERT INTO public.pipeline_runs (pipeline, started_at, finished_at, ok, rows_found, rows_written, extra)
      VALUES ('fmv-clamp-disconnected-ask', v_started, clock_timestamp(), true, v_clamped, v_clamped,
              jsonb_build_object('rows_clamped', v_clamped, 'dollars_removed', round(v_dollars, 2),
                                 'scope', COALESCE(p_collection_id::text, 'all')));
    END IF;
  END IF;

  RETURN QUERY SELECT v_examined, v_clamped, round(v_dollars, 2);
END;
$function$;
