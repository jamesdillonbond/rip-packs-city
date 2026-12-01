-- audit_20261130_wmc_split_resolved_parallels_off_base
-- anon-exec: none — new SECURITY DEFINER fn, EXECUTE granted to service_role only (as its sibling).
--
-- 2026-11-30 (PT). Found while proving whether wallet search could read Moment metadata from
-- wallet_moments_cache instead of the chain: 1 of 150 cached Top Shot Moments sat on the STANDARD
-- edition key although the chain says it is a parallel (Trey Lyles 39398468: chain 90:3186::4,
-- cache 90:3186). Measured across the cache: 1,567 rows in 301 wallets are keyed to the Standard
-- edition while topshot_moment_subeditions records an on-chain parallel; 1,562 of them have the
-- exact base key AND an existing ::N edition, so nothing blocks the move. On those rows the binder
-- shows the Standard edition's circulation (400/400 in a sample) and, on 317/400, its price
-- (sample sum $112.70 at Standard prices vs $194.27 at the parallels' own).
--
-- The existing drain does not move them: remap_topshot_split_resolved_subeditions(1000), step 4 of
-- /api/admin/drain-conflated-subeditions, read wmc_split = 0 on every run 11-28..11-30 while
-- moments_split was 112–263. ⚠ WHY is NOT established: its candidate query already binds the LIMIT
-- to rows still base-keyed in wmc OR moments OR sales (supabase/tests/remap_topshot_split_resolved_
-- subeditions.sql property 1), so "the limit starves wmc" is a hypothesis, not a finding. That
-- function is pinned and shared across three tables; rather than change it blind, this adds a
-- wmc-only pass beside it (step 4c), driven from topshot_moment_subeditions through
-- idx_wmc_moment_collection_cover (moment_id, collection_id), so it reaches the cache rows directly
-- and its own counts say whether it does.
--
-- What it writes, per moved row: edition_key → base::N; mint_count → the parallel's circulation;
-- edition_name → the parallel's name ONLY where it still equals the Standard edition's name;
-- fmv_usd / fmv_confidence → the parallel's edition_fmv_current (NULL when it has none — the wmc
-- fmv populate lane fills NULLs). Tier is not touched (0/400 differed).
-- Skips (left on base, counted): a Moment whose target ::N edition already holds the same serial
-- under a DIFFERENT moment in the cache (a conflation knot — the sibling's own rule).
-- Every move is recorded in audit_20260704_subedition_split_remap (src='wmc_direct', row_ref =
-- wallet_address), the same table the sibling writes.
--
-- Revert (per row, from the audit table):
--   UPDATE wallet_moments_cache w SET edition_key = a.old_edition
--   FROM audit_20260704_subedition_split_remap a
--   WHERE a.src = 'wmc_direct' AND w.moment_id = a.nft_id AND w.wallet_address = a.row_ref
--     AND w.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd' AND w.edition_key = a.new_edition;
--   DROP FUNCTION public.remap_topshot_split_wmc_resolved_subeditions(integer);

CREATE OR REPLACE FUNCTION public.remap_topshot_split_wmc_resolved_subeditions(p_limit integer DEFAULT 2000)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '110s'
AS $function$
DECLARE
  v_ts uuid := '95f28a17-224a-4025-96ad-adf8a4c63bfd';
  v_moved int := 0;
  v_skipped int := 0;
  v_candidates int := 0;
BEGIN
  DROP TABLE IF EXISTS _wmc_split;
  CREATE TEMP TABLE _wmc_split ON COMMIT DROP AS
  SELECT w.wallet_address, s.nft_id, s.base_external_id AS base,
         se.external_id AS sub_ext, se.id AS sub_ed_id, se.circulation_count AS sub_circ,
         se.name AS sub_name, be.name AS base_name, w.serial_number
  FROM topshot_moment_subeditions s
  CROSS JOIN LATERAL (
    SELECT w.wallet_address, w.serial_number
    FROM wallet_moments_cache w
    WHERE w.moment_id = s.nft_id AND w.collection_id = v_ts
      AND w.edition_key = s.base_external_id
  ) w
  JOIN editions be ON be.collection_id = v_ts AND be.external_id = s.base_external_id
  JOIN editions se ON se.collection_id = v_ts AND se.external_id = s.base_external_id || '::' || s.subedition_id
  WHERE s.subedition_id > 0 AND s.base_external_id ~ '^[0-9]+:[0-9]+$'
  LIMIT greatest(1, p_limit);
  GET DIAGNOSTICS v_candidates = ROW_COUNT;

  -- Conflation knot: the target ::N already holds this serial under a different moment.
  DELETE FROM _wmc_split x
  WHERE x.serial_number IS NOT NULL AND EXISTS (
    SELECT 1 FROM wallet_moments_cache o
    WHERE o.collection_id = v_ts AND o.edition_key = x.sub_ext
      AND o.serial_number = x.serial_number AND o.moment_id <> x.nft_id);
  GET DIAGNOSTICS v_skipped = ROW_COUNT;

  INSERT INTO audit_20260704_subedition_split_remap (src, nft_id, old_edition, new_edition, row_ref)
  SELECT 'wmc_direct', x.nft_id, x.base, x.sub_ext, x.wallet_address FROM _wmc_split x;

  UPDATE wallet_moments_cache w SET
    edition_key    = x.sub_ext,
    mint_count     = COALESCE(x.sub_circ, w.mint_count),
    edition_name   = CASE WHEN w.edition_name IS NOT DISTINCT FROM x.base_name THEN x.sub_name ELSE w.edition_name END,
    fmv_usd        = efc.fmv_usd,
    fmv_confidence = efc.confidence
  FROM _wmc_split x
  LEFT JOIN edition_fmv_current efc ON efc.edition_id = x.sub_ed_id
  WHERE w.wallet_address = x.wallet_address AND w.collection_id = v_ts
    AND w.moment_id = x.nft_id AND w.edition_key = x.base;
  GET DIAGNOSTICS v_moved = ROW_COUNT;

  RETURN jsonb_build_object('wmc_candidates', v_candidates, 'wmc_moved', v_moved,
                            'wmc_knots_skipped', v_skipped);
END
$function$;

REVOKE ALL ON FUNCTION public.remap_topshot_split_wmc_resolved_subeditions(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.remap_topshot_split_wmc_resolved_subeditions(integer) TO service_role;
