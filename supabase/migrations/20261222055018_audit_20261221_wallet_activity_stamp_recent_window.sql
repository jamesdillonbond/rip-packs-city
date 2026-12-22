-- audit_20261221_wallet_activity_stamp_recent_window
--
-- All-time counts took 11.8 s cold on the largest wallet (past the function's own 5 s limit). Sources indexed by event
-- time now count 30 days: 1.1 s there, 0.1 s on Trevor's wallet, disk busy.
-- anon-exec: unchanged (get_wallet_activity_stamp) — CREATE OR REPLACE of an existing fn; ACL preserved, verified has_function_privilege anon=false 2026-12-21.
-- Revert: re-apply the body in 20261222054843.

CREATE OR REPLACE FUNCTION public.get_wallet_activity_stamp(p_wallet text)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET statement_timeout TO '5s'
AS $function$
  -- How many rows each wallet-history source holds for this wallet, joined into one opaque string. A new sale, buy or
  -- open changes it; the caller only compares it with the last one it saw. Index-only counts, never the lists.
  -- Sources indexed by event time count the last 30 days only (a 26,000-pack wallet: all-time counts took 11.8 s cold);
  -- an event ageing out costs one extra re-read. The marketplace tables are indexed by LISTING time, so they count all.
  SELECT concat_ws('.',
    -- solana-lower: flow-only (superseded by 20261222060020, which keeps a base58 key as given)
    (SELECT count(*) FROM public.pack_purchases p WHERE p.buyer_address = lower(p_wallet) AND p.sealed_at > now() - interval '30 days'),
    (SELECT count(*) FROM public.pack_purchases p WHERE p.seller_address = lower(p_wallet) AND p.sealed_at > now() - interval '30 days'),
    (SELECT count(*) FROM public.topshot_pack_sales_history h WHERE h.storefront_address = lower(p_wallet) AND h.purchased),
    (SELECT count(*) FROM public.topshot_pack_sales_history h WHERE h.buyer_address = lower(p_wallet) AND h.purchased),
    (SELECT count(*) FROM public.allday_pack_sales_history h WHERE h.storefront_address = lower(p_wallet) AND h.purchased),
    (SELECT count(*) FROM public.allday_pack_sales_history h WHERE h.buyer_address = lower(p_wallet) AND h.purchased),
    -- solana-lower: flow-only (superseded by 20261222060020, which keeps a base58 key as given)
    (SELECT count(*) FROM public.pack_rips r WHERE r.opener_address = lower(p_wallet) AND r.sealed_at > now() - interval '30 days'),
    (SELECT count(*) FROM public.golazos_pack_opens o WHERE o.opener_address = lower(p_wallet) AND o.opened_at > now() - interval '30 days'),
    (SELECT count(*) FROM public.pinnacle_pack_opens o WHERE o.opener_address = lower(p_wallet) AND o.opened_at > now() - interval '30 days'),
    (SELECT count(*) FROM public.sales s WHERE s.seller_address = lower(p_wallet) AND s.sold_at > now() - interval '30 days'),
    (SELECT count(*) FROM public.moment_acquisitions a WHERE a.wallet = lower(p_wallet)
        AND a.acquisition_method IN ('marketplace','gift','challenge_reward','loan_default')))
$function$;
