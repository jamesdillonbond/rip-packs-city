-- audit_20261128_sold_pack_outcomes_unknown_open_is_not_sealed
--
-- 2026-11-28 (PT, ~6:45 PM; Claude Code cloud; Trevor: "Keep going").
--
-- WHY: get_wallet_sold_pack_outcomes computes `opened` as (rip on record OR container OR index says
-- Opened OR Top Shot index says Revealed). For a pack with NO rip and NO pack_nft_identity row (or an
-- index row whose status is 'unknown') that is NULL, and `open_status_unknown` only covers boxes and
-- cases, so the binder Sold tab printed "Not opened yet" -- a conclusion drawn from the absence of a
-- record. 11-28: 599 sold packs (490 Top Shot, 109 All Day) were in that state, two of them in
-- Trevor's first 100 Sold rows; they were queued for the identity lane the same evening
-- (20261129024358), which will resolve most of them to Sealed / Opened.
--
-- WHAT: splice (md5-asserted base, unique anchor, transform must land): `open_status_unknown` is also
-- true when `opened` IS NULL, so the cell reads "Open status unknown" (lib/packs-sold-outcomes.ts
-- checks it first). A pack the index says is Sealed still reads "Not opened yet". Nothing else changes.
--
-- REVERT: re-apply 20261127213601 on top of 20261127194434 (prosrc md5 before this splice:
--   9590e701598391b3289a3b0e64116737), or splice c_new back to c_anchor.

DO $mig$
DECLARE
  v_src text; v_new text; v_args text; v_ret text;
  c_anchor constant text := E'  ''open_status_unknown'', COALESCE(NOT a.opened AND a.opener_address IS NULL AND a.pack_type IN (''box'', ''case'')\n                                  AND a.idx_status IS DISTINCT FROM ''Sealed'', false),';
  c_new    constant text := E'  -- 11-28: no rip and no index answer (opened IS NULL) is not "not opened yet" either\n  ''open_status_unknown'', a.opened IS NULL\n                         OR COALESCE(NOT a.opened AND a.opener_address IS NULL AND a.pack_type IN (''box'', ''case'')\n                                  AND a.idx_status IS DISTINCT FROM ''Sealed'', false),';
BEGIN
  SELECT p.prosrc, pg_get_function_arguments(p.oid), pg_get_function_result(p.oid) INTO v_src, v_args, v_ret
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'get_wallet_sold_pack_outcomes';
  IF v_src IS NULL THEN
    RAISE EXCEPTION '%() not found', 'get_wallet_sold_pack_outcomes';
  END IF;
  IF md5(v_src) <> '9590e701598391b3289a3b0e64116737' THEN
    RAISE EXCEPTION 'base drifted: prosrc md5 %', md5(v_src);
  END IF;
  IF (length(v_src) - length(replace(v_src, c_anchor, ''))) / length(c_anchor) <> 1 THEN
    RAISE EXCEPTION 'anchor not unique';
  END IF;
  v_new := replace(v_src, c_anchor, c_new);
  IF position('no rip and no index answer (opened IS NULL)' in v_new) = 0 THEN
    RAISE EXCEPTION 'transform did not land';
  END IF;
  EXECUTE format(
    'CREATE OR REPLACE FUNCTION public.get_wallet_sold_pack_outcomes(%s) RETURNS %s LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''public'', ''pg_temp'' SET statement_timeout TO ''15s'' AS $f$%s$f$',
    v_args, v_ret, v_new);
END
$mig$;

REVOKE EXECUTE ON FUNCTION public.get_wallet_sold_pack_outcomes(text, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_wallet_sold_pack_outcomes(text, text[]) TO service_role;
