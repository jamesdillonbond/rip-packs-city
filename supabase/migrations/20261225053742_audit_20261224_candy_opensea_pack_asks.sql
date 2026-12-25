-- 2026-12-24 — Candy: sealed packs listed on OpenSea.
--
-- Pack asks came from Magic Eden only, while packs trade on both venues: the 2026 Base Series pack showed "none" on the
-- day two sold on OpenSea. Read from the chain at 9:50 PM PT: 131 sealed packs in OpenSea's book, 116 unexpired, 115 of
-- them held by the listing's own escrow account, across 55 products. The hourly OpenSea chain lane
-- (lib/candy/opensea-chain-listings.ts) already reads that whole book for cards; it now files the packs too.
--
-- 1. candy_product_pack_listings.expiry; rows of venue 'opensea' (every product, the Base pack included).
-- 2. candy_sync_product_pack_asks: a Magic Eden sweep retires Magic Eden asks only.
-- 3. candy_sealed_packs_by_mint(text[]) and candy_sync_opensea_pack_asks(jsonb, timestamptz, boolean): the lane's read and write.
-- 4. candy_base_pack_asks: the Base pack's asks on both venues. Its Magic Eden book stays candy_pack_listings.
-- 5. candy_product_pack_asks: both venues, the Base pack too, and where the lowest ask is. A product with a live ask shows
--    even when Magic Eden's side was never judged (checked_at NULL); no row = still unknown.
-- 6. get_candy_wallet_sealed_packs: a pack in OpenSea's escrow still belongs to its seller; asks come from (5) for all.
--
-- anon-exec: unchanged (candy_sync_product_pack_asks) — CREATE OR REPLACE of an existing fn; service_role only, asserted below.
-- anon-exec: unchanged (get_candy_wallet_sealed_packs) — CREATE OR REPLACE of an existing fn; service_role only, asserted below.
-- anon-exec: revoked (candy_sealed_packs_by_mint) — new; service_role only.
-- anon-exec: revoked (candy_sync_opensea_pack_asks) — new; service_role only.
--
-- Rollback: DELETE FROM public.candy_product_pack_listings WHERE venue = 'opensea'; re-apply (2) and (5) from
--           20261207014317 and (6) from 20261224220511; drop the two new functions, the new view and the column.

SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public.candy_sync_product_pack_asks(p_pack_collection text, p_rows jsonb, p_seen_at timestamptz)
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

  -- 2026-12-24: Magic Eden's book is evidence about Magic Eden asks only.
  UPDATE candy_product_pack_listings
     SET is_active = false
   WHERE pack_collection = p_pack_collection
     AND venue = 'magic_eden'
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

CREATE FUNCTION public.candy_sealed_packs_by_mint(p_mints text[])
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path TO 'public'
AS $function$
  SELECT COALESCE(jsonb_object_agg(s.token_mint, s.pack_collection), '{}'::jsonb)
    FROM candy_sealed_packs s
   WHERE s.token_mint IN (SELECT unnest(p_mints))
