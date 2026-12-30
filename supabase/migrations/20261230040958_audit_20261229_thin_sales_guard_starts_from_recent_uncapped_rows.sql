-- 2026-12-29: apply_fmv_thin_sales_guard looked up the newest price of all 124k editions on every fmv-recalc tick
-- to reach the ~70 rows it had not already capped (666k blocks, 25 s cold; killed at 30 s in 10 of 62 runs a day).
-- It now starts from editions that got an uncapped > $200 row in the last 2 days (72k blocks for the whole call,
-- 4.8 s with most of it one-time disk reads). Same rows: 67 of 68, none extra; the 68th was 3 days old and is
-- re-examined when the 7-day refresh rewrites it. total_examined / skipped_already_capped now count that window.
-- Only the driving cursor changed. Applied to prod as version 20261230040958.
-- Revert: re-run the apply_fmv_thin_sales_guard block of
--   20261029154358_audit_20261029_fmv_basis_age_never_younger_than_last_sale.sql
-- anon-exec: unchanged (apply_fmv_thin_sales_guard) — CREATE OR REPLACE of an existing fn; ACL preserved, verified postgres + service_role only.
CREATE OR REPLACE FUNCTION public.apply_fmv_thin_sales_guard(p_mode text DEFAULT 'dry_run'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_thin_sales_count INT := 0;
  v_stale_count INT := 0;
  v_common_outlier_count INT := 0;
  v_skipped_already_capped INT := 0;
  v_total_examined INT := 0;
  rec RECORD;
  v_cap NUMERIC;
  v_reason TEXT;
  v_new_confidence TEXT;
  v_can_use_ask BOOLEAN;
  v_fresh_ask NUMERIC;
BEGIN
  IF p_mode NOT IN ('dry_run','live') THEN
    RAISE EXCEPTION 'p_mode must be dry_run or live, got %', p_mode;
  END IF;

  -- 2026-08-31: the cursor used to materialise the newest snapshot for EVERY edition first (a full
  -- 1.35 M-row pass over the whole partitioned history) and then keep 796 rows. Driving from editions
  -- with a LATERAL newest-snapshot lookup returns the same 796 rows (symmetric difference 0 over all
  -- 26 columns, verified live) for 168,886 buffers instead of 1,300,773.
  -- 2026-12-29: that is still one lookup for each of 124k editions (666k blocks, 25 s cold, killed at 30 s in
  -- 10 of 62 runs a day) to reach the ~70 rows not already capped. A row can only need a cap if it was written
  -- uncapped, so start from the editions that got an uncapped > $200 row in the last 2 days (~54k blocks, 1.3 s).
  -- A row left alone for 2 days has been examined on every tick since; it is re-examined when the 7-day
  -- refresh rewrites it. Proven live: 67 of the 68 uncapped rows, none extra; the 68th was 3 days old.
  FOR rec IN
    WITH cand AS MATERIALIZED (
      SELECT DISTINCT s.edition_id
      FROM fmv_snapshots s
      WHERE s.computed_at > now() - INTERVAL '2 days'
        AND s.fmv_usd > 200
        AND s.confidence::text <> 'ASK_ONLY'
        AND (s.algo_version IS NULL
             OR s.algo_version NOT IN ('thin-sales-guard-v1', 'thin-sales-guard-v2', 'thin-sales-guard-v3'))
    )
    SELECT
      fs.edition_id, fs.collection_id, fs.fmv_usd, fs.asp_usd AS wap_usd,
      fs.asp_without_outliers AS wap_without_outliers, fs.ask_proxy_fmv,
      fs.top_shot_ask, fs.flowty_ask, fs.cross_market_ask,
      fs.sales_count_7d, fs.sales_count_30d, fs.confidence,
      fs.algo_version, fs.computed_at, fs.floor_price_usd, fs.listing_count,
      fs.days_since_sale, fs.basis_days_since_sale, fs.unique_buyers_30d, fs.offer_count,
      fs.velocity_factor, fs.utility_factor, fs.loan_factor,
      e.tier, e.set_name, e.external_id, c.slug AS collection_slug
    FROM cand
    JOIN editions e ON e.id = cand.edition_id
    CROSS JOIN LATERAL (
      SELECT s.*
      FROM fmv_snapshots s
      WHERE s.edition_id = e.id
      ORDER BY s.computed_at DESC
      LIMIT 1
    ) fs
    JOIN collections c ON c.id = fs.collection_id
    WHERE fs.fmv_usd > 200
      AND fs.confidence::text <> 'ASK_ONLY'
  LOOP
    v_total_examined := v_total_examined + 1;
    IF rec.algo_version IN ('thin-sales-guard-v1', 'thin-sales-guard-v2', 'thin-sales-guard-v3') THEN
      v_skipped_already_capped := v_skipped_already_capped + 1;
      CONTINUE;
    END IF;

    v_cap := NULL;
    v_reason := NULL;
    v_new_confidence := NULL;

    SELECT b.low_ask INTO v_fresh_ask
    FROM editions e3
    JOIN badge_editions b ON b.external_id = e3.external_id AND b.collection_id = e3.collection_id
    WHERE e3.id = rec.edition_id AND b.low_ask > 0 AND b.low_ask <= 10000
    ORDER BY b.low_ask ASC
    LIMIT 1;

    IF rec.tier IN ('COMMON','FANDOM') AND rec.fmv_usd > 500 AND COALESCE(rec.sales_count_7d, 0) <= 1 THEN
      SELECT PERCENTILE_CONT(0.90) WITHIN GROUP (ORDER BY l2.fmv_usd) INTO v_cap
      FROM (
        SELECT DISTINCT ON (edition_id) edition_id, fmv_usd
        FROM fmv_snapshots fs2
        JOIN editions e2 ON e2.id = fs2.edition_id
        WHERE e2.set_name = rec.set_name AND e2.tier = rec.tier
          AND fs2.collection_id = rec.collection_id
          AND fs2.edition_id <> rec.edition_id
          AND fs2.fmv_usd IS NOT NULL AND fs2.fmv_usd > 0
        ORDER BY edition_id, computed_at DESC
      ) l2;
      IF v_cap IS NOT NULL AND v_cap < rec.fmv_usd THEN
        v_cap := GREATEST(v_cap * 5, 50);
        v_cap := LEAST(v_cap, rec.fmv_usd);
        IF v_fresh_ask IS NOT NULL AND ROUND(v_fresh_ask * 0.90, 2) >= v_cap THEN
          v_cap := NULL;
        ELSE
          v_reason := 'common_fandom_outlier';
          v_new_confidence := 'LOW';
          v_common_outlier_count := v_common_outlier_count + 1;
        END IF;
      END IF;
    END IF;

    IF v_cap IS NULL AND v_reason IS NULL AND COALESCE(rec.sales_count_7d, 0) <= 3 AND rec.wap_without_outliers IS NOT NULL THEN
      IF rec.fmv_usd > rec.wap_without_outliers * 5 THEN
        v_can_use_ask := rec.ask_proxy_fmv IS NOT NULL
                       AND rec.ask_proxy_fmv > rec.fmv_usd * 0.30
                       AND rec.ask_proxy_fmv < rec.fmv_usd;
        IF v_can_use_ask THEN
          v_cap := rec.ask_proxy_fmv * 1.5;
          v_reason := 'thin_sales_ask_capped';
        ELSE
          v_cap := rec.wap_without_outliers;
          v_reason := 'thin_sales_wap_capped';
        END IF;
        v_cap := LEAST(v_cap, rec.fmv_usd);
        v_new_confidence := 'MEDIUM';
        v_thin_sales_count := v_thin_sales_count + 1;
      END IF;
    END IF;

    IF v_cap IS NULL AND v_reason IS NULL AND COALESCE(rec.sales_count_30d, 0) = 0 AND rec.fmv_usd > 200 THEN
      IF v_fresh_ask IS NOT NULL THEN
        v_cap := ROUND(v_fresh_ask * 0.90, 2);
        v_reason := 'stale_30d_fresh_ask';
        v_new_confidence := 'ASK_ONLY';
      ELSIF rec.ask_proxy_fmv IS NOT NULL AND rec.ask_proxy_fmv > 50 THEN
        v_cap := LEAST(rec.ask_proxy_fmv * 1.5, rec.fmv_usd);
        v_reason := 'stale_30d_ask_capped';
        v_new_confidence := 'STALE';
      ELSE
        v_cap := rec.fmv_usd;
        v_reason := 'stale_30d_no_ask';
        v_new_confidence := 'STALE';
      END IF;
      v_stale_count := v_stale_count + 1;
    END IF;

    IF v_cap IS NOT NULL AND v_reason IS NOT NULL AND p_mode = 'live' THEN
      INSERT INTO fmv_snapshots (
        edition_id, collection_id, fmv_usd, floor_price_usd,
        asp_usd, asp_without_outliers, ask_proxy_fmv, confidence,
        top_shot_ask, flowty_ask, cross_market_ask,
        sales_count_7d, sales_count_30d, unique_buyers_30d, offer_count, listing_count,
        days_since_sale, basis_days_since_sale, velocity_factor, utility_factor, loan_factor,
        algo_version, computed_at
      ) VALUES (
        rec.edition_id, rec.collection_id, v_cap, rec.floor_price_usd,
        rec.wap_usd, rec.wap_without_outliers, COALESCE(v_fresh_ask, rec.ask_proxy_fmv),
        v_new_confidence::fmv_confidence,
        COALESCE(v_fresh_ask, rec.top_shot_ask), rec.flowty_ask, rec.cross_market_ask,
        rec.sales_count_7d, rec.sales_count_30d, rec.unique_buyers_30d,
        rec.offer_count, rec.listing_count,
        -- 2026-10-29: a row dated NOW states NOW's facts. days_since_sale is the edition's LAST market sale (the
        -- source row may be ultimate-v1's, which ages from its last NON-special sale); the source's own age,
        -- advanced to now, is the price's basis age.
        COALESCE((SELECT round(EXTRACT(EPOCH FROM (now() - max(m.sold_at))) / 86400)::int
                    FROM sales_market m WHERE m.edition_id = rec.edition_id AND m.price_usd > 0),
                 rec.days_since_sale + floor(EXTRACT(EPOCH FROM (now() - rec.computed_at)) / 86400)::int),
        -- never younger than the last sale (writers floor vs round their day counts; 10-29: 86 rows 1 day under);
        -- NULL stays NULL (a price with no sale-based age has no basis age).
        CASE WHEN COALESCE(rec.basis_days_since_sale, rec.days_since_sale) IS NULL THEN NULL
             ELSE GREATEST(COALESCE(rec.basis_days_since_sale, rec.days_since_sale) + floor(EXTRACT(EPOCH FROM (now() - rec.computed_at)) / 86400)::int,
                 COALESCE((SELECT round(EXTRACT(EPOCH FROM (now() - max(m.sold_at))) / 86400)::int
                    FROM sales_market m WHERE m.edition_id = rec.edition_id AND m.price_usd > 0),
                 rec.days_since_sale + floor(EXTRACT(EPOCH FROM (now() - rec.computed_at)) / 86400)::int)) END,
        rec.velocity_factor, rec.utility_factor, rec.loan_factor,
        'thin-sales-guard-v3', NOW()
      );

      INSERT INTO fmv_calibration_caps (
        edition_id, collection_id, reason, fmv_before, fmv_after,
        confidence_before, confidence_after, inputs
      ) VALUES (
        rec.edition_id, rec.collection_id, v_reason, rec.fmv_usd, v_cap,
        rec.confidence::TEXT, v_new_confidence,
        jsonb_build_object(
          'tier', rec.tier, 'set_name', rec.set_name,
          'collection_slug', rec.collection_slug,
          'wap_without_outliers', rec.wap_without_outliers,
          'ask_proxy_fmv', rec.ask_proxy_fmv,
          'fresh_ask', v_fresh_ask,
          'sales_count_7d', rec.sales_count_7d,
          'sales_count_30d', rec.sales_count_30d
        )
      )
      ON CONFLICT (edition_id, reason, applied_date) DO UPDATE
        SET applied_at = NOW(),
            fmv_before = EXCLUDED.fmv_before,
            fmv_after = EXCLUDED.fmv_after,
            confidence_before = EXCLUDED.confidence_before,
            confidence_after = EXCLUDED.confidence_after,
            inputs = EXCLUDED.inputs;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'mode', p_mode, 'ran_at', NOW(),
    'algo_version', 'thin-sales-guard-v3',
    'total_examined', v_total_examined,
    'skipped_already_capped', v_skipped_already_capped,
    'thin_sales_count', v_thin_sales_count,
    'stale_count', v_stale_count,
    'common_outlier_count', v_common_outlier_count,
    'total_caps_applied', v_thin_sales_count + v_stale_count + v_common_outlier_count
  );
END;
$function$;
