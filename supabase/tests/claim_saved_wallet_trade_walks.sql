-- DB invariant (2026-12-28): claim_saved_wallet_trade_walks() hands out SAVED wallets whose binder misses a recorded trade.
-- Pins: a missing buy and a still-listed sale are due; a buy already listed, a sale already gone, an unsaved wallet, a wallet
-- never walked and a trade before the last walk are not; the wait is 30 min / 1 h / 4 h by size, counted from the later of
-- the walk and the dispatch; oldest trade first, at most p_limit; a wallet saved twice, or in capitals, is one wallet; the
-- binder itself is never written.
-- The function DDL is VERBATIM from supabase/migrations/20261229050950_audit_20261228_saved_wallet_walk_after_a_trade.sql; __tests__/db-invariants-drift-guard.test.ts fails CI on
-- drift. Runs in a rolled-back transaction.
BEGIN;
CREATE FUNCTION pg_temp._eq(a text, b text, m text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF a IS DISTINCT FROM b THEN RAISE EXCEPTION 'ASSERT FAILED: % — got [%], want [%]', m, a, b; END IF; END $$;
CREATE TABLE public.collections (id uuid, slug text);
CREATE TABLE public.sales (collection_id uuid, nft_id text, seller_address text, buyer_address text, sold_at timestamptz);
CREATE TABLE public.pinnacle_sales (nft_id text, seller_address text, buyer_address text, sold_at timestamptz);
CREATE TABLE public.wallet_moments_cache (wallet_address text, collection_id uuid, moment_id text);
CREATE TABLE public.wmc_clean_walks (wallet_address text, collection_id uuid, last_clean_walk_at timestamptz);
CREATE TABLE public.saved_wallets (wallet_addr text, cached_moment_count int);
CREATE TABLE public.saved_wallet_trade_walks (
  wallet text NOT NULL,
  collection_id uuid NOT NULL,
  dispatched_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (wallet, collection_id)
);

-- >>> BEGIN verbatim claim_saved_wallet_trade_walks >>>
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
-- <<< END verbatim claim_saved_wallet_trade_walks <<<

INSERT INTO public.collections VALUES ('95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid, 'nba_top_shot'), ('7dd9dd11-e8b6-45c4-ac99-71331f959714', 'disney_pinnacle');
-- w = last two hex digits. walked = minutes since the clean walk; every trade is m minutes old.
CREATE TEMP TABLE c (w text, held int, saved boolean, walked int, side text, m int, listed boolean);
INSERT INTO c VALUES
  ('a1', 5, true, 180, 'buy', 100, false),      -- due: bought, not listed
  ('a2', 5, true, 180, 'sell', 90, true),       -- due: sold, still listed
  ('a3', 5, true, 180, 'buy', 80, true),        -- bought and already listed
  ('a4', 5, true, 180, 'sell', 80, false),      -- sold and already gone
  ('a5', 5, false, 180, 'sell', 80, true),      -- not saved
  ('a6', 5, true, NULL, 'sell', 80, true),      -- never walked
  ('a7', 5, true, 60, 'sell', 80, true),        -- traded before its last walk, which outranks it
  ('b1', 5000, true, 25, 'sell', 20, true),     -- walked 25 min ago
  ('b2', 5001, true, 40, 'sell', 35, true),     -- over 5,000: an hour
  ('b3', 10001, true, 200, 'sell', 70, true),   -- over 10,000: four hours
  ('b4', 10001, true, 250, 'sell', 60, true),   -- due
  ('b5', 5000, true, 35, 'sell', 30, true);     -- due
INSERT INTO public.saved_wallets SELECT '0x00000000000000' || upper(w), held FROM c WHERE saved;
INSERT INTO public.saved_wallets VALUES ('0x00000000000000a1', 5), ('not-an-address', 1);
INSERT INTO public.wmc_clean_walks SELECT '0x00000000000000' || w, '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid, now() - walked * interval '1 minute' FROM c WHERE walked IS NOT NULL;
INSERT INTO public.sales SELECT '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid, 'n' || w, CASE side WHEN 'sell' THEN '0x00000000000000' || w ELSE '0xf' END, CASE side WHEN 'buy' THEN '0x00000000000000' || w ELSE '0xf' END, now() - m * interval '1 minute' FROM c;
INSERT INTO public.wallet_moments_cache SELECT '0x00000000000000' || w, '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid, 'n' || w FROM c WHERE listed;
-- Pinnacle trades live in their own table: a2 also bought a pin.
INSERT INTO public.wmc_clean_walks VALUES ('0x00000000000000a2', '7dd9dd11-e8b6-45c4-ac99-71331f959714', now() - interval '3 hours');
INSERT INTO public.pinnacle_sales VALUES ('p1', '0xf', '0x00000000000000a2', now() - interval '25 minutes');
DO $$
DECLARE before text; q text := 'SELECT string_agg(right(wallet, 2) || '':'' || left(collection_slug, 3) || '':'' || trades, '' '') FROM public.claim_saved_wallet_trade_walks(%s)'; got text;
BEGIN
  SELECT md5(string_agg(w::text, ',' ORDER BY w::text)) INTO before FROM public.wallet_moments_cache w;
  EXECUTE format(q, 2) INTO got;
  PERFORM pg_temp._eq(got, 'a1:nba:1 a2:nba:1', 'oldest trade first, at most the limit; saved twice is one wallet');
  EXECUTE format(q, 9) INTO got;
  PERFORM pg_temp._eq(got, 'b4:nba:1 b5:nba:1 a2:dis:1', 'the rest that are due, each collection on its own; nobody else');
  EXECUTE format(q, 9) INTO got;
  PERFORM pg_temp._eq(got, NULL, 'a dispatched wallet is not handed out again inside its wait');
  UPDATE public.saved_wallet_trade_walks SET dispatched_at = now() - interval '31 minutes';
  EXECUTE format(q, 9) INTO got;
  PERFORM pg_temp._eq(got, 'a1:nba:1 a2:nba:1 b5:nba:1 a2:dis:1', 'a walk that never finished is asked for again after 30 minutes, a big wallet not yet');
  PERFORM pg_temp._eq((SELECT md5(string_agg(w::text, ',' ORDER BY w::text)) FROM public.wallet_moments_cache w), before, 'the binder is only read');
  RAISE NOTICE '✓ a saved wallet that traded is re-read';
END $$;
ROLLBACK;
