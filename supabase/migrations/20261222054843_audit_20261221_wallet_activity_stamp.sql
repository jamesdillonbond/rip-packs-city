-- audit_20261221_wallet_activity_stamp
--
-- The quiet refresh (lib/hooks/use-quiet-refresh.ts) re-read the whole pack list every 2 minutes: ~72k blocks on Trevor's
-- wallet, and a 503 at 20 s during the 2026-12-21 evening IO spell. It now asks this first and re-reads only on a change.
-- Superseded minutes later by 20261222055018 (30-day window).
-- Revert: DROP FUNCTION public.get_wallet_activity_stamp(text); (after reverting the hook + the two routes' probe=1)

CREATE OR REPLACE FUNCTION public.get_wallet_activity_stamp(p_wallet text)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET statement_timeout TO '5s'
AS $function$
  -- How many rows each wallet-history source holds for this wallet, joined into one opaque string. A new sale, buy or
  -- open changes it; the caller only compares it with the last one it saw. Index-only counts, never the lists.
  SELECT concat_ws('.',
    -- solana-lower: flow-only (superseded by 20261222060020, which keeps a base58 key as given)
    (SELECT count(*) FROM public.pack_purchases p WHERE p.buyer_address = lower(p_wallet)),
    (SELECT count(*) FROM public.pack_purchases p WHERE p.seller_address = lower(p_wallet)),
    (SELECT count(*) FROM public.topshot_pack_sales_history h WHERE h.storefront_address = lower(p_wallet) AND h.purchased),
    (SELECT count(*) FROM public.topshot_pack_sales_history h WHERE h.buyer_address = lower(p_wallet) AND h.purchased),
    (SELECT count(*) FROM public.allday_pack_sales_history h WHERE h.storefront_address = lower(p_wallet) AND h.purchased),
    (SELECT count(*) FROM public.allday_pack_sales_history h WHERE h.buyer_address = lower(p_wallet) AND h.purchased),
    -- solana-lower: flow-only (superseded by 20261222060020, which keeps a base58 key as given)
    (SELECT count(*) FROM public.pack_rips r WHERE r.opener_address = lower(p_wallet)),
    (SELECT count(*) FROM public.golazos_pack_opens o WHERE o.opener_address = lower(p_wallet)),
    (SELECT count(*) FROM public.pinnacle_pack_opens o WHERE o.opener_address = lower(p_wallet)),
    (SELECT count(*) FROM public.sales s WHERE s.seller_address = lower(p_wallet)),
    (SELECT count(*) FROM public.moment_acquisitions a WHERE a.wallet = lower(p_wallet)
        AND a.acquisition_method IN ('marketplace','gift','challenge_reward','loan_default')))
$function$;

COMMENT ON FUNCTION public.get_wallet_activity_stamp(text) IS 'Cheap "has this wallet''s pack / transaction history changed?" probe for the quiet refresh (2026-12-21). Opaque: compare for equality only.';
REVOKE ALL ON FUNCTION public.get_wallet_activity_stamp(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_wallet_activity_stamp(text) TO service_role;
