-- 2026-12-20 (#268): recalc_ultimate_fmv (ultimate-v1) runs the thin-sale haircut on what it just priced.
--
-- WHY. The nightly ULTIMATE writer (pg_cron rpc-ultimate-fmv-recalc-v1, ~10:45 PM PT) deletes and re-inserts
-- each ULTIMATE edition's snapshot; with no qualifying sale it writes fmv = the lowest non-special ask
-- (ASK_ONLY). The daily haircut (cron-job.org "RPC Apply FMV Haircut", 2:35 PM PT) then cut that fresh row
-- ×0.55, so for ~16 h a day the page published the raw ask. Measured 12-15..12-20 on All Day: the same two
-- editions every day ($6,666 -> $3,666.30 and $1,500 -> $825; the steady ~$3,675/day "dollars removed").
-- The main pipeline already does this for its own rows (fmv-recalc step 8 calls
-- fmv_apply_thin_sale_haircut_for_editions on what it wrote); ultimate-v1 was the one writer that did not.
-- Same function, same rules, same bid floors: only the timing moves. Dry run 12-20 over all 3,619 ULTIMATE
-- editions: 277 ms, 33k buffers, 2 rows, $3,674.70 — exactly the afternoon haircut's All Day amount.
--
-- ALSO: the pre-insert DELETE takes today's renamed rows (ultimate-v1_haircut[_bidfloor]) too, so a
-- same-day re-run replaces them instead of stacking a second row; a haircut failure keeps the prices and
-- logs ok=false + extra.haircut_error (never a silent ok=true).
--
-- Pinned: supabase/tests/recalc_ultimate_fmv.sql (verbatim block + assertions 10-12, incl. a planted-defect
-- check: the old body fails assertion 10).
-- REVERT: re-apply the function body from 20261029154358_audit_20261029_fmv_basis_age_never_younger_than_last_sale.sql
-- (the afternoon haircut then resumes cutting these rows at 2:35 PM PT).
-- anon-exec: unchanged (recalc_ultimate_fmv) — CREATE OR REPLACE of an existing fn; ACL preserved (postgres, service_role EXECUTE only), re-verified after apply.

SET lock_timeout = '5s';
SET statement_timeout = '30s';

CREATE OR REPLACE FUNCTION public.recalc_ultimate_fmv()
 RETURNS TABLE(total_editions integer, inserted integer, no_data integer, ask_only integer, sales_only integer, min_sale_ask integer, ran_at timestamp with time zone, duration_ms integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_total int := 0;
  v_inserted int := 0;
  v_no_data int := 0;
  v_ask_only int := 0;
  v_sales_only int := 0;
  v_min int := 0;
  v_retired int := 0;
  v_priced uuid[];
  v_cut bigint := 0;
  v_cut_dollars numeric := 0;
  v_cut_error text;
  v_start timestamptz := clock_timestamp();
  v_ran timestamptz := now();
  v_finish timestamptz;
  v_dur int;
BEGIN
  -- 2026-12-20 (#268): today's rows include the ones this writer's own haircut renamed (below), so a
  -- same-day re-run replaces them instead of stacking a second row beside them.
  DELETE FROM fmv_snapshots
  WHERE algo_version IN ('ultimate-v1', 'ultimate-v1_haircut', 'ultimate-v1_haircut_bidfloor')
    AND computed_at >= date_trunc('day', v_ran)
    AND edition_id IN (SELECT id FROM editions WHERE tier = 'ULTIMATE');

  WITH src AS (
    SELECT
      e.id                          AS ed_id,
      r.collection_id               AS coll_id,
      r.collection_slug             AS coll_slug,
      r.fmv_usd                     AS fmv,
      r.lowest_non_special_ask      AS low_ask,
      r.confidence                  AS conf,
      r.days_since_sale             AS days,
      -- 2026-10-29: the model ages from its last NON-special sale (its basis); the published
      -- days_since_sale is the edition's last market sale, special serials included.
      (SELECT round(EXTRACT(EPOCH FROM (v_ran - max(m.sold_at))) / 86400)::int
         FROM sales_market m WHERE m.edition_id = e.id AND m.price_usd > 0) AS last_days,
      r.source                      AS src_kind
    FROM editions e
    LEFT JOIN LATERAL compute_ultimate_non_special_fmv(e.id) r ON true
    WHERE e.tier = 'ULTIMATE'
  ),
  ins AS (
    INSERT INTO fmv_snapshots (
      edition_id, collection_id, collection,
      fmv_usd, floor_price_usd, ask_proxy_fmv,
      confidence, days_since_sale, basis_days_since_sale,
      algo_version, computed_at
    )
    SELECT
      s.ed_id, s.coll_id, s.coll_slug,
      s.fmv, s.low_ask, s.low_ask,
      s.conf::fmv_confidence, COALESCE(s.last_days, s.days), CASE WHEN s.days IS NULL THEN NULL ELSE GREATEST(s.days, s.last_days) END,
      'ultimate-v1', v_ran
    FROM src s
    WHERE s.fmv IS NOT NULL
    RETURNING edition_id
  ),
  -- 2026-10-25: a price this writer can no longer support is RETIRED, not left standing.
  -- It inserted only when it found a price, so an edition that lost its (often borrowed)
  -- ask kept its last ultimate-v1 row as the current FMV indefinitely. A NO_DATA row (NULL
  -- fmv, the main pipeline's convention) is written ONLY when the edition's latest snapshot
  -- is this writer's own priced row — an edition it never priced is still never written.
  ret AS (
    INSERT INTO fmv_snapshots (
      edition_id, collection_id, collection,
      fmv_usd, floor_price_usd, ask_proxy_fmv,
      confidence, days_since_sale, basis_days_since_sale,
      algo_version, computed_at
    )
    SELECT
      s.ed_id, s.coll_id, s.coll_slug,
      NULL, NULL, NULL,
      'NO_DATA'::fmv_confidence, COALESCE(s.last_days, s.days), CASE WHEN s.days IS NULL THEN NULL ELSE GREATEST(s.days, s.last_days) END,
      'ultimate-v1', v_ran
    FROM src s
    WHERE s.fmv IS NULL
      AND s.coll_id IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM (
          SELECT f.algo_version, f.fmv_usd FROM fmv_snapshots f
           WHERE f.edition_id = s.ed_id ORDER BY f.computed_at DESC LIMIT 1
        ) l
        WHERE l.algo_version LIKE 'ultimate-v1%' AND l.fmv_usd IS NOT NULL
      )
    RETURNING 1
  )
  SELECT
    (SELECT COUNT(*)::int FROM src),
    (SELECT COUNT(*)::int FROM ins),
    (SELECT COUNT(*)::int FROM src WHERE src_kind = 'no_data'),
    (SELECT COUNT(*)::int FROM src WHERE src_kind = 'ask_only'),
    (SELECT COUNT(*)::int FROM src WHERE src_kind = 'sale_only'),
    (SELECT COUNT(*)::int FROM src WHERE src_kind = 'min_sale_ask'),
    (SELECT COUNT(*)::int FROM ret),
    (SELECT array_agg(edition_id) FROM ins)
  INTO v_total, v_inserted, v_no_data, v_ask_only, v_sales_only, v_min, v_retired, v_priced;

  -- 2026-12-20 (#268): the thin-sale haircut runs on what this writer just priced, as fmv-recalc step 8 does
  -- for its own rows. Before, an ASK_ONLY row (fmv = the lowest ask) stood uncut from this run (~10:45 PM PT)
  -- until the daily haircut at 2:35 PM PT, so for ~16 h a day the page published the raw ask (All Day
  -- $6,666 -> $3,666.30 every afternoon). Same function, same rules, same bid floors; only the timing moves.
  BEGIN
    SELECT h.rows_haircut, h.dollars_removed INTO v_cut, v_cut_dollars
      FROM fmv_apply_thin_sale_haircut_for_editions(v_priced, false) h;
  EXCEPTION WHEN OTHERS THEN
    v_cut_error := SQLERRM;
  END;

  v_finish := clock_timestamp();
  v_dur := (EXTRACT(EPOCH FROM (v_finish - v_start)) * 1000)::int;

  INSERT INTO pipeline_runs (
    pipeline, started_at, finished_at,
    rows_found, rows_written, rows_skipped, ok, extra
  )
  VALUES (
    'ultimate-fmv-recalc-v1', v_start, v_finish,
    v_total, v_inserted + v_retired, v_no_data, v_cut_error IS NULL,
    jsonb_build_object(
      'algo_version', 'ultimate-v1',
      'no_data', v_no_data,
      'ask_only', v_ask_only,
      'sales_only', v_sales_only,
      'min_sale_ask', v_min,
      'retired_no_data', v_retired,
      'haircut_rows', v_cut,
      'haircut_dollars', v_cut_dollars,
      'haircut_error', v_cut_error,
      'duration_ms', v_dur
    )
  );

  RETURN QUERY SELECT v_total, v_inserted, v_no_data, v_ask_only, v_sales_only, v_min, v_ran, v_dur;
END;
$function$;

DO $$
BEGIN
  IF (SELECT prosrc FROM pg_proc WHERE proname = 'recalc_ultimate_fmv') NOT LIKE '%fmv_apply_thin_sale_haircut_for_editions(v_priced, false)%' THEN
    RAISE EXCEPTION 'recalc_ultimate_fmv does not call the scoped haircut';
  END IF;
END $$;
