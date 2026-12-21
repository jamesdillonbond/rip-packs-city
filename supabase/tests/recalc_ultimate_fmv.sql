-- DB invariant: public.recalc_ultimate_fmv — the ULTIMATE-tier FMV WRITER. It
-- reprices every ULTIMATE edition daily and writes fmv_snapshots. Because these
-- are the most valuable moments on the platform, the write-honesty rules here are
-- load-bearing: it must reprice ONLY ULTIMATE editions, must NOT insert a row when
-- the model produced no value, and must DELETE ONLY TODAY's own algo rows before
-- re-inserting (so historical snapshots and other pipelines' rows are never
-- clobbered — the same delete-only-today discipline the whole FMV layer relies on).
--
-- Pins:
--   * only tier='ULTIMATE' editions enter the source set (total_editions counts them);
--   * a row is inserted ONLY when the model fmv IS NOT NULL (no_data editions are
--     tallied but never written — no phantom $ on a grail);
--   * the pre-insert DELETE is scoped to (algo_version='ultimate-v1' AND today AND
--     an ULTIMATE edition): a prior-DAY ultimate-v1 row survives (history kept), a
--     TODAY row from a DIFFERENT algo survives, and a TODAY ultimate-v1 row on a
--     NON-ultimate edition survives (never touched);
--   * source-kind tallies (no_data / ask_only / sales_only / min_sale_ask) map from
--     the model's source label;
--   * a pipeline_runs audit row is written with the counts;
--   * 2026-12-20 (#268): the thin-sale haircut runs on exactly the editions this run priced, a same-day
--     re-run replaces the renamed (_haircut) row instead of stacking beside it, and a haircut failure
--     still writes the prices but logs ok=false with the error (never a silent ok=true).
--   * 2026-12-20 evening (R118): that haircut handler is `WHEN query_canceled OR OTHERS`, so a statement_timeout
--     kill inside the haircut also keeps the prices and logs ok=false (OTHERS alone let it roll back the run).
--
-- The function DDL below is a VERBATIM copy of the committed migration
-- (supabase/migrations/20260729000000_audit_20260729_snapshot_read_write_rpc_ddl_for_pinning.sql);
-- __tests__/db-invariants-drift-guard.test.ts fails CI if this copy drifts from it.
--
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

-- fmv_confidence enum (the function casts the model's text confidence to it).
CREATE TYPE public.fmv_confidence AS ENUM
  ('HIGH','MEDIUM','LOW','NO_DATA','ASK_ONLY','SALES_ONLY','STALE');

-- ── minimal fixtures ─────────────────────────────────────────────────────────
CREATE TABLE public.editions (id uuid PRIMARY KEY, tier text);
CREATE TABLE public.fmv_snapshots (
  edition_id uuid, collection_id uuid, collection text,
  fmv_usd numeric, floor_price_usd numeric, ask_proxy_fmv numeric,
  confidence public.fmv_confidence, days_since_sale integer, basis_days_since_sale integer,
  algo_version text, computed_at timestamptz);
-- 2026-10-29: the edition's market sales (the published last-sale age reads them; the model's age is the basis).
CREATE TABLE public.sales_market (edition_id uuid, sold_at timestamptz, price_usd numeric);
CREATE TABLE public.pipeline_runs (
  pipeline text, started_at timestamptz, finished_at timestamptz,
  rows_found integer, rows_written integer, rows_skipped integer,
  ok boolean, extra jsonb);

-- Stub the per-edition model. Real one weighs sales/asks; here a fixture table
-- drives it so we can assert the writer's honesty gates deterministically.
CREATE TABLE public._ult_model (
  ed_id uuid, collection_id uuid, collection_slug text, fmv_usd numeric,
  lowest_non_special_ask numeric, confidence text, days_since_sale integer, source text);
CREATE FUNCTION public.compute_ultimate_non_special_fmv(p_edition_id uuid)
 RETURNS TABLE(collection_id uuid, collection_slug text, fmv_usd numeric,
   lowest_non_special_ask numeric, confidence text, days_since_sale integer, source text)
 LANGUAGE sql STABLE AS $$
  SELECT collection_id, collection_slug, fmv_usd, lowest_non_special_ask,
         confidence, days_since_sale, source
  FROM public._ult_model WHERE ed_id = p_edition_id
$$;

-- 2026-12-20 (#268): stub the scoped haircut. It records what it was handed and cuts a TODAY ultimate-v1
-- ASK_ONLY row priced AT its floor by 0.55 (the real function's ASK_ONLY default), or raises on demand.
CREATE TABLE public._haircut_calls (ids uuid[]);
CREATE TABLE public._haircut_fail (on_ boolean);
CREATE FUNCTION public.fmv_apply_thin_sale_haircut_for_editions(p_edition_ids uuid[], p_dry_run boolean DEFAULT false)
 RETURNS TABLE(rows_examined bigint, rows_haircut bigint, dollars_removed numeric)
 LANGUAGE plpgsql AS $$
DECLARE n bigint; d numeric;
BEGIN
  IF EXISTS (SELECT 1 FROM public._haircut_fail) THEN RAISE EXCEPTION 'stub haircut failure'; END IF;
  INSERT INTO public._haircut_calls VALUES (p_edition_ids);
  WITH c AS (
    UPDATE public.fmv_snapshots f
       SET fmv_usd = round(f.fmv_usd * 0.55, 2), algo_version = f.algo_version || '_haircut'
     WHERE f.edition_id = ANY (p_edition_ids) AND f.confidence = 'ASK_ONLY'
       AND f.fmv_usd = f.floor_price_usd AND f.algo_version = 'ultimate-v1'
       AND f.computed_at >= date_trunc('day', now())
    RETURNING f.floor_price_usd - f.fmv_usd AS cut)
  SELECT count(*), coalesce(sum(cut), 0) INTO n, d FROM c;
  RETURN QUERY SELECT n, n, d;
END $$;

-- >>> BEGIN verbatim recalc_ultimate_fmv (keep byte-identical to the migration) >>>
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
-- <<< END verbatim recalc_ultimate_fmv <<<

\set edU1 '''11111111-1111-1111-1111-111111111111'''
\set edU2 '''22222222-2222-2222-2222-222222222222'''
\set edU3 '''33333333-3333-3333-3333-333333333333'''
\set edR1 '''44444444-4444-4444-4444-444444444444'''
\set edU4 '''55555555-5555-5555-5555-555555555555'''
\set coll '''95f28a17-224a-4025-96ad-adf8a4c63bfd'''

INSERT INTO public.editions (id, tier) VALUES
  (:edU1::uuid, 'ULTIMATE'), (:edU2::uuid, 'ULTIMATE'),
  (:edU3::uuid, 'ULTIMATE'), (:edR1::uuid, 'RARE'), (:edU4::uuid, 'ULTIMATE');

INSERT INTO public._ult_model (ed_id, collection_id, collection_slug, fmv_usd, lowest_non_special_ask, confidence, days_since_sale, source) VALUES
  (:edU1::uuid, :coll::uuid, 'nba_top_shot', 1000, 900, 'HIGH',     2, 'sale_only'),  -- inserts
  (:edU2::uuid, :coll::uuid, 'nba_top_shot', NULL, NULL, 'NO_DATA',  NULL, 'no_data'), -- NO insert
  (:edU3::uuid, :coll::uuid, 'nba_top_shot',  500, 500, 'ASK_ONLY',  9, 'ask_only'),   -- inserts
  (:edU4::uuid, :coll::uuid, 'nba_top_shot', NULL, NULL, 'NO_DATA',  NULL, 'no_data'); -- lost its price -> RETIRED

-- Pre-existing snapshots that the DELETE must NOT touch (except edU1 today/ultimate-v1).
INSERT INTO public.fmv_snapshots (edition_id, collection_id, collection, fmv_usd, floor_price_usd, ask_proxy_fmv, confidence, days_since_sale, algo_version, computed_at) VALUES
  (:edU1::uuid, :coll::uuid, 'nba_top_shot', 111, 111, 111, 'HIGH', 1, 'ultimate-v1', now() - interval '1 day'),        -- YESTERDAY ultimate-v1 -> survives
  (:edU1::uuid, :coll::uuid, 'nba_top_shot', 222, 222, 222, 'HIGH', 1, 'ultimate-v1', date_trunc('day', now())),        -- TODAY ultimate-v1 -> DELETED + replaced
  (:edU1::uuid, :coll::uuid, 'nba_top_shot', 333, 333, 333, 'HIGH', 1, 'v1.7.0',      date_trunc('day', now())),        -- TODAY other algo -> survives
  (:edR1::uuid, :coll::uuid, 'nba_top_shot', 444, 444, 444, 'HIGH', 1, 'ultimate-v1', date_trunc('day', now())),        -- TODAY ultimate-v1 on NON-ultimate -> survives
  (:edU4::uuid, :coll::uuid, 'nba_top_shot', 2512.95, 4569, 4569, 'ASK_ONLY', NULL, 'ultimate-v1_haircut', now() - interval '2 days'); -- a priced ultimate-v1 row the model can no longer support

-- edU1's newest market sale is a special serial 1 day ago; the model (non-special) says 2 days. edU3 has no sales.
INSERT INTO public.sales_market (edition_id, sold_at, price_usd) VALUES
  (:edU1::uuid, now() - interval '1 day', 5000), (:edU1::uuid, now() - interval '9 days', 900),
  -- edU3: one sale 9.6 days ago. The model (floor) says 9; the last-sale age rounds to 10, so the basis must clamp to 10.
  (:edU3::uuid, now() - interval '9 days 14 hours 24 minutes', 500);

SELECT * FROM public.recalc_ultimate_fmv() \gset run_

-- ── 1. return tuple: 3 ULTIMATE editions, 2 inserted, 1 no_data, 1 ask_only, 1 sales_only ──
SELECT _assert_eq(:'run_total_editions', '4', 'total_editions = 4 ULTIMATE editions (RARE excluded)');
SELECT _assert_eq(:'run_inserted', '2', 'inserted = 2 (edU1 + edU3; edU2 has NULL fmv)');
SELECT _assert_eq(:'run_no_data', '2', 'no_data = 2 (edU2, edU4)');
SELECT _assert_eq(:'run_ask_only', '1', 'ask_only = 1 (edU3)');
SELECT _assert_eq(:'run_sales_only', '1', 'sales_only = 1 (edU1, source=sale_only)');
SELECT _assert_eq(:'run_min_sale_ask', '0', 'min_sale_ask = 0');

-- ── 2. edU1 today/ultimate-v1: old (222) deleted, new (1000) inserted -> exactly one, = 1000 ──
SELECT _assert_eq(
  (SELECT count(*)::text FROM public.fmv_snapshots WHERE edition_id = :edU1::uuid AND algo_version='ultimate-v1' AND computed_at >= date_trunc('day', now())),
  '1', 'edU1 has exactly one TODAY ultimate-v1 row after recalc');
SELECT _assert_eq(
  (SELECT fmv_usd::text FROM public.fmv_snapshots WHERE edition_id = :edU1::uuid AND algo_version='ultimate-v1' AND computed_at >= date_trunc('day', now())),
  '1000', 'edU1 today row is the freshly-written 1000 (222 was deleted)');

-- ── 3. delete-only-today: the YESTERDAY ultimate-v1 row (111) survives ────────
SELECT _assert(EXISTS(SELECT 1 FROM public.fmv_snapshots WHERE edition_id=:edU1::uuid AND fmv_usd=111), 'yesterday ultimate-v1 snapshot preserved (history not clobbered)');

-- ── 4. delete-only-own-algo: today v1.7.0 row (333) survives ──────────────────
SELECT _assert(EXISTS(SELECT 1 FROM public.fmv_snapshots WHERE edition_id=:edU1::uuid AND fmv_usd=333), 'today non-ultimate-v1 snapshot preserved (other pipeline not clobbered)');

-- ── 5. delete scoped to ULTIMATE editions: edR1 today ultimate-v1 (444) survives ──
SELECT _assert(EXISTS(SELECT 1 FROM public.fmv_snapshots WHERE edition_id=:edR1::uuid AND fmv_usd=444), 'non-ULTIMATE edition today ultimate-v1 row untouched');

-- ── 6. no phantom on the no_data grail: edU2 got no snapshot ─────────────────
SELECT _assert_eq(
  (SELECT count(*)::text FROM public.fmv_snapshots WHERE edition_id = :edU2::uuid),
  '0', 'edU2 (NULL model fmv) is never written — no phantom $ on a grail');

-- ── 7. audit trail: a pipeline_runs row with rows_written = inserted ──────────
SELECT _assert_eq(
  (SELECT rows_written::text FROM public.pipeline_runs WHERE pipeline='ultimate-fmv-recalc-v1'),
  '3', 'pipeline_runs audit row logs rows_written = 3 (2 priced + 1 retired)');
SELECT _assert_eq((SELECT extra->>'retired_no_data' FROM public.pipeline_runs WHERE pipeline='ultimate-fmv-recalc-v1'), '1', 'extra.retired_no_data names the retirement');

-- ── 8. 2026-10-25: a price this writer can no longer support is RETIRED (NO_DATA, NULL fmv) ──
SELECT _assert_eq(
  (SELECT confidence::text || '|' || coalesce(fmv_usd::text, 'null') FROM public.fmv_snapshots WHERE edition_id = :edU4::uuid ORDER BY computed_at DESC LIMIT 1),
  'NO_DATA|null', '⛔ edU4: its stale $2,512.95 is no longer the latest row');

-- ── 9. 2026-10-29: days_since_sale is the LAST market sale (special serials included); the model's age is the basis ──
SELECT _assert_eq(
  (SELECT days_since_sale::text || '|' || basis_days_since_sale::text FROM public.fmv_snapshots WHERE edition_id = :edU1::uuid AND algo_version='ultimate-v1' AND computed_at >= date_trunc('day', now())),
  '1|2', 'edU1: last sale 1 day ago (the special serial), basis 2 days (the model''s non-special sale)');
SELECT _assert_eq(
  (SELECT days_since_sale::text || '|' || basis_days_since_sale::text FROM public.fmv_snapshots WHERE edition_id = :edU3::uuid AND algo_version LIKE 'ultimate-v1%' AND computed_at >= date_trunc('day', now())),
  '10|10', 'edU3: the basis is never younger than the last sale (model 9 floor-counted vs a 9.6-day sale -> both 10)');

-- ── 10. 2026-12-20 (#268): the haircut ran on exactly what this run priced, in the same run ──
SELECT _assert_eq(
  (SELECT array_to_string(ARRAY(SELECT u FROM unnest(ids) u ORDER BY u), ',') FROM public._haircut_calls),
  '11111111-1111-1111-1111-111111111111,33333333-3333-3333-3333-333333333333',
  'the haircut is handed exactly the priced editions (edU1, edU3), not the retired or no_data ones');
SELECT _assert_eq(
  (SELECT fmv_usd::text || '|' || algo_version FROM public.fmv_snapshots WHERE edition_id = :edU3::uuid ORDER BY computed_at DESC LIMIT 1),
  '275.00|ultimate-v1_haircut', 'edU3 (ASK_ONLY at its $500 ask) is never published at the raw ask: cut in the same run');
SELECT _assert_eq(
  (SELECT fmv_usd::text FROM public.fmv_snapshots WHERE edition_id = :edU1::uuid AND algo_version = 'ultimate-v1' AND computed_at >= date_trunc('day', now())),
  '1000', 'edU1 (a sale-backed price) is not cut');
SELECT _assert_eq(
  (SELECT ok::text || '|' || (extra->>'haircut_rows') || '|' || (extra->>'haircut_dollars') || '|' || coalesce(extra->>'haircut_error', 'null')
     FROM public.pipeline_runs WHERE pipeline='ultimate-fmv-recalc-v1' ORDER BY started_at DESC LIMIT 1),
  'true|1|225.00|null', 'pipeline_runs names the haircut it applied');

-- ── 11. a same-day re-run replaces the renamed _haircut row; it does not stack a second one ──
SELECT * FROM public.recalc_ultimate_fmv() \gset run2_
SELECT _assert_eq(
  (SELECT count(*)::text || '|' || max(fmv_usd)::text FROM public.fmv_snapshots
    WHERE edition_id = :edU3::uuid AND algo_version LIKE 'ultimate-v1%' AND computed_at >= date_trunc('day', now())),
  '1|275.00', 'edU3 holds exactly one TODAY ultimate-v1 row after a re-run');

-- ── 12. a haircut failure keeps the prices and says so: ok=false + the error, never a silent ok=true ──
INSERT INTO public._haircut_fail VALUES (true);
SELECT * FROM public.recalc_ultimate_fmv() \gset run3_
SELECT _assert_eq(
  (SELECT ok::text || '|' || coalesce(extra->>'haircut_error', 'null')
     FROM public.pipeline_runs WHERE pipeline='ultimate-fmv-recalc-v1' ORDER BY started_at DESC LIMIT 1),
  'false|stub haircut failure', 'a failed haircut reports ok=false with its error');
SELECT _assert_eq(
  (SELECT fmv_usd::text || '|' || algo_version FROM public.fmv_snapshots WHERE edition_id = :edU3::uuid ORDER BY computed_at DESC LIMIT 1),
  '500|ultimate-v1', 'the price is still written when the haircut fails (no lost run)');

SELECT '✓ recalc_ultimate_fmv: all assertions passed' AS result;

ROLLBACK;
