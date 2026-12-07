-- audit_20261206_candy_product_pack_asks
--
-- Asks for the sealed Candy packs RPC does not model (DC comic packs, older MLB sets, …).
-- candy_pack_listings is the Base pack's book and feeds candy_pack_market, so these asks get
-- their own table — the 12-06 pack-sales mix-up (every product counted as Base) is the reason.
--
-- A row is written ONLY for a Magic Eden pack ask whose asset the chain shows in Magic Eden's
-- listing escrow at the moment of the sweep (lib/candy/collections-market.ts). Measured 12-06:
-- of 16 pack asks ME served for one product, 2 were in escrow (live) and 14 sat in a wallet that
-- is neither the escrow nor the seller (asks left over from Candy's October wallet migration).
--
-- candy_collections.pack_asks_checked_at: when a complete sweep last judged the product's pack
-- asks. NULL = never judged (unknown), which is not the same as "no asks".

SET LOCAL lock_timeout = '3s';

CREATE TABLE public.candy_product_pack_listings (
  pda_address          text PRIMARY KEY,
  token_mint           text NOT NULL,
  pack_collection      text NOT NULL,
  seller               text,
  price_sol            numeric NOT NULL CHECK (price_sol > 0),
  price_usd            numeric,
  first_seen_at        timestamptz NOT NULL DEFAULT now(),
  last_seen_at         timestamptz NOT NULL,
  escrow_confirmed_at  timestamptz NOT NULL,
  is_active            boolean NOT NULL DEFAULT true,
  venue                text NOT NULL DEFAULT 'magic_eden'
);
ALTER TABLE public.candy_product_pack_listings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.candy_product_pack_listings FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.candy_product_pack_listings TO service_role;
CREATE INDEX candy_product_pack_listings_active_idx
  ON public.candy_product_pack_listings (pack_collection) WHERE is_active;

ALTER TABLE public.candy_collections ADD COLUMN pack_asks_checked_at timestamptz;

-- One product's confirmed pack asks, written and retired in one transaction: write first, then
-- retire only what this sweep did not confirm, then stamp the product as judged.
CREATE FUNCTION public.candy_sync_product_pack_asks(p_pack_collection text, p_rows jsonb, p_seen_at timestamptz)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
DECLARE
  v_written integer;
  v_retired integer;
BEGIN
  INSERT INTO candy_product_pack_listings
    (pda_address, token_mint, pack_collection, seller, price_sol, price_usd, last_seen_at, escrow_confirmed_at, is_active, venue)
  SELECT r->>'pda_address', r->>'token_mint', p_pack_collection, r->>'seller',
         (r->>'price_sol')::numeric, (r->>'price_usd')::numeric, p_seen_at, p_seen_at, true, 'magic_eden'
    FROM jsonb_array_elements(COALESCE(p_rows, '[]'::jsonb)) r
  ON CONFLICT (pda_address) DO UPDATE
     SET token_mint = EXCLUDED.token_mint,
         pack_collection = EXCLUDED.pack_collection,
         seller = EXCLUDED.seller,
         price_sol = EXCLUDED.price_sol,
         price_usd = EXCLUDED.price_usd,
         last_seen_at = EXCLUDED.last_seen_at,
         escrow_confirmed_at = EXCLUDED.escrow_confirmed_at,
         is_active = true;
  GET DIAGNOSTICS v_written = ROW_COUNT;

  UPDATE candy_product_pack_listings
     SET is_active = false
   WHERE pack_collection = p_pack_collection
     AND is_active
     AND last_seen_at < p_seen_at;
  GET DIAGNOSTICS v_retired = ROW_COUNT;

  UPDATE candy_collections SET pack_asks_checked_at = p_seen_at WHERE address = p_pack_collection;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'candy_sync_product_pack_asks: unknown collection %', p_pack_collection;
  END IF;

  RETURN jsonb_build_object('written', v_written, 'retired', v_retired);
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.candy_sync_product_pack_asks(text, jsonb, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.candy_sync_product_pack_asks(text, jsonb, timestamptz) TO postgres, service_role;

-- Per product: how many confirmed asks stand and the cheapest. Only products a sweep has judged.
CREATE VIEW public.candy_product_pack_asks WITH (security_invoker = on) AS
SELECT c.address AS pack_collection,
       c.pack_asks_checked_at AS checked_at,
       count(l.pda_address) AS asks,
       min(l.price_usd) AS lowest_ask_usd,
       min(l.price_sol) AS lowest_ask_sol
  FROM candy_collections c
  LEFT JOIN candy_product_pack_listings l ON l.pack_collection = c.address AND l.is_active
 WHERE c.pack_asks_checked_at IS NOT NULL
 GROUP BY c.address, c.pack_asks_checked_at;
REVOKE ALL ON public.candy_product_pack_asks FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.candy_product_pack_asks TO service_role;
