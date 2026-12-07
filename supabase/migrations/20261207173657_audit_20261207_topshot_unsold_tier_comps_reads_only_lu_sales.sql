-- audit_20261207_topshot_unsold_tier_comps_reads_only_lu_sales
--
-- pg_cron job 943 (`rpc-topshot-unsold-tier-comps`, `41 1,7,13,19 * * *` UTC, postgres ~120 s
-- budget) timed out on its 5:41 PM PT tick on 12-03 and 12-05 and ran 114 s on 12-06, while the
-- other ticks took 21–43 s (inbox 2026-12-06T0410Z; night handoff 12-07 item 6).
--
-- The tick is not the cause. Measured 12-07 ~9:55 AM PT in a quiet window (EXPLAIN ANALYZE
-- BUFFERS on the read alone): the `s` CTE scanned EVERY Top Shot sale in 180 days through
-- sales_2026_collection_id_sold_at_idx (529,552 rows, 383,291 buffers, 46,064 from disk, 33 s of
-- IO wait, 17.6 s) and only then hash-joined the 2,106 LEGENDARY/ULTIMATE editions to keep 5,280
-- sales. In the busy evening minute the same read crosses 120 s.
--
-- Fix: add `m.edition_id = ANY (ARRAY(<the L/U edition ids>))`, the same predicate the join
-- already enforces, so the planner reads sales_2026_edition_id_sold_at_idx per edition:
-- 44,459 buffers (1,647 from disk), 1.0 s. Equivalence, live 12-07 ~9:58 AM PT: the old and the
-- new comps output (tier, set_name, est, n) are 63 = 63 rows, EXCEPT ALL 0 / 0 both ways, and
-- the live table holds 63 rows. The added predicate is implied by the join + WHERE on `e`, so it
-- cannot remove a row the old body kept.
--
-- Everything else is byte-identical to 20261127184251 (run record, write-then-delete, error
-- re-raise). anon-exec: intentional — CREATE OR REPLACE of an existing signature keeps its live
-- ACL (service_role only; 20261127184110) (refresh_topshot_unsold_tier_comps)
--
-- REVERT: re-apply the function body from 20261127184251.

CREATE OR REPLACE FUNCTION public.refresh_topshot_unsold_tier_comps()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_written int := 0;
  v_deleted int := 0;
  v_err text;
  v_rec_err text;
BEGIN
  BEGIN
    WITH s AS (
      SELECT e.id, e.tier::text AS tier, e.set_name, m.price_usd, m.sold_at
        FROM public.editions e
        JOIN public.sales_market m ON m.edition_id = e.id
       WHERE e.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
         AND e.tier IN ('LEGENDARY', 'ULTIMATE')
         AND m.collection_id = e.collection_id
         AND m.price_usd > 0
         AND m.sold_at > now() - interval '180 days'
         -- 2026-12-07: read only the L/U editions' sales (per-edition index), not all 530k Top Shot sales
         AND m.edition_id = ANY (ARRAY(
               SELECT e0.id FROM public.editions e0
                WHERE e0.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
                  AND e0.tier IN ('LEGENDARY', 'ULTIMATE')))
    ), tf AS (
      SELECT DISTINCT ON (id) tier, price_usd FROM s ORDER BY id, sold_at
    ), comps AS (
      SELECT tier, ''::text AS set_name, percentile_cont(0.5) WITHIN GROUP (ORDER BY price_usd)::numeric AS est, count(*)::int AS n
        FROM tf GROUP BY tier
      UNION ALL
      SELECT tier, set_name, percentile_cont(0.5) WITHIN GROUP (ORDER BY price_usd)::numeric, count(DISTINCT id)::int
        FROM s WHERE set_name IS NOT NULL GROUP BY tier, set_name
    )
    INSERT INTO public.topshot_unsold_tier_comps (tier, set_name, est_usd, n_editions, computed_at)
    SELECT tier, set_name, round(est, 2), n, v_now FROM comps WHERE est > 0
    ON CONFLICT (tier, set_name) DO UPDATE
      SET est_usd = EXCLUDED.est_usd, n_editions = EXCLUDED.n_editions, computed_at = EXCLUDED.computed_at;
    GET DIAGNOSTICS v_written = ROW_COUNT;

    -- write first, then retire only what this run did not write
    IF v_written > 0 THEN
      DELETE FROM public.topshot_unsold_tier_comps WHERE computed_at < v_now;
      GET DIAGNOSTICS v_deleted = ROW_COUNT;
    END IF;
  -- a statement_timeout kill (57014) is not in OTHERS; name it so the run record below still sees it. The tail is
  -- one bounded INSERT, and the error is re-raised after it.
  EXCEPTION WHEN query_canceled OR others THEN
    v_err := SQLERRM;
  END;

  BEGIN
    INSERT INTO public.pipeline_runs (pipeline, collection_slug, started_at, finished_at, rows_found, rows_written, ok, error, extra)
    VALUES ('topshot-unsold-tier-comps', 'nba_top_shot', v_now, clock_timestamp(), v_written, v_written,
            v_err IS NULL AND v_written > 0, COALESCE(v_err, CASE WHEN v_written = 0 THEN 'no tier/set rows computed' END),
            jsonb_build_object('deleted', v_deleted));
  -- when-others-timeout-blind: intentional — the run record must not fail the refresh it records; a failed record is
  -- still reported, in the returned jsonb, so a caller reading it can tell.
  EXCEPTION WHEN OTHERS THEN
    v_rec_err := SQLERRM;
  END;

  IF v_err IS NOT NULL THEN
    RAISE EXCEPTION 'refresh_topshot_unsold_tier_comps: %', v_err;
  END IF;
  RETURN jsonb_build_object('ok', v_written > 0, 'written', v_written, 'deleted', v_deleted, 'run_record_error', v_rec_err);
END
$function$;
REVOKE ALL ON FUNCTION public.refresh_topshot_unsold_tier_comps() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_topshot_unsold_tier_comps() TO service_role;
