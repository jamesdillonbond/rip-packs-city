-- DB invariant: public.refresh_allday_pack_copies_left_ev + v_allday_pack_ev_corrected (2026-12-29) — an NFL All Day
-- pack is valued from the copies still in unopened packs. Claims it must keep:
--
--   1. EV = mean price of a copy left x Moments per pack, weighted by copies left. An edition with none left counts for nothing.
--   2. Only pools marked 'atlas_remaining' are priced: a circulation-weighted 'gql' pool is not "what is left".
--   3. An unpriced edition lowers priced_share_pct, it is never averaged in as $0. A pool with no price at all gets no row.
--   4. A pool unread for 7 days, or gone back to 'gql', RETIRES its row; the older estimate shows again.
--   5. An unchanged row is not rewritten.
--   7. (2026-12-30) The special serials still in the packs add premium / copies priced per Moment, from a read under 7 days old.
--   6. The view shows the copies-left figure when there is one, with its ratio and net recomputed, else the old one untouched.
--
-- The function DDL below is VERBATIM from the committed migration.
-- __tests__/db-invariants-drift-guard.test.ts fails CI on drift.
--
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE TABLE public.pack_drop_pool (collection_id uuid, dist_id text, edition_id uuid, drop_weight numeric(8,6), pool_source text,
  last_refreshed_at timestamptz DEFAULT now());
CREATE TABLE public.pack_special_serials_left (collection_id uuid, dist_id text, copies_priced bigint, base_value_usd numeric,
  specials_left integer, premium_usd numeric, read_at timestamptz, updated_at timestamptz DEFAULT now(), PRIMARY KEY (collection_id, dist_id));
CREATE TABLE public.allday_pack_supply (dist_id text PRIMARY KEY, slots int);
CREATE TABLE public.edition_fmv_current (edition_id uuid PRIMARY KEY, collection_id uuid, fmv_usd numeric, confidence text);
CREATE TABLE public.mv_allday_pack_ev_corrected (dist_id text PRIMARY KEY, title text, drop_size int, slots int, eff_slots int,
  pack_price numeric, pool_editions bigint, priced_editions bigint, fmv_coverage_pct numeric, circ_per_slot_value numeric,
  circ_gross_ev numeric, odds_gross_ev numeric, has_published_odds boolean, best_gross_ev numeric, best_net_ev numeric,
  best_value_ratio numeric, is_positive_ev boolean, ev_method text, modeled_gross_ev numeric, corrected_to_modeled_ratio numeric,
  odds_unpriced_share_pct numeric, stale_value_share_pct numeric, low_confidence_ev boolean);
CREATE TABLE public.pack_observed_values (collection_id uuid, dist_id text, n_valued int, avg_value_usd numeric);
CREATE TABLE public.pipeline_runs_stub (pipeline text, ok boolean, found int, written int, extra jsonb);
CREATE FUNCTION public.log_pipeline_run(p_pipeline text, p_started_at timestamptz, p_rows_found int, p_rows_written int,
  p_rows_skipped int, p_ok boolean, p_error text, p_collection_slug text, p_cursor_before text, p_cursor_after text, p_extra jsonb)
