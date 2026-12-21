-- 2026-12-20 (R118 follow-up to #268): recalc_ultimate_fmv's haircut handler also catches a statement_timeout kill.
--
-- WHY. 20261220185306 (#268, 12-20 10:55 AM PT) wrapped the new scoped-haircut call in
-- `BEGIN ... EXCEPTION WHEN OTHERS THEN v_cut_error := SQLERRM; END`, so that "a haircut failure keeps the
-- prices and logs ok=false". OTHERS does not match QUERY_CANCELED (57014), and a statement_timeout kill is the
-- failure this instance actually produces. So a kill inside the haircut escaped the handler, rolled back the
-- whole run (deletes, inserts, retirements) and wrote no pipeline_runs row: the opposite of the stated intent.
-- `check_when_others_timeout_blind()` named this function (1 handler) on 12-20 6:54 PM PT; it was 0 before #268.
--
-- FIX. One token: `WHEN query_canceled OR OTHERS`. The tail after the catch is bounded (one INSERT into
-- pipeline_runs + RETURN QUERY), which is the R118 condition for catching the cancel (the timer is not
-- re-armed after a caught cancel, so an unbounded tail would be the worse trade; this one is not).
-- Body otherwise byte-identical to the 20261220185306 block (pin md5 == live md5 c25ec483... verified first).
--
-- Pinned: supabase/tests/recalc_ultimate_fmv.sql (verbatim block re-pinned) + its drift-guard registration.
-- REVERT: re-apply the function block from 20261220185306_audit_20261220_ultimate_fmv_haircuts_what_it_prices.sql.
-- anon-exec: unchanged (recalc_ultimate_fmv) — CREATE OR REPLACE of an existing fn, same signature; ACL preserved (postgres, service_role EXECUTE only), re-verified after apply.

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
  EXCEPTION WHEN query_canceled OR OTHERS THEN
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
  IF (SELECT prosrc FROM pg_proc WHERE proname = 'recalc_ultimate_fmv') NOT LIKE '%EXCEPTION WHEN query_canceled OR OTHERS THEN%' THEN
    RAISE EXCEPTION 'recalc_ultimate_fmv haircut handler does not catch query_canceled';
  END IF;
  IF (SELECT prosrc FROM pg_proc WHERE proname = 'recalc_ultimate_fmv') NOT LIKE '%fmv_apply_thin_sale_haircut_for_editions(v_priced, false)%' THEN
    RAISE EXCEPTION 'recalc_ultimate_fmv does not call the scoped haircut';
  END IF;
END $$;
