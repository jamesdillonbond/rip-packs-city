-- audit_20261214_wallet_pack_sync_sweep_stalest_first — 2026-12-14 ~5:55 PM PT (Cowork cloud, Trevor: "Yes").
--
-- THE DEFECT: sweep_saved_wallet_pack_syncs (jobid 510, hourly at :17) picked its 15 due wallets
-- ORDER BY wallet address. With 20 due at once, the same alphabetically-last wallets lost every run:
-- rigged (0xf77b…6656) ranked 18th and had not had a sealed-pack refresh since 12-12 6:17 PM PT;
-- seven saved wallets from 0xe6… to 0xff… were starved, two since 12-10.
--
-- THE FIX: same eligibility rule, but the wallets that have waited longest go first: never-synced
-- wallets, then the oldest completed_at / requested_at. DISTINCT became GROUP BY so the ORDER BY can
-- use the wait time. Nothing else changes (limit, cadence, request_wallet_pack_sync).
--
-- Revert: re-apply the function block of 20260919053000.
-- anon-exec: unchanged (sweep_saved_wallet_pack_syncs) — CREATE OR REPLACE of an existing fn; ACL preserved, verified anon=false, authenticated=false.

SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public.sweep_saved_wallet_pack_syncs(p_limit integer DEFAULT 10)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path TO 'public', 'net', 'pg_temp'
AS $function$
DECLARE
  r record;
  v_requested int := 0;
  v_candidates int := 0;
BEGIN
  FOR r IN
    SELECT lower(sw.wallet_addr) AS wallet,
           min(coalesce(s.completed_at, s.requested_at)) AS last_touch
    FROM public.saved_wallets sw
    LEFT JOIN public.pack_wallet_sync s ON s.wallet = lower(sw.wallet_addr)
    WHERE sw.wallet_addr ~ '^0x[0-9a-f]{16}$'
      AND (s.wallet IS NULL
           OR (s.completed_at IS NOT NULL AND s.completed_at < now() - interval '3 hours')
           OR (s.completed_at IS NULL AND s.requested_at < now() - interval '2 hours'))
    GROUP BY 1
    ORDER BY 2 ASC NULLS FIRST, 1
    LIMIT greatest(1, least(coalesce(p_limit, 10), 50))
  LOOP
    v_candidates := v_candidates + 1;
    IF (public.request_wallet_pack_sync(r.wallet, false)->>'reason') = 'dispatched' THEN
      v_requested := v_requested + 1;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('ok', true, 'candidates', v_candidates, 'requested', v_requested,
                            'saved_wallets', (SELECT count(DISTINCT lower(wallet_addr)) FROM public.saved_wallets WHERE wallet_addr ~ '^0x[0-9a-f]{16}$'));
END;
$function$;
