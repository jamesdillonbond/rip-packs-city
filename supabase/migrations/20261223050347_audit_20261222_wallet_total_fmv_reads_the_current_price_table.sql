-- audit_20261222_wallet_total_fmv_reads_the_current_price_table
--
-- The Collection tab's total read the price history once per moment (46,363 blocks a call over 45,804 calls). It now reads
-- edition_fmv_current, which get_wallet_summary already uses for the tiles beside it, so the two agree. That table is
-- refreshed hourly, so a price can lag the newest snapshot by up to an hour (0 lagging when checked).
-- Function blocks: 122,817 -> 25,127, 135,323 -> 110,354, All Day 40,993 -> 33,216, all collections 150,639 -> 30,727.
-- Proven before applying: old = new in one statement on 64 of 64 wallet / collection pairs.
-- !! SECURITY INVOKER, and anon / authenticated cannot SELECT edition_fmv_current: a direct client call now errors, as
--    get_wallet_summary's does. The one caller is /api/collection-moments (service role); no anon call on record.
-- Applied as replace() on the live prosrc, md5 asserted before; this file is the literal body.
-- anon-exec: unchanged (get_wallet_total_fmv) — CREATE OR REPLACE of an existing fn; ACL preserved.
-- Revert: re-apply get_wallet_total_fmv from 20260830025740.

SET LOCAL lock_timeout = '3s';

DO $assert$ BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.get_wallet_total_fmv(text,uuid)'::regprocedure)
     NOT IN ('dac80ca7cb7e0947b5c8364173eb1d9f', '0326e725cab548244c82cca06629961d') THEN
    RAISE EXCEPTION 'get_wallet_total_fmv drifted -- re-read the live body before replacing';
  END IF;
END $assert$;

CREATE OR REPLACE FUNCTION public.get_wallet_total_fmv(p_wallet text, p_collection_id uuid DEFAULT NULL::uuid)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE
 SET statement_timeout TO '30s'
 SET search_path TO 'public', 'pg_temp'
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
BEGIN
  RETURN (
  SELECT COALESCE(SUM(COALESCE(lf.fmv_usd, sf.fmv_usd, wmc.fmv_usd)), 0)
  FROM wallet_moments_cache wmc
  LEFT JOIN editions e ON e.external_id = wmc.edition_key AND e.collection_id = wmc.collection_id
  -- 2026-12-22: the latest price comes from edition_fmv_current, as in get_wallet_summary beside it on the page,
  -- not from the price history once per moment (122,817 -> 25,127 blocks on a 16,000-moment wallet).
  LEFT JOIN edition_fmv_current lf ON lf.edition_id = e.id
  LEFT JOIN LATERAL (
    SELECT lf2.fmv_usd
    FROM editions uuid_ed
    JOIN LATERAL (
      SELECT fs.fmv_usd
      FROM fmv_snapshots fs
      WHERE fs.edition_id = uuid_ed.id
      ORDER BY fs.computed_at DESC
      LIMIT 1
    ) lf2 ON true
    WHERE lf.edition_id IS NULL
      AND e.external_id ~ '^\d+:\d+$'
      AND uuid_ed.name = e.name
      AND uuid_ed.series = e.series
      AND uuid_ed.id != e.id
    ORDER BY lf2.fmv_usd DESC NULLS LAST
    LIMIT 1
  ) sf ON true
  WHERE wmc.wallet_address = p_wallet
    AND (p_collection_id IS NULL OR wmc.collection_id = p_collection_id)
  );
END;
$function$;
