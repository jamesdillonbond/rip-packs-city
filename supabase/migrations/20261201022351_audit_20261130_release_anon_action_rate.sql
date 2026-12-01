-- 2026-11-30 · release_anon_action_rate: give back a per-key anon-rate slot whose action FAILED upstream.
--
-- /api/wallet-search dispatches the All Day wallet walk at most once per wallet per 24 h
-- (bucket 'allday_backfill:wallet'). The dispatch is fire-and-forget, so a walk that failed for a
-- reason that is not the wallet's (the Atlas custody read answering 403 — ~25 % of its calls on
-- 11-30) still spent that wallet's slot, and a signed-out reader of an all-locked wallet then saw an
-- empty binder for up to a day. The walk route now calls this when its run ended as
-- empty_scan_custody_unread, so the next look-up can dispatch again. The GLOBAL cap is untouched,
-- so the total walk rate stays bounded.
--
-- Deletes the (bucket, key) counter row; returns whether one existed. p_key is the HASHED key, as
-- bump_anon_action_rate stores it (lib/abuse/anon-rate.ts hashKey).
--
-- anon-exec: release_anon_action_rate -- revoked below (REVOKE FROM PUBLIC, anon, authenticated; GRANT service_role, postgres).
--
-- REVERT: DROP FUNCTION public.release_anon_action_rate(text, text);

CREATE OR REPLACE FUNCTION public.release_anon_action_rate(p_bucket text, p_key text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_n int;
BEGIN
  IF p_bucket IS NULL OR p_key IS NULL OR length(p_bucket) = 0 OR length(p_key) = 0
     OR length(p_bucket) > 64 OR length(p_key) > 128 OR p_key = '*' THEN
    RAISE EXCEPTION 'release_anon_action_rate: bad arguments';
  END IF;
  DELETE FROM public.anon_action_rate WHERE bucket = p_bucket AND key = p_key;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n > 0;
END;
$function$;

REVOKE ALL ON FUNCTION public.release_anon_action_rate(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_anon_action_rate(text, text) TO service_role, postgres;
