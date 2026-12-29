-- 2026-12-28 — a saved wallet that just bought or sold gets its binder re-read soon after, not at the next 12 h wave.
--
-- Why (Trevor, 9:01 PM PT: "figure out how to refresh more often without stressing the system"): binders are re-read from
-- the chain every 12 h (24 h for low-priority wallets), so basketballpurposes still listed 13 Moments sold that evening.
-- Walking every wallet more often is the load behind the 5 PM and midday slowdowns. The recorded sales already say WHICH
-- binder is out of date.
--
-- claim_saved_wallet_trade_walks() names saved wallets with a recorded trade their binder does not show (a buy that is
-- missing, a sale still listed) since their last clean walk. /api/cron/wallet-backfill-resume (every 10 min) asks for up to
-- 3 and dispatches that ONE collection's ordinary walk, which reads the chain and corrects the binder. This migration
-- reads the binder and never writes or deletes a row of it. At most one walk per 30 min for a wallet up to 5,000 held, per
-- hour up to 10,000, per 4 h above.
--
-- Not covered: gifts, pack pulls and burns leave no sale, and an unsaved wallet has no owner here; both wait for the wave.
-- Revert: revert the route commit; then DROP FUNCTION public.claim_saved_wallet_trade_walks(integer);
--   DROP TABLE public.saved_wallet_trade_walks;

CREATE TABLE public.saved_wallet_trade_walks (
  wallet text NOT NULL,
  collection_id uuid NOT NULL,
  dispatched_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (wallet, collection_id)
);
ALTER TABLE public.saved_wallet_trade_walks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.saved_wallet_trade_walks FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.saved_wallet_trade_walks TO service_role;
COMMENT ON TABLE public.saved_wallet_trade_walks IS 'Last walk claim_saved_wallet_trade_walks() handed out per wallet and collection. Service role only.';

CREATE OR REPLACE FUNCTION public.claim_saved_wallet_trade_walks(p_limit integer DEFAULT 3)
RETURNS TABLE (wallet text, collection_slug text, trades integer, held integer, last_walk_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $f$
#variable_conflict use_column
DECLARE c_pin constant uuid := '7dd9dd11-e8b6-45c4-ac99-71331f959714';
BEGIN
  RETURN QUERY
  WITH sw AS MATERIALIZED (
    SELECT lower(s.wallet_addr) AS w, max(coalesce(s.cached_moment_count, 0)) AS n
      FROM public.saved_wallets s WHERE s.wallet_addr ~* '^0x[0-9a-f]{16}$' GROUP BY 1
  ), t AS MATERIALIZED (
    SELECT s.collection_id AS cid, s.nft_id, lower(s.seller_address) AS seller, lower(s.buyer_address) AS buyer, s.sold_at
      FROM public.sales s
     WHERE s.collection_id = ANY (ARRAY['95f28a17-224a-4025-96ad-adf8a4c63bfd', 'dee28451-5d62-409e-a1ad-a83f763ac070',
                                        '06248cc4-b85f-47cd-af67-1855d14acd75']::uuid[])
       AND s.sold_at > now() - interval '13 hours' AND s.sold_at < now() - interval '2 minutes' AND s.nft_id IS NOT NULL
    UNION ALL
    SELECT c_pin, p.nft_id, lower(p.seller_address), lower(p.buyer_address), p.sold_at FROM public.pinnacle_sales p
     WHERE p.sold_at > now() - interval '13 hours' AND p.sold_at < now() - interval '2 minutes' AND p.nft_id IS NOT NULL
  ), e AS (
    SELECT t.cid, t.nft_id, t.buyer AS w, true AS bought, t.sold_at FROM t JOIN sw ON sw.w = t.buyer
    UNION ALL
    SELECT t.cid, t.nft_id, t.seller, false, t.sold_at FROM t JOIN sw ON sw.w = t.seller
  ), due AS (
    SELECT e.w, e.cid, count(DISTINCT e.nft_id)::int AS trades, min(e.sold_at) AS first_trade, sw.n, k.last_clean_walk_at AS walked
      FROM e
      JOIN sw ON sw.w = e.w
      JOIN public.wmc_clean_walks k ON k.wallet_address = e.w AND k.collection_id = e.cid
      LEFT JOIN public.saved_wallet_trade_walks d ON d.wallet = e.w AND d.collection_id = e.cid
     WHERE e.sold_at > k.last_clean_walk_at - interval '10 minutes'
       AND greatest(k.last_clean_walk_at, d.dispatched_at) < now()
           - CASE WHEN sw.n > 10000 THEN interval '4 hours' WHEN sw.n > 5000 THEN interval '1 hour' ELSE interval '30 minutes' END
       -- only a trade the binder does not show yet: a buy that is missing, or a sale that is still listed
       AND e.bought <> EXISTS (SELECT 1 FROM public.wallet_moments_cache m
                                WHERE m.wallet_address = e.w AND m.collection_id = e.cid AND m.moment_id = e.nft_id)
     GROUP BY e.w, e.cid, sw.n, k.last_clean_walk_at
     ORDER BY min(e.sold_at), e.w
     LIMIT greatest(coalesce(p_limit, 3), 0)
  ), claimed AS (
    INSERT INTO public.saved_wallet_trade_walks AS x (wallet, collection_id, dispatched_at)
    SELECT due.w, due.cid, now() FROM due
    ON CONFLICT (wallet, collection_id) DO UPDATE SET dispatched_at = now()
      WHERE x.dispatched_at < now() - interval '25 minutes'
    RETURNING x.wallet, x.collection_id
  )
  SELECT due.w, c.slug::text, due.trades, due.n::int, due.walked
    FROM claimed JOIN due ON due.w = claimed.wallet AND due.cid = claimed.collection_id
    JOIN public.collections c ON c.id = due.cid
   ORDER BY due.first_trade, due.w;
END $f$;
REVOKE EXECUTE ON FUNCTION public.claim_saved_wallet_trade_walks(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_saved_wallet_trade_walks(integer) TO service_role;
