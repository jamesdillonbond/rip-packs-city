-- audit_20261214_wallet_pack_history_cache_for_heavy_wallets — 2026-12-14 ~10:15 PM PT (Cowork cloud; Trevor "Keep going"
-- after "rigged's Opened tab cannot load -- want me to fix it next?").
--
-- WHY (measured 2026-12-14, EXPLAIN ANALYZE of get_wallet_pack_history's main statement, rigged 0xf77bf547fccf6656,
-- Top Shot Opened tab, 35,442 packs): 1.66 M buffers per read; 11 s warm, 45-50 s cold, 83-117 s through the function
-- -- against the route's 20 s budget, so his binder Opened tab could not load. The cost is per pack (tab_totals needs
-- every row enriched: identity, mints, box, pulls, held pulls), so no single index fixes it; the next-largest saved
-- wallet reads in ~6 s. Tried: hashing the wallet's wallet_moments_cache once instead of 122,700 probes -- 1.66 M ->
-- 1.16 M buffers on rigged but 27 k -> 59 k on a wallet with many Moments and few packs (not shipped).
--
-- WHAT: a cache for HEAVY wallets only (>= 10,000 opened packs: pack_rips + wallet_reconstructed_rips; today rigged).
--   1. wallet_pack_history_cache (wallet, cache_key) -> the exact get_wallet_pack_history result + computed_at.
--   2. wallet_pack_history_cache_key(...) -- the route and the refresher derive the key the same way.
--   3. read_wallet_pack_history_cache(...) -- the route reads it first (fresh = under 3 h: serve it, saying so; stale:
--      only when the live read fails).
--   4. refresh_heavy_wallet_pack_history_cache() -- pg_cron every 2 h at :23 (rpc-heavy-wallet-pack-history-cache):
--      the first page of the binder (Sealed / Opened / Sold, 25 rows, per collection the wallet opened packs in) and of
--      /dashboard/packs (All + Opened, 50 rows, every collection). Unfiltered, recent sort. Other pages, filters and
--      sorts still read live.
--
-- Revert: SELECT cron.unschedule('rpc-heavy-wallet-pack-history-cache'); DROP FUNCTION public.refresh_heavy_wallet_pack_history_cache(integer);
--         DROP FUNCTION public.read_wallet_pack_history_cache(text,text,text,integer,integer,text,text,text,text);
--         DROP FUNCTION public.wallet_pack_history_cache_key(text,text,integer,integer,text,text,text,text);
--         DROP TABLE public.wallet_pack_history_cache; and revert the route.
-- anon-exec: revoked (wallet_pack_history_cache_key) — new function; REVOKE FROM PUBLIC, anon, authenticated below.
-- anon-exec: revoked (read_wallet_pack_history_cache) — new function; REVOKE FROM PUBLIC, anon, authenticated below.
-- anon-exec: revoked (refresh_heavy_wallet_pack_history_cache) — new function; REVOKE FROM PUBLIC, anon, authenticated below.

SET LOCAL lock_timeout = '3s';

CREATE TABLE IF NOT EXISTS public.wallet_pack_history_cache (
  wallet       text        NOT NULL,
  cache_key    text        NOT NULL,
  result       jsonb       NOT NULL,
  computed_at  timestamptz NOT NULL,
  duration_ms  integer,
  PRIMARY KEY (wallet, cache_key)
);
COMMENT ON TABLE public.wallet_pack_history_cache IS
  'Precomputed get_wallet_pack_history results for heavy wallets (>= 10,000 opened packs), written by refresh_heavy_wallet_pack_history_cache (pg_cron every 2 h) and read first by /api/wallet/pack-history. See migration 20261215060000.';
ALTER TABLE public.wallet_pack_history_cache ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wallet_pack_history_cache FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.wallet_pack_history_cache TO service_role;

