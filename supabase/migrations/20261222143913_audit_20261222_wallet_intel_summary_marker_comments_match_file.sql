-- 2026-12-22 · get_wallet_intel_summary: comment-only follow-up to 20261222143625. The file for that migration
-- gained two "-- solana-lower: flow-only" markers INSIDE the function body (the guard
-- new-migrations-do-not-lowercase-a-solana-wallet needs them within 8 lines of each lower()), so its body no
-- longer matched live prosrc. This re-applies that exact body so the newest file and production agree
-- byte-for-byte (target prosrc md5 642ec6ee43698d12442d82c0d972fb7c). No logic change: the statements are identical to 20261222143625.
-- solana-lower: flow-only (Top Shot only; the route 400s anything but a 0x 16-hex Flow address)
-- anon-exec: unchanged (get_wallet_intel_summary) — CREATE OR REPLACE of an existing fn, same signature; ACL preserved, re-asserted below.

DO $guard$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.get_wallet_intel_summary(text)'::regprocedure)
     <> '8786aa44db193a20da5ac2566922ba8a' THEN
    RAISE EXCEPTION 'get_wallet_intel_summary live body is not 20261222143625; re-read it before replacing';
  END IF;
END
$guard$;

CREATE OR REPLACE FUNCTION public.get_wallet_intel_summary(p_wallet text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v jsonb;
  v_hint int;
  v_prev text;
BEGIN
  -- 2026-12-22: a size hint picks the FMV join. Under ~3k Moments the per-edition index
  -- lookups are cheapest (390 Moments: 7.5k buffers, vs 13.4k with a hash join). Above it
  -- they are not: the 52,120-Moment wallet did 52,120 edition_fmv_current lookups, 208k of
  -- its 232k buffers, for 1,444 distinct editions. With nested loops off it hashes the
  -- table once: 25.6k buffers, 3.25 s -> 0.94 s. The hint only chooses a plan, never the
  -- answer. The probe counts at most 3,000 of the wallet's own rows (the same index the
  -- main read uses, so a whale's probe pages are then warm); a wallet_holdings_snapshot
  -- hint was tried first and covers too few wallets (NULL for 16k and 21k wallets).
  -- solana-lower: flow-only (Top Shot only; the route 400s anything but a 0x 16-hex Flow address)
  SELECT count(*) INTO v_hint FROM (
    SELECT 1 FROM wallet_moments_cache w
     WHERE w.wallet_address = lower(p_wallet)
       AND w.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid
     LIMIT 3000) x;
  IF COALESCE(v_hint, 0) >= 3000 THEN
    v_prev := current_setting('enable_nestloop');
    PERFORM set_config('enable_nestloop', 'off', true);
  END IF;
  -- Dynamic SQL on purpose: EXECUTE … USING plans the statement with the wallet's REAL
  -- row estimate, so an 18k-moment wallet gets hash joins (38k buffers) where the
  -- SQL-language body's generic plan gave it per-row nested loops (420k buffers).
  EXECUTE $q$
    WITH h AS (
      SELECT e.id AS edition_id, e.external_id, w.serial_number,
             COALESCE(e.player_name, '') AS player_name,
             COALESCE(e.set_name, '') AS set_name,
             e.tier::text AS tier,
             e.circulation_count, e.thumbnail_url
      FROM wallet_moments_cache w
      JOIN editions e ON e.external_id = w.edition_key AND e.collection_id = w.collection_id
      WHERE w.wallet_address = $1
        AND w.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid
    ),
    enr AS (
      SELECT h.*,
        (be.is_three_star_rookie OR be.has_rookie_mint OR be.play_tags::text ILIKE '%rookie%') AS is_rookie,
        CASE WHEN COALESCE(h.circulation_count, be.circulation_count, 0) > 0
          THEN round(100.0 * (COALESCE(be.locked,0) + COALESCE(be.burned,0))::numeric / NULLIF(COALESCE(h.circulation_count, be.circulation_count), 0)::numeric, 1)
          ELSE NULL END AS squeeze_pct,
        (h.serial_number = 1 OR h.circulation_count = 1) AS is_trophy,
        l.fmv_usd, l.confidence::text AS confidence
      FROM h
      LEFT JOIN badge_editions be ON be.external_id = h.external_id AND be.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid
      LEFT JOIN edition_fmv_current l ON l.edition_id = h.edition_id
    )
    SELECT jsonb_build_object(
      'wallet', $1,
      'ts_moments', (SELECT count(*) FROM enr),
      'ts_fmv', (SELECT round(COALESCE(sum(fmv_usd),0)::numeric, 2) FROM enr),
      'squeezed_count', (SELECT count(*) FROM enr WHERE squeeze_pct > 50),
      'rookie_count', (SELECT count(*) FROM enr WHERE is_rookie),
      'trophy_count', (SELECT count(*) FROM enr WHERE is_trophy),
      'highlights', (
        SELECT COALESCE(jsonb_agg(x), '[]'::jsonb) FROM (
          SELECT jsonb_build_object(
            'external_id', external_id, 'player_name', player_name, 'set_name', set_name,
            'tier', tier, 'serial_number', serial_number, 'circulation', circulation_count,
            'squeeze_pct', squeeze_pct, 'is_rookie', is_rookie, 'is_trophy', is_trophy,
            'fmv_usd', fmv_usd, 'confidence', confidence, 'thumbnail_url', thumbnail_url
          ) AS x
          FROM enr
          ORDER BY (COALESCE((squeeze_pct > 50)::int,0) + COALESCE(is_rookie::int,0) + COALESCE(is_trophy::int,0)) DESC,
                   squeeze_pct DESC NULLS LAST, fmv_usd DESC NULLS LAST
          LIMIT 6
        ) q
      )
    )
  -- solana-lower: flow-only (Top Shot only; unchanged from 20261002152419)
  $q$ INTO v USING lower(p_wallet);
  -- Restore it: set_config(..., true) lasts to the end of the TRANSACTION, not this call.
  IF v_prev IS NOT NULL THEN
    PERFORM set_config('enable_nestloop', v_prev, true);
  END IF;
  RETURN v;
END
$function$;

DO $mig$
DECLARE v jsonb;
BEGIN
  IF has_function_privilege('anon', 'public.get_wallet_intel_summary(text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.get_wallet_intel_summary(text)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.get_wallet_intel_summary(text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'get_wallet_intel_summary ACL changed';
  END IF;
  v := public.get_wallet_intel_summary('0xBD94CADE097E50AC');
  IF v IS NULL OR NOT (v ? 'ts_moments' AND v ? 'ts_fmv' AND v ? 'squeezed_count' AND v ? 'rookie_count' AND v ? 'trophy_count' AND v ? 'highlights' AND v ? 'wallet') THEN
    RAISE EXCEPTION 'get_wallet_intel_summary shape changed: %', left(v::text, 300);
  END IF;
  IF v->>'wallet' <> '0xbd94cade097e50ac' THEN
    RAISE EXCEPTION 'wallet is not lower-cased: %', v->>'wallet';
  END IF;
  IF (v->>'ts_moments')::int <= 0 THEN
    RAISE EXCEPTION 'control wallet read 0 Top Shot moments — the join lost its rows';
  END IF;
  -- The control wallet holds >3,000 Moments, so the plan switch fired; it must not leak past the call.
  IF current_setting('enable_nestloop') <> 'on' THEN
    RAISE EXCEPTION 'enable_nestloop leaked past get_wallet_intel_summary: %', current_setting('enable_nestloop');
  END IF;
END
$mig$;