RETURNS bigint LANGUAGE sql AS $$ INSERT INTO public.pipeline_runs_stub VALUES (p_pipeline, p_ok, p_rows_found, p_rows_written, p_extra) RETURNING 1::bigint $$;
CREATE TABLE IF NOT EXISTS public.allday_pack_copies_left_ev (
  dist_id text PRIMARY KEY,
  gross_ev numeric NOT NULL,
  pool_editions integer NOT NULL,
  priced_editions integer NOT NULL,
  priced_share_pct numeric NOT NULL,
  stale_value_share_pct numeric,
  pool_read_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- >>> BEGIN verbatim refresh_allday_pack_copies_left_ev (body byte-identical to the migration) >>>
CREATE OR REPLACE FUNCTION public.refresh_allday_pack_copies_left_ev()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_cid constant uuid := 'dee28451-5d62-409e-a1ad-a83f763ac070';
  v_started timestamptz := clock_timestamp();
  v_pools int;
  v_priced int;
  v_written int;
  v_retired int;
  v_extra jsonb;
BEGIN
  -- Mean value of a copy still in an unopened pack x Moments per pack. An edition with no price is left out of the mean
  -- (as in compute_pack_ev_per_edition_weighted) and shows up in priced_share_pct instead. A pool the walk has not
  -- re-read for 7 days is not "what is left" any more, so its row is retired and the circulation estimate returns.
  CREATE TEMP TABLE _cl ON COMMIT DROP AS
  SELECT p.dist_id,
         -- 2026-12-30: plus what the #1s, jersey matches and last mints still in the packs are worth over an ordinary copy
         round((sum(p.drop_weight * f.fmv_usd) / NULLIF(sum(p.drop_weight) FILTER (WHERE f.fmv_usd IS NOT NULL), 0)
                + COALESCE(max(sp.premium_usd / NULLIF(sp.copies_priced, 0)), 0)) * max(s.slots), 2) AS gross_ev,
         count(*)::int AS pool_editions,
         count(f.fmv_usd)::int AS priced_editions,
         round(100 * COALESCE(sum(p.drop_weight) FILTER (WHERE f.fmv_usd IS NOT NULL), 0) / sum(p.drop_weight), 1) AS priced_share_pct,
         round(100 * COALESCE(sum(p.drop_weight * f.fmv_usd) FILTER (WHERE f.confidence::text IN ('STALE', 'NO_DATA')), 0)
               / NULLIF(sum(p.drop_weight * f.fmv_usd), 0), 1) AS stale_value_share_pct,
         max(p.last_refreshed_at) AS pool_read_at
    FROM pack_drop_pool p
    JOIN allday_pack_supply s ON s.dist_id = p.dist_id AND s.slots > 0
    LEFT JOIN pack_special_serials_left sp ON sp.collection_id = v_cid AND sp.dist_id = p.dist_id
                                          AND sp.read_at > now() - interval '7 days'
    LEFT JOIN edition_fmv_current f ON f.edition_id = p.edition_id AND f.collection_id = p.collection_id
   WHERE p.collection_id = v_cid AND p.pool_source = 'atlas_remaining' AND p.drop_weight > 0
     AND p.last_refreshed_at > now() - interval '7 days'
   GROUP BY p.dist_id;
  SELECT count(*), count(gross_ev) INTO v_pools, v_priced FROM _cl;

  INSERT INTO allday_pack_copies_left_ev AS t
         (dist_id, gross_ev, pool_editions, priced_editions, priced_share_pct, stale_value_share_pct, pool_read_at, updated_at)
  SELECT dist_id, gross_ev, pool_editions, priced_editions, priced_share_pct, stale_value_share_pct, pool_read_at, now()
    FROM _cl WHERE gross_ev IS NOT NULL
  ON CONFLICT (dist_id) DO UPDATE
     SET gross_ev = EXCLUDED.gross_ev, pool_editions = EXCLUDED.pool_editions, priced_editions = EXCLUDED.priced_editions,
         priced_share_pct = EXCLUDED.priced_share_pct, stale_value_share_pct = EXCLUDED.stale_value_share_pct,
         pool_read_at = EXCLUDED.pool_read_at, updated_at = now()
   WHERE (t.gross_ev, t.pool_editions, t.priced_editions, t.priced_share_pct, t.stale_value_share_pct, t.pool_read_at)
         IS DISTINCT FROM
         (EXCLUDED.gross_ev, EXCLUDED.pool_editions, EXCLUDED.priced_editions, EXCLUDED.priced_share_pct,
          EXCLUDED.stale_value_share_pct, EXCLUDED.pool_read_at);
  GET DIAGNOSTICS v_written = ROW_COUNT;

  DELETE FROM allday_pack_copies_left_ev t
   WHERE NOT EXISTS (SELECT 1 FROM _cl c WHERE c.dist_id = t.dist_id AND c.gross_ev IS NOT NULL);
  GET DIAGNOSTICS v_retired = ROW_COUNT;
  DROP TABLE _cl;

  v_extra := jsonb_build_object('pools', v_pools, 'priced', v_priced, 'written', v_written, 'retired', v_retired,
                                'ms', round(extract(epoch FROM clock_timestamp() - v_started) * 1000));
  PERFORM public.log_pipeline_run('allday-pack-copies-left-ev', v_started, v_pools, v_written, v_pools - v_priced, true, NULL,
                                  'nfl-all-day', NULL, NULL, v_extra);
  RETURN v_extra;
END;
$function$;
-- <<< END verbatim refresh_allday_pack_copies_left_ev <<<

-- Same columns, order and types. ev_method: 'copies_left' where the source counts them; 'withheld' (EV NULL) where it does not
-- and 30+ opened packs paid 3x more or less than the estimate; else the estimate. Copies left are never tested this way: they
-- describe unopened packs.
CREATE OR REPLACE VIEW public.v_allday_pack_ev_corrected WITH (security_invoker = on) AS
SELECT c.dist_id,
    c.title,
    c.drop_size,
    c.slots,
    c.eff_slots,
    c.pack_price,
    c.pool_editions,
    c.priced_editions,
    c.fmv_coverage_pct,
    c.circ_per_slot_value,
    c.circ_gross_ev,
    c.odds_gross_ev,
    c.has_published_odds,
    x.ev AS best_gross_ev,
    CASE WHEN l.gross_ev IS NULL AND NOT x.withheld THEN c.best_net_ev
         ELSE round(x.ev - COALESCE(c.pack_price, 0::numeric), 2) END AS best_net_ev,
    CASE WHEN l.gross_ev IS NULL AND NOT x.withheld THEN c.best_value_ratio
         WHEN c.pack_price > 0::numeric THEN round(x.ev / c.pack_price, 2)
         ELSE NULL::numeric END AS best_value_ratio,
    CASE WHEN l.gross_ev IS NULL AND NOT x.withheld THEN c.is_positive_ev
         ELSE x.ev > COALESCE(c.pack_price, 0::numeric) END AS is_positive_ev,
    CASE WHEN x.withheld THEN 'withheld'::text
         WHEN l.gross_ev IS NULL THEN c.ev_method ELSE 'copies_left'::text END AS ev_method,
    c.modeled_gross_ev,
    CASE WHEN l.gross_ev IS NULL AND NOT x.withheld THEN c.corrected_to_modeled_ratio
         WHEN c.modeled_gross_ev > 0::numeric THEN round(x.ev / c.modeled_gross_ev, 3)
         ELSE NULL::numeric END AS corrected_to_modeled_ratio,
    c.odds_unpriced_share_pct,
    CASE WHEN l.gross_ev IS NULL THEN c.stale_value_share_pct ELSE l.stale_value_share_pct END AS stale_value_share_pct,
    CASE WHEN l.gross_ev IS NULL THEN c.low_confidence_ev
         ELSE COALESCE(l.stale_value_share_pct, 0::numeric) >= 50::numeric OR l.priced_share_pct < 70::numeric END AS low_confidence_ev
   FROM mv_allday_pack_ev_corrected c
   LEFT JOIN allday_pack_copies_left_ev l ON l.dist_id = c.dist_id
   LEFT JOIN pack_observed_values o ON o.collection_id = 'dee28451-5d62-409e-a1ad-a83f763ac070'::uuid AND o.dist_id = c.dist_id
   CROSS JOIN LATERAL (SELECT COALESCE(l.gross_ev IS NULL AND o.n_valued >= 30 AND c.best_gross_ev > 0 AND o.avg_value_usd > 0
                                       AND (c.best_gross_ev >= 3 * o.avg_value_usd OR o.avg_value_usd >= 3 * c.best_gross_ev), false) AS withheld) w
   CROSS JOIN LATERAL (SELECT w.withheld, CASE WHEN w.withheld THEN NULL::numeric ELSE COALESCE(l.gross_ev, c.best_gross_ev) END AS ev) x;

INSERT INTO public.edition_fmv_current
SELECT ('00000000-0000-0000-0000-00000000000' || n)::uuid, 'dee28451-5d62-409e-a1ad-a83f763ac070', p, c
  FROM (VALUES (1, 1.00, 'HIGH'), (2, 100.00, 'STALE'), (3, 5000.00, 'HIGH')) v(n, p, c);
INSERT INTO public.allday_pack_supply VALUES ('A', 2), ('G', 2), ('U', 1), ('OLD', 1);
INSERT INTO public.pack_drop_pool (collection_id, dist_id, edition_id, drop_weight, pool_source, last_refreshed_at)
SELECT 'dee28451-5d62-409e-a1ad-a83f763ac070', d, ('00000000-0000-0000-0000-00000000000' || n)::uuid, w, src, now() - age
  FROM (VALUES
    -- A: 99 copies at $1 and 1 at $100 left (scaled to 1), the $5,000 edition is gone, a 4th edition has no price
    ('A', 1, 0.99, 'atlas_remaining', interval '1 hour'), ('A', 2, 0.01, 'atlas_remaining', interval '1 hour'),
    ('A', 3, 0, 'atlas_remaining', interval '1 hour'), ('A', 4, 1, 'atlas_remaining', interval '1 hour'),
    ('G', 1, 1, 'gql', interval '1 hour'),
    ('U', 4, 1, 'atlas_remaining', interval '1 hour'),
    ('OLD', 1, 1, 'atlas_remaining', interval '8 days')) v(d, n, w, src, age);
INSERT INTO public.mv_allday_pack_ev_corrected
SELECT d, d, 100, 2, 2, 4, 4, 3, 75, 50, 100, NULL, false, 100, 96, 25, true, 'circulation_weighted', 200, 0.5, 0, 10, false
  FROM unnest(ARRAY['A', 'G', 'U', 'OLD']) d;

DO $$
DECLARE v jsonb; r record; g record;
BEGIN
  v := public.refresh_allday_pack_copies_left_ev();
  PERFORM _assert_eq((SELECT string_agg(dist_id, ',' ORDER BY dist_id) FROM public.allday_pack_copies_left_ev), 'A',
    'only a fresh copies-left pool with a price is valued (not gql, not unpriced, not 8 days old)');
  SELECT * INTO r FROM public.allday_pack_copies_left_ev WHERE dist_id = 'A';
  PERFORM _assert_eq(r.gross_ev::text, '3.98', '(99 x $1 + 1 x $100) / 100 x 2 slots; the sold-through $5,000 edition adds nothing');
  PERFORM _assert_eq(r.pool_editions || '/' || r.priced_editions || '/' || r.priced_share_pct, '3/2/50.0', 'the unpriced copies are reported, not averaged in');
  PERFORM _assert_eq(r.stale_value_share_pct::text, '50.3', 'share of value on STALE prices');
  PERFORM _assert_eq((v->>'pools') || ',' || (v->>'priced') || ',' || (v->>'written') || ',' || (v->>'retired'), '2,1,1,0', 'counts');

  SELECT * INTO r FROM public.v_allday_pack_ev_corrected WHERE dist_id = 'A';
  PERFORM _assert_eq(concat_ws('|', r.best_gross_ev, r.best_net_ev, r.best_value_ratio, r.is_positive_ev, r.ev_method, r.corrected_to_modeled_ratio, r.low_confidence_ev),
    '3.98|-0.02|1.00|f|copies_left|0.020|t', 'the view recomputes everything that depends on the EV');
  SELECT * INTO g FROM public.v_allday_pack_ev_corrected WHERE dist_id = 'G';
  PERFORM _assert_eq(concat_ws('|', g.best_gross_ev, g.best_net_ev, g.best_value_ratio, g.is_positive_ev, g.ev_method, g.corrected_to_modeled_ratio, g.stale_value_share_pct, g.low_confidence_ev),
    '100|96|25|t|circulation_weighted|0.5|10|f', 'a drop with no copies-left figure is untouched (control)');

  v := public.refresh_allday_pack_copies_left_ev();
  PERFORM _assert_eq(v->>'written', '0', 'an unchanged pool is not rewritten');

  UPDATE public.edition_fmv_current SET fmv_usd = 2 WHERE edition_id = '00000000-0000-0000-0000-000000000001';
  v := public.refresh_allday_pack_copies_left_ev();
  PERFORM _assert_eq(v->>'written', '1', 'a price move alone re-values the pack');
  PERFORM _assert_eq((SELECT gross_ev::text FROM public.allday_pack_copies_left_ev WHERE dist_id = 'A'), '5.96', 'at the new price');

  -- 2026-12-30: $50 of premium over 100 copies = $0.50 a Moment, x 2 slots. An 8-day-old read adds nothing.
  INSERT INTO public.pack_special_serials_left (collection_id, dist_id, copies_priced, base_value_usd, specials_left, premium_usd, read_at)
  VALUES ('dee28451-5d62-409e-a1ad-a83f763ac070', 'A', 100, 298, 1, 50, now() - interval '8 days');
  PERFORM public.refresh_allday_pack_copies_left_ev();
  PERFORM _assert_eq((SELECT gross_ev::text FROM public.allday_pack_copies_left_ev WHERE dist_id = 'A'), '5.96', 'an old special-serial read is not used');
  UPDATE public.pack_special_serials_left SET read_at = now();
  PERFORM public.refresh_allday_pack_copies_left_ev();
  PERFORM _assert_eq((SELECT gross_ev::text FROM public.allday_pack_copies_left_ev WHERE dist_id = 'A'), '6.96', 'special serials still in the packs are added per Moment pulled');

  UPDATE public.pack_drop_pool SET pool_source = 'gql' WHERE dist_id = 'A';
  v := public.refresh_allday_pack_copies_left_ev();
  PERFORM _assert_eq(v->>'retired', '1', 'a pool back on circulation retires its row');
  PERFORM _assert_eq((SELECT best_gross_ev || '|' || ev_method FROM public.v_allday_pack_ev_corrected WHERE dist_id = 'A'), '100|circulation_weighted', 'and the old estimate shows again');
  PERFORM _assert_eq((SELECT count(*)::text FROM public.pipeline_runs_stub WHERE pipeline = 'allday-pack-copies-left-ev' AND ok), '6', 'every run is logged');
END $$;

-- 2026-12-30: an estimate 3x off what 30+ opened packs paid is withheld; copies left never is.
INSERT INTO public.mv_allday_pack_ev_corrected
SELECT d, d, 100, 2, 2, 4, 4, 3, 75, 50, 100, NULL, false, 100, 96, 25, true, 'circulation_weighted', 200, 0.5, 0, 10, false
  FROM unnest(ARRAY['HIGH', 'LOW', 'NEAR', 'FEW', 'CL', 'NOPAID']) d;
INSERT INTO public.pack_observed_values
SELECT 'dee28451-5d62-409e-a1ad-a83f763ac070', d, n, paid FROM (VALUES ('HIGH', 30, 33.33), ('LOW', 200, 300), ('NEAR', 500, 34), ('FEW', 29, 1),
  ('CL', 500, 1), ('NOPAID', 500, NULL)) v(d, n, paid);
INSERT INTO public.pack_observed_values VALUES ('95f28a17-224a-4025-96ad-adf8a4c63bfd', 'NEAR', 500, 1);  -- another collection's drop of the same number
INSERT INTO public.allday_pack_copies_left_ev VALUES ('CL', 60, 1, 1, 100, 0, now(), now());
SELECT _assert_eq((SELECT string_agg(dist_id || ':' || ev_method || ':' || COALESCE(best_gross_ev::text, 'null'), ' ' ORDER BY dist_id)
                     FROM public.v_allday_pack_ev_corrected WHERE dist_id IN ('HIGH', 'LOW', 'NEAR', 'FEW', 'CL', 'NOPAID')),
  'CL:copies_left:60 FEW:circulation_weighted:100 HIGH:withheld:null LOW:withheld:null NEAR:circulation_weighted:100 NOPAID:circulation_weighted:100',
  'withheld at 3x either way on 30+ opens; kept under 3x, on fewer opens, on no value, and always for copies left');
SELECT _assert((SELECT best_net_ev IS NULL AND best_value_ratio IS NULL AND is_positive_ev IS NULL AND corrected_to_modeled_ratio IS NULL
                  FROM public.v_allday_pack_ev_corrected WHERE dist_id = 'HIGH'), 'nothing derived from a withheld EV survives it');
SELECT _assert_eq((SELECT concat_ws('|', best_net_ev, best_value_ratio, is_positive_ev, corrected_to_modeled_ratio) FROM public.v_allday_pack_ev_corrected WHERE dist_id = 'NEAR'),
  '96|25|t|0.5', 'a kept estimate is untouched');

ROLLBACK;