CREATE OR REPLACE FUNCTION public.wallet_pack_history_cache_key(
  p_collection_slug text, p_status text, p_limit integer, p_offset integer,
  p_search text, p_tier text, p_outcome text, p_sort text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT concat_ws('|',
    coalesce(nullif(lower(btrim(p_collection_slug)), ''), '*'),
    coalesce(nullif(nullif(lower(btrim(p_status)), ''), 'all'), '*'),
    coalesce(p_limit, 50)::text,
    coalesce(p_offset, 0)::text,
    coalesce(nullif(btrim(p_search), ''), ''),
    coalesce(nullif(lower(btrim(p_tier)), ''), ''),
    coalesce(nullif(nullif(lower(btrim(p_outcome)), ''), 'all'), ''),
    coalesce(nullif(nullif(lower(btrim(p_sort)), ''), 'recent'), ''))
$function$;

REVOKE EXECUTE ON FUNCTION public.wallet_pack_history_cache_key(text,text,integer,integer,text,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.wallet_pack_history_cache_key(text,text,integer,integer,text,text,text,text) TO postgres, service_role;

CREATE OR REPLACE FUNCTION public.read_wallet_pack_history_cache(
  p_wallet text, p_collection_slug text DEFAULT NULL, p_status text DEFAULT NULL, p_limit integer DEFAULT 50,
  p_offset integer DEFAULT 0, p_search text DEFAULT NULL, p_tier text DEFAULT NULL, p_outcome text DEFAULT NULL,
  p_sort text DEFAULT NULL)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT jsonb_build_object('result', c.result, 'computed_at', c.computed_at,
                            'age_seconds', round(extract(epoch FROM now() - c.computed_at))::int)
  FROM public.wallet_pack_history_cache c
  WHERE c.wallet = lower(btrim(coalesce(p_wallet, '')))
    AND c.cache_key = public.wallet_pack_history_cache_key(p_collection_slug, p_status, p_limit, p_offset,
                                                            p_search, p_tier, p_outcome, p_sort)
$function$;

REVOKE EXECUTE ON FUNCTION public.read_wallet_pack_history_cache(text,text,text,integer,integer,text,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.read_wallet_pack_history_cache(text,text,text,integer,integer,text,text,text,text) TO postgres, service_role;

CREATE OR REPLACE FUNCTION public.refresh_heavy_wallet_pack_history_cache(p_min_packs integer DEFAULT 10000)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_started timestamptz := clock_timestamp();
  w record;
  k record;
  v_t0 timestamptz;
  v_res jsonb;
  v_wallets int := 0;
  v_written int := 0;
  v_failed int := 0;
  v_first_error text;
  v_slowest_ms int := 0;
  v_heavy text[] := '{}';
BEGIN
  FOR w IN
    SELECT s.wallet
    FROM (SELECT DISTINCT lower(btrim(wallet_addr)) AS wallet FROM public.saved_wallets
           WHERE lower(btrim(wallet_addr)) ~ '^0x[0-9a-f]{16}$') s
    WHERE (SELECT count(*) FROM public.pack_rips r WHERE r.opener_address = s.wallet)
        + (SELECT count(*) FROM public.wallet_reconstructed_rips rr WHERE rr.wallet = s.wallet) >= p_min_packs
    ORDER BY 1
  LOOP
    v_wallets := v_wallets + 1;
    v_heavy := v_heavy || w.wallet;
    FOR k IN
      -- the binder (WalletPacksView): Sealed / Opened / Sold, 25 rows, per collection the wallet opened packs in
      SELECT c.slug AS coll, st.status, 25 AS lim
      FROM (SELECT DISTINCT r.collection_id FROM public.pack_rips r WHERE r.opener_address = w.wallet
            UNION SELECT DISTINCT rr.collection_id FROM public.wallet_reconstructed_rips rr WHERE rr.wallet = w.wallet) x
      JOIN public.collections c ON c.id = x.collection_id
      CROSS JOIN (VALUES ('held'), ('ripped'), ('sold_any')) st(status)
      UNION ALL
      -- /dashboard/packs: All and Opened, 50 rows, every collection
      SELECT NULL, NULL, 50
      UNION ALL
      SELECT NULL, 'ripped', 50
    LOOP
      BEGIN
        v_t0 := clock_timestamp();
        v_res := public.get_wallet_pack_history(w.wallet, k.coll, k.status, k.lim, 0);
        IF v_res ? 'error' THEN
          RAISE EXCEPTION 'get_wallet_pack_history: %', v_res->>'error';
        END IF;
        INSERT INTO public.wallet_pack_history_cache (wallet, cache_key, result, computed_at, duration_ms)
        VALUES (w.wallet, public.wallet_pack_history_cache_key(k.coll, k.status, k.lim, 0, NULL, NULL, NULL, NULL),
                v_res, clock_timestamp(), (extract(epoch FROM clock_timestamp() - v_t0) * 1000)::int)
        ON CONFLICT (wallet, cache_key) DO UPDATE
          SET result = EXCLUDED.result, computed_at = EXCLUDED.computed_at, duration_ms = EXCLUDED.duration_ms;
        v_written := v_written + 1;
        v_slowest_ms := GREATEST(v_slowest_ms, (extract(epoch FROM clock_timestamp() - v_t0) * 1000)::int);
      EXCEPTION WHEN OTHERS THEN
        v_failed := v_failed + 1;
        v_first_error := coalesce(v_first_error, w.wallet || ' ' || coalesce(k.coll, '*') || '/' || coalesce(k.status, '*') || ': ' || left(SQLERRM, 200));
      END;
    END LOOP;
  END LOOP;

  -- a wallet that is no longer heavy (or no longer saved) keeps no cache. A heavy wallet keeps its older rows: a key
  -- that failed this run still serves its last good result (labelled with its age) when the live read fails.
  DELETE FROM public.wallet_pack_history_cache WHERE NOT (wallet = ANY (v_heavy));

  INSERT INTO public.pipeline_runs (pipeline, started_at, finished_at, ok, rows_written, error, extra)
  VALUES ('heavy-wallet-pack-history-cache', v_started, clock_timestamp(), v_failed = 0, v_written, v_first_error,
          jsonb_build_object('wallets', v_wallets, 'written', v_written, 'failed', v_failed,
                             'slowest_ms', v_slowest_ms, 'min_packs', p_min_packs));

  RETURN jsonb_build_object('ok', v_failed = 0, 'wallets', v_wallets, 'written', v_written, 'failed', v_failed,
                            'slowest_ms', v_slowest_ms, 'first_error', v_first_error);
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.refresh_heavy_wallet_pack_history_cache(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_heavy_wallet_pack_history_cache(integer) TO postgres, service_role;

SELECT cron.schedule('rpc-heavy-wallet-pack-history-cache', '23 */2 * * *',
                     $$SET statement_timeout = '1200s'; SELECT public.refresh_heavy_wallet_pack_history_cache();$$);
