-- audit_20261201_split_resolved_subeditions_drives_from_recent_resolutions
-- 2026-12-01 (~3:02 PM PT; Trevor: "Keep going"). The daily drain's split step
-- (remap_topshot_split_resolved_subeditions, step 4 of /api/admin/drain-conflated-subeditions) died at its
-- 110 s statement_timeout on 12-01 12:30 PM PT (extra.split_truncated), so the backstop that moves resolved
-- parallels' sales / binder rows / moments off the Standard edition did nothing. Cause: the candidate
-- query walks every resolved parallel (374,910 rows) and probes wallet_moments_cache, moments and sales
-- for each, until it finds p_limit still-base-keyed rows — and almost none remain, so it walks them all.
-- Fix: drive only from rows resolved in the last 14 days (resolved_at is set on every resolved row:
-- 0 of 374,910 with subedition_id > 0 lack it). Measured before writing: 98 binder rows waiting (all
-- resolved 12-01); 0 of an 18,209-row sample of older resolved rows still base-keyed in sales/moments.
-- EXPLAIN ANALYZE with a 3-day window: 2.6 s (was > 110 s). Signature, grants and every other line are
-- unchanged (re-read live prosrc 12-01 ~3:01 PM PT and diffed against the test's verbatim copy).
-- Pin: supabase/tests/remap_topshot_split_resolved_subeditions.sql (adds: a parallel resolved 20 days ago
-- and still base-keyed is NOT swept — the window is the contract).
-- anon-exec: unchanged — CREATE OR REPLACE keeps the existing ACL (postgres, service_role) (remap_topshot_split_resolved_subeditions).
-- Revert: re-apply the body in 20260828231031_audit_20260828_r55_conflated_step_timeouts_beat_the_gateway.sql.

SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public.remap_topshot_split_resolved_subeditions(p_limit integer DEFAULT 8000)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '110s'
AS $function$
DECLARE
  v_ts uuid := '95f28a17-224a-4025-96ad-adf8a4c63bfd';
  v_sales int := 0; v_wmc int := 0; v_moments int := 0; v_skipped int := 0;
BEGIN
  DROP TABLE IF EXISTS _split;
  CREATE TEMP TABLE _split ON COMMIT DROP AS
  SELECT sub.nft_id, sub.base_external_id AS base, se.external_id AS sub_ext,
         be.id AS base_ed_id, se.id AS sub_ed_id
  FROM topshot_moment_subeditions sub
  JOIN editions be ON be.collection_id = v_ts AND be.external_id = sub.base_external_id
  JOIN editions se ON se.collection_id = v_ts AND se.external_id = sub.base_external_id || '::' || sub.subedition_id
  WHERE sub.subedition_id > 0 AND sub.base_external_id ~ '^[0-9]+:[0-9]+$'
    -- 2026-12-01: bound the DRIVING side to rows resolved in the last 14 days. Unbounded, the
    -- candidate scan probed three EXISTS per row over all ~375k resolved parallels and hit the
    -- 110 s statement_timeout (drain 12-01 12:30 PM PT: split + realign truncated) — so the
    -- backstop moved nothing. Measured 12-01: 14-day-old-and-older rows still base-keyed in
    -- sales / moments = 0 of an 18,209-row sample, in wmc = 0; a 3-day window plans in 2.6 s.
    AND sub.resolved_at >= now() - interval '14 days'
    -- Bind the LIMIT to rows with real work: still base-keyed somewhere.
    -- Without this the LIMIT samples an arbitrary slice of a 673k-row table that
    -- is ~99% already-split, and the drain is structurally blind to the backlog.
    AND (
      EXISTS (SELECT 1 FROM wallet_moments_cache w
               WHERE w.moment_id::text = sub.nft_id AND w.collection_id = v_ts
                 AND w.edition_key = sub.base_external_id)
      OR EXISTS (SELECT 1 FROM moments m
                  WHERE m.nft_id = sub.nft_id AND m.collection_id = v_ts
                    AND m.edition_id = be.id)
      OR EXISTS (SELECT 1 FROM sales s
                  WHERE s.nft_id = sub.nft_id AND s.collection_id = v_ts
                    AND s.edition_id = be.id)
    )
  LIMIT greatest(1, p_limit);

  -- Conflation knots: a base moment whose target ::N already holds that serial
  -- under a DIFFERENT nft. Skip these across all three tables (left on base).
  DROP TABLE IF EXISTS _split_collide;
  CREATE TEMP TABLE _split_collide ON COMMIT DROP AS
  SELECT DISTINCT x.nft_id
  FROM _split x
  JOIN moments m  ON m.nft_id = x.nft_id AND m.collection_id = v_ts AND m.edition_id = x.base_ed_id
  JOIN moments m2 ON m2.edition_id = x.sub_ed_id AND m2.serial_number = m.serial_number AND m2.nft_id <> m.nft_id;
  GET DIAGNOSTICS v_skipped = ROW_COUNT;

  -- SALES
  INSERT INTO audit_20260704_subedition_split_remap (src, nft_id, old_edition, new_edition, row_ref)
  SELECT 'sales', s.nft_id, x.base, x.sub_ext, s.id::text
  FROM sales s JOIN _split x ON x.nft_id = s.nft_id
  WHERE s.collection_id = v_ts AND s.edition_id = x.base_ed_id
    AND NOT EXISTS (SELECT 1 FROM _split_collide c WHERE c.nft_id = s.nft_id);
  UPDATE sales s SET edition_id = x.sub_ed_id
  FROM _split x WHERE s.nft_id = x.nft_id AND s.collection_id = v_ts AND s.edition_id = x.base_ed_id
    AND NOT EXISTS (SELECT 1 FROM _split_collide c WHERE c.nft_id = s.nft_id);
  GET DIAGNOSTICS v_sales = ROW_COUNT;

  -- WMC
  INSERT INTO audit_20260704_subedition_split_remap (src, nft_id, old_edition, new_edition, row_ref)
  SELECT 'wmc', w.moment_id::text, x.base, x.sub_ext, w.wallet_address
  FROM wallet_moments_cache w JOIN _split x ON x.nft_id = w.moment_id::text
  WHERE w.collection_id = v_ts AND w.edition_key = x.base
    AND NOT EXISTS (SELECT 1 FROM _split_collide c WHERE c.nft_id = w.moment_id::text);
  UPDATE wallet_moments_cache w SET edition_key = x.sub_ext
  FROM _split x WHERE w.moment_id::text = x.nft_id AND w.collection_id = v_ts AND w.edition_key = x.base
    AND NOT EXISTS (SELECT 1 FROM _split_collide c WHERE c.nft_id = w.moment_id::text);
  GET DIAGNOSTICS v_wmc = ROW_COUNT;

  -- MOMENTS
  UPDATE moments m SET edition_id = x.sub_ed_id, updated_at = now()
  FROM _split x WHERE m.nft_id = x.nft_id AND m.collection_id = v_ts AND m.edition_id = x.base_ed_id
    AND NOT EXISTS (SELECT 1 FROM _split_collide c WHERE c.nft_id = m.nft_id);
  GET DIAGNOSTICS v_moments = ROW_COUNT;

  RETURN jsonb_build_object('sales_split', v_sales, 'wmc_split', v_wmc,
                            'moments_split', v_moments, 'collisions_skipped', v_skipped);
END
$function$;