$function$;
REVOKE EXECUTE ON FUNCTION public.candy_sealed_packs_by_mint(text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.candy_sealed_packs_by_mint(text[]) TO service_role;
COMMENT ON FUNCTION public.candy_sealed_packs_by_mint(text[]) IS
  'Which of these Solana assets are sealed Candy packs: {mint: pack collection} (2026-12-24). lib/candy/opensea-chain-listings.ts.';

-- One whole read of OpenSea's book: write what it confirmed, then (p_retire: the read was full and plausible) retire
-- every OpenSea pack ask it did not.
CREATE FUNCTION public.candy_sync_opensea_pack_asks(p_rows jsonb, p_seen_at timestamptz, p_retire boolean)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
DECLARE
  v_written integer;
  v_retired integer;
BEGIN
  INSERT INTO candy_product_pack_listings
    (pda_address, token_mint, pack_collection, seller, price_sol, price_usd, expiry, last_seen_at, escrow_confirmed_at, is_active, venue)
  SELECT r->>'pda_address', r->>'token_mint', r->>'pack_collection', r->>'seller',
         (r->>'price_sol')::numeric, (r->>'price_usd')::numeric, (r->>'expiry')::timestamptz, p_seen_at, p_seen_at, true, 'opensea'
    FROM jsonb_array_elements(COALESCE(p_rows, '[]'::jsonb)) r
  ON CONFLICT (pda_address) DO UPDATE
     SET token_mint = EXCLUDED.token_mint,
         pack_collection = EXCLUDED.pack_collection,
         seller = EXCLUDED.seller,
         price_sol = EXCLUDED.price_sol,
         price_usd = EXCLUDED.price_usd,
         expiry = EXCLUDED.expiry,
         last_seen_at = EXCLUDED.last_seen_at,
         escrow_confirmed_at = EXCLUDED.escrow_confirmed_at,
         venue = EXCLUDED.venue,
         is_active = true;
  GET DIAGNOSTICS v_written = ROW_COUNT;

  IF p_retire THEN
    UPDATE candy_product_pack_listings
       SET is_active = false
     WHERE venue = 'opensea' AND is_active AND last_seen_at < p_seen_at;
    GET DIAGNOSTICS v_retired = ROW_COUNT;
  END IF;
  RETURN jsonb_build_object('written', v_written, 'retired', v_retired);
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.candy_sync_opensea_pack_asks(jsonb, timestamptz, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.candy_sync_opensea_pack_asks(jsonb, timestamptz, boolean) TO service_role;
COMMENT ON FUNCTION public.candy_sync_opensea_pack_asks(jsonb, timestamptz, boolean) IS
  'Files the sealed Candy packs listed on OpenSea from one read of its whole book (2026-12-24). lib/candy/opensea-chain-listings.ts.';

ALTER TABLE public.candy_product_pack_listings ADD COLUMN IF NOT EXISTS expiry timestamptz;

CREATE VIEW public.candy_base_pack_asks WITH (security_invoker = on) AS
SELECT l.pda_address, l.token_mint, l.seller, l.price_usd, l.price_sol, l.last_seen_at, l.expiry, l.is_active, l.venue
  FROM public.candy_pack_listings l
UNION ALL
SELECT p.pda_address, p.token_mint, p.seller, p.price_usd, p.price_sol, p.last_seen_at, p.expiry, p.is_active, p.venue
  FROM public.candy_product_pack_listings p
  JOIN public.candy_collections c ON c.address = p.pack_collection
 WHERE c.registry_key = 'base26';
REVOKE ALL ON public.candy_base_pack_asks FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.candy_base_pack_asks TO service_role;
COMMENT ON VIEW public.candy_base_pack_asks IS
  'Asks on the 2026 Base Series pack, Magic Eden and OpenSea (2026-12-24). app/api/candy-pack-market.';

CREATE OR REPLACE VIEW public.candy_product_pack_asks WITH (security_invoker = on) AS
WITH book AS (
  SELECT p.pack_collection, p.price_usd, p.price_sol, p.venue, p.token_mint
    FROM public.candy_product_pack_listings p
   WHERE p.is_active AND (p.expiry IS NULL OR p.expiry > now())
  UNION ALL
  SELECT b.address, l.price_usd, l.price_sol, l.venue, l.token_mint
    FROM public.candy_pack_listings l
    JOIN public.candy_collections b ON b.registry_key = 'base26'
   WHERE l.is_active AND (l.expiry IS NULL OR l.expiry > now())
)
SELECT c.address AS pack_collection,
       c.pack_asks_checked_at AS checked_at,
       count(b.token_mint) AS asks,
       min(b.price_usd) AS lowest_ask_usd,
       min(b.price_sol) AS lowest_ask_sol,
       (array_agg(b.venue ORDER BY b.price_usd NULLS LAST, b.token_mint) FILTER (WHERE b.token_mint IS NOT NULL))[1] AS lowest_ask_venue,
       (array_agg(b.token_mint ORDER BY b.price_usd NULLS LAST, b.token_mint) FILTER (WHERE b.token_mint IS NOT NULL))[1] AS lowest_ask_mint
  FROM public.candy_collections c
  LEFT JOIN book b ON b.pack_collection = c.address
 WHERE c.pack_asks_checked_at IS NOT NULL OR b.token_mint IS NOT NULL
 GROUP BY c.address, c.pack_asks_checked_at;

CREATE OR REPLACE FUNCTION public.get_candy_wallet_sealed_packs(p_wallet text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  WITH mine AS (
    SELECT token_mint, pda_address FROM public.candy_product_pack_listings
     WHERE is_active AND seller = p_wallet AND (expiry IS NULL OR expiry > now())
    UNION ALL
    SELECT token_mint, pda_address FROM public.candy_pack_listings
     WHERE is_active AND seller = p_wallet AND (expiry IS NULL OR expiry > now())
  ), held AS (
    SELECT s.*, (s.token_mint IN (SELECT token_mint FROM mine)) AS is_listed
      FROM public.candy_sealed_packs s
     WHERE s.owner = p_wallet
    UNION ALL
    -- A listed pack sits in the venue's escrow and still belongs to its seller: Magic Eden's one escrow wallet
    -- (lib/chains/solana/escrow.ts), or on OpenSea the listing's own account.
    SELECT s.*, true
      FROM public.candy_sealed_packs s
     WHERE s.token_mint IN (SELECT token_mint FROM mine)
       AND (s.owner = '1BWutmTvYPwDtmw9abTkS4Ssr8no61spGAvW1X6NDix' OR s.owner IN (SELECT pda_address FROM mine))
  ), fresh AS (
    SELECT h.* FROM held h
      LEFT JOIN public.candy_collections c ON c.address = h.pack_collection
     WHERE h.last_seen_at >= COALESCE(c.last_census_at, h.last_seen_at) - interval '4 days'
  ), by_product AS (
    SELECT f.pack_collection, count(*)::int AS packs, count(*) FILTER (WHERE f.is_listed)::int AS listed,
           (array_agg(f.serial_number ORDER BY f.serial_number) FILTER (WHERE f.serial_number IS NOT NULL))[1:24] AS serials,
           max(f.pack_supply) AS pack_supply, max(f.last_seen_at) AS seen_at
      FROM fresh f GROUP BY f.pack_collection
  )
  SELECT jsonb_build_object(
    'packs', COALESCE((SELECT sum(packs) FROM by_product), 0),
    'products', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'name', COALESCE(c.display_name, c.name),
               'set_slug', (SELECT regexp_replace(lower(e.set_name), '[^a-z0-9]+', '-', 'g') FROM public.editions e
                             WHERE e.set_id = c.set_id AND e.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'::uuid LIMIT 1),
               'packs', b.packs, 'listed', b.listed, 'serials', b.serials, 'pack_supply', b.pack_supply, 'seen_at', b.seen_at,
               'asks', a.asks, 'lowest_ask_usd', a.lowest_ask_usd,
               'last_sale_usd', s.last_sale_usd, 'last_sale_at', s.last_sale_at)
             ORDER BY b.packs DESC, COALESCE(c.display_name, c.name))
        FROM by_product b
        JOIN public.candy_collections c ON c.address = b.pack_collection AND c.kind <> 'test'
        LEFT JOIN public.candy_product_pack_asks a ON a.pack_collection = b.pack_collection
        LEFT JOIN public.candy_pack_sales_by_product s ON s.pack_collection = b.pack_collection), '[]'::jsonb))
$function$;

DO $mig$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['public.candy_sync_product_pack_asks(text, jsonb, timestamptz)', 'public.get_candy_wallet_sealed_packs(text)',
    'public.candy_sealed_packs_by_mint(text[])', 'public.candy_sync_opensea_pack_asks(jsonb, timestamptz, boolean)'] LOOP
    IF has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE') THEN
      RAISE EXCEPTION '% is executable by a public role', f;
    END IF;
  END LOOP;
  IF has_table_privilege('anon', 'public.candy_product_pack_asks', 'SELECT') OR has_table_privilege('anon', 'public.candy_base_pack_asks', 'SELECT') THEN
    RAISE EXCEPTION 'a pack ask view is readable by anon';
  END IF;
END $mig$;
