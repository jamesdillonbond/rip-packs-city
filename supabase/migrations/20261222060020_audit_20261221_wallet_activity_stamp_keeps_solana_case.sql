-- audit_20261221_wallet_activity_stamp_keeps_solana_case
--
-- lower() on every address made a Candy (base58, case-sensitive) wallet match nothing; CI's solana-lower guard caught it.
-- anon-exec: unchanged (get_wallet_activity_stamp) — CREATE OR REPLACE of an existing fn; ACL preserved, verified has_function_privilege anon=false 2026-12-21.
-- Revert: re-apply the body in 20261222055018.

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
  WITH me AS MATERIALIZED (
    -- Flow addresses fold to lower case; a base58 (Solana) key is case-sensitive and is kept as given
    SELECT CASE WHEN p_wallet ~* '^0x' THEN lower(p_wallet) ELSE p_wallet END AS w
  )
  SELECT concat_ws('.',
    (SELECT count(*) FROM public.pack_purchases p WHERE p.buyer_address = (SELECT w FROM me) AND p.sealed_at > now() - interval '30 days'),
    (SELECT count(*) FROM public.pack_purchases p WHERE p.seller_address = (SELECT w FROM me) AND p.sealed_at > now() - interval '30 days'),
    (SELECT count(*) FROM public.topshot_pack_sales_history h WHERE h.storefront_address = (SELECT w FROM me) AND h.purchased),
    (SELECT count(*) FROM public.topshot_pack_sales_history h WHERE h.buyer_address = (SELECT w FROM me) AND h.purchased),
    (SELECT count(*) FROM public.allday_pack_sales_history h WHERE h.storefront_address = (SELECT w FROM me) AND h.purchased),
    (SELECT count(*) FROM public.allday_pack_sales_history h WHERE h.buyer_address = (SELECT w FROM me) AND h.purchased),
    (SELECT count(*) FROM public.pack_rips r WHERE r.opener_address = (SELECT w FROM me) AND r.sealed_at > now() - interval '30 days'),
    (SELECT count(*) FROM public.golazos_pack_opens o WHERE o.opener_address = (SELECT w FROM me) AND o.opened_at > now() - interval '30 days'),
    (SELECT count(*) FROM public.pinnacle_pack_opens o WHERE o.opener_address = (SELECT w FROM me) AND o.opened_at > now() - interval '30 days'),
    (SELECT count(*) FROM public.sales s WHERE s.seller_address = (SELECT w FROM me) AND s.sold_at > now() - interval '30 days'),
    (SELECT count(*) FROM public.moment_acquisitions a WHERE a.wallet = (SELECT w FROM me)
        AND a.acquisition_method IN ('marketplace','gift','challenge_reward','loan_default')))
$function$;
