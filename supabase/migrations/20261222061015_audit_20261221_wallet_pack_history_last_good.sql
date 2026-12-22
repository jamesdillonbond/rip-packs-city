-- audit_20261221_wallet_pack_history_last_good
--
-- /dashboard/packs answered Trevor with an error during the 2026-12-21 evening IO spell: his "All" view reads ~199k
-- blocks and took 27 s against a 20 s budget. /api/wallet/pack-history now keeps the last good unfiltered first page per
-- wallet and tab here and serves it, labelled stale with its time, only when the live read is slow or fails.
-- (wallet_pack_history_cache is the 10,000+ pack wallets' precomputed copy; its refresher deletes every other wallet.)
-- Revert: revert the route, then DROP FUNCTION public.save_wallet_pack_history_last_good(text,text,text,integer,jsonb),
--         public.read_wallet_pack_history_last_good(text,text,text,integer); DROP TABLE public.wallet_pack_history_last_good;

CREATE TABLE IF NOT EXISTS public.wallet_pack_history_last_good (
  wallet text NOT NULL,
  cache_key text NOT NULL,
  result jsonb NOT NULL,
  computed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (wallet, cache_key)
);
ALTER TABLE public.wallet_pack_history_last_good ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wallet_pack_history_last_good FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.wallet_pack_history_last_good TO service_role;
COMMENT ON TABLE public.wallet_pack_history_last_good IS 'The last successful unfiltered first page of get_wallet_pack_history per wallet and tab. Served, labelled with its time, only when the live read is slow or fails (/api/wallet/pack-history, 2026-12-21).';

CREATE OR REPLACE FUNCTION public.read_wallet_pack_history_last_good(p_wallet text, p_collection_slug text, p_status text, p_limit integer)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT jsonb_build_object('result', g.result, 'computed_at', g.computed_at,
                            'age_seconds', round(extract(epoch FROM now() - g.computed_at))::int)
  FROM public.wallet_pack_history_last_good g
  WHERE g.wallet = p_wallet
    AND g.cache_key = public.wallet_pack_history_cache_key(p_collection_slug, p_status, p_limit, 0, NULL, NULL, NULL, NULL)
    AND g.computed_at > now() - interval '7 days'
$function$;

CREATE OR REPLACE FUNCTION public.save_wallet_pack_history_last_good(p_wallet text, p_collection_slug text, p_status text, p_limit integer, p_result jsonb)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  -- at most one write per wallet and tab every 5 minutes: a copy that old is as good a stand-in
  INSERT INTO public.wallet_pack_history_last_good AS g (wallet, cache_key, result, computed_at)
  SELECT p_wallet, public.wallet_pack_history_cache_key(p_collection_slug, p_status, p_limit, 0, NULL, NULL, NULL, NULL), p_result, now()
   WHERE p_result ? 'packs' AND NOT p_result ? 'error'
  ON CONFLICT (wallet, cache_key) DO UPDATE SET result = EXCLUDED.result, computed_at = EXCLUDED.computed_at
   WHERE g.computed_at < now() - interval '5 minutes'
$function$;

REVOKE ALL ON FUNCTION public.read_wallet_pack_history_last_good(text, text, text, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.save_wallet_pack_history_last_good(text, text, text, integer, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.read_wallet_pack_history_last_good(text, text, text, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.save_wallet_pack_history_last_good(text, text, text, integer, jsonb) TO service_role;
