-- Sealed Candy packs, every product (2026-12-24). Trevor: "keep going" on Candy features and feature parity.
--
-- candy_packs holds the 2026 Base Series pack only, so a collector's All-Star Game, Postseason, DC or older MLB packs
-- appeared nowhere on RPC. Every walk already reads those pack assets and drops them; this keeps them:
--   · candy_sealed_packs: one row per sealed pack token, the wallet the chain names, when a walk last saw it.
--   · candy_note_sealed_packs(): the one writer (collections census, editions ingest, wallet refresh). It rewrites a row
--     only when the pack moved or 12 hours have passed, so an hourly walk does not churn the table. p_gone = packs the
--     walk saw burnt. p_wallet = a COMPLETE read of one wallet: its rows that read did not return are dropped (the pack
--     left it; the next walk files it under its new holder).
--   · get_candy_wallet_sealed_packs(): one wallet's packs by product. A pack listed on Magic Eden sits in the venue's
--     escrow, so it is credited to its listing's seller, as listed cards are.
--   · candy_sealed_pack_supply: packs still sealed per product. It answers only once every collection has had time for
--     a full walk (3 days: 395 of 395 census collections completed one in the 2 days to 2026-12-24), so a half-read
--     product never shows a count.
--
-- Revert: DROP VIEW public.candy_sealed_pack_supply; DROP FUNCTION public.get_candy_wallet_sealed_packs(text);
--         DROP FUNCTION public.candy_note_sealed_packs(jsonb, text[], timestamptz, text); DROP TABLE public.candy_sealed_packs;

CREATE TABLE public.candy_sealed_packs (
  token_mint text PRIMARY KEY,
  pack_collection text NOT NULL,
  owner text NOT NULL,
  name text,
  serial_number integer,
  pack_supply integer,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX candy_sealed_packs_owner_idx ON public.candy_sealed_packs (owner);
CREATE INDEX candy_sealed_packs_collection_idx ON public.candy_sealed_packs (pack_collection);
ALTER TABLE public.candy_sealed_packs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.candy_sealed_packs FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.candy_sealed_packs TO service_role;
COMMENT ON TABLE public.candy_sealed_packs IS 'Every sealed Candy pack token a chain walk has seen, all products (candy_packs is the 2026 Base Series pack only). Written by candy_note_sealed_packs().';

CREATE FUNCTION public.candy_note_sealed_packs(p_rows jsonb, p_gone text[], p_seen_at timestamptz, p_wallet text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_written integer;
  v_removed integer;
BEGIN
  INSERT INTO public.candy_sealed_packs AS t (token_mint, pack_collection, owner, name, serial_number, pack_supply, first_seen_at, last_seen_at)
  SELECT DISTINCT ON (r->>'token_mint') r->>'token_mint', r->>'pack_collection', r->>'owner', r->>'name',
         (r->>'serial_number')::integer, (r->>'pack_supply')::integer, p_seen_at, p_seen_at
    FROM jsonb_array_elements(COALESCE(p_rows, '[]'::jsonb)) r
   WHERE r->>'token_mint' IS NOT NULL AND r->>'pack_collection' IS NOT NULL AND r->>'owner' IS NOT NULL
   ORDER BY r->>'token_mint'
  ON CONFLICT (token_mint) DO UPDATE
     SET owner = EXCLUDED.owner,
         pack_collection = EXCLUDED.pack_collection,
         name = COALESCE(EXCLUDED.name, t.name),
         serial_number = COALESCE(EXCLUDED.serial_number, t.serial_number),
         pack_supply = COALESCE(EXCLUDED.pack_supply, t.pack_supply),
         last_seen_at = EXCLUDED.last_seen_at
   WHERE EXCLUDED.last_seen_at >= t.last_seen_at
     AND (t.owner IS DISTINCT FROM EXCLUDED.owner OR t.last_seen_at < EXCLUDED.last_seen_at - interval '12 hours');
  GET DIAGNOSTICS v_written = ROW_COUNT;

  DELETE FROM public.candy_sealed_packs t
   WHERE t.token_mint = ANY (COALESCE(p_gone, '{}'::text[]))
      OR (p_wallet IS NOT NULL AND t.owner = p_wallet AND t.last_seen_at <= p_seen_at
          AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(p_rows, '[]'::jsonb)) r WHERE r->>'token_mint' = t.token_mint));
  GET DIAGNOSTICS v_removed = ROW_COUNT;

  RETURN jsonb_build_object('written', v_written, 'removed', v_removed);
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.candy_note_sealed_packs(jsonb, text[], timestamptz, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.candy_note_sealed_packs(jsonb, text[], timestamptz, text) TO service_role;

CREATE FUNCTION public.get_candy_wallet_sealed_packs(p_wallet text)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path TO 'pg_catalog', 'public'
AS $function$
  WITH asks AS (
    SELECT token_mint FROM public.candy_product_pack_listings WHERE is_active AND seller = p_wallet
    UNION ALL
    SELECT token_mint FROM public.candy_pack_listings WHERE is_active AND seller = p_wallet AND (expiry IS NULL OR expiry > now())
  ), listed AS (
    SELECT DISTINCT token_mint FROM asks
  ), held AS (
    -- A listed pack sits in Magic Eden's escrow (lib/chains/solana/escrow.ts) and still belongs to its seller.
    SELECT s.*, (l.token_mint IS NOT NULL) AS is_listed
      FROM public.candy_sealed_packs s LEFT JOIN listed l ON l.token_mint = s.token_mint
     WHERE s.owner = p_wallet
    UNION ALL
    SELECT s.*, true
      FROM public.candy_sealed_packs s JOIN listed l ON l.token_mint = s.token_mint
     WHERE s.owner = '1BWutmTvYPwDtmw9abTkS4Ssr8no61spGAvW1X6NDix'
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
               'asks', CASE WHEN c.registry_key = 'base26' THEN m.active_asks ELSE a.asks END,
               'lowest_ask_usd', CASE WHEN c.registry_key = 'base26' THEN m.lowest_ask_usd ELSE a.lowest_ask_usd END,
               'last_sale_usd', s.last_sale_usd, 'last_sale_at', s.last_sale_at)
             ORDER BY b.packs DESC, COALESCE(c.display_name, c.name))
        FROM by_product b
        JOIN public.candy_collections c ON c.address = b.pack_collection AND c.kind <> 'test'
        LEFT JOIN public.candy_product_pack_asks a ON a.pack_collection = b.pack_collection
        LEFT JOIN public.candy_pack_sales_by_product s ON s.pack_collection = b.pack_collection
        LEFT JOIN LATERAL (SELECT count(*)::bigint AS active_asks, min(l.price_usd) AS lowest_ask_usd
                             FROM public.candy_pack_listings l WHERE l.is_active AND (l.expiry IS NULL OR l.expiry > now())) m ON c.registry_key = 'base26'), '[]'::jsonb))
$function$;
REVOKE EXECUTE ON FUNCTION public.get_candy_wallet_sealed_packs(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_candy_wallet_sealed_packs(text) TO service_role;

CREATE VIEW public.candy_sealed_pack_supply WITH (security_invoker = on) AS
SELECT s.pack_collection,
       count(*) AS sealed,
       max(s.last_seen_at) AS seen_at
  FROM public.candy_sealed_packs s
  JOIN public.candy_collections c ON c.address = s.pack_collection
 WHERE s.last_seen_at >= COALESCE(c.last_census_at, s.last_seen_at) - interval '4 days'
   AND (SELECT min(first_seen_at) FROM public.candy_sealed_packs) < now() - interval '3 days'
 GROUP BY s.pack_collection;
REVOKE ALL ON public.candy_sealed_pack_supply FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.candy_sealed_pack_supply TO service_role;

-- Start from what RPC already knows: the Base Series packs, and the packs confirmed in Magic Eden's escrow.
INSERT INTO public.candy_sealed_packs (token_mint, pack_collection, owner, name, serial_number, pack_supply, last_seen_at)
SELECT p.token_mint, c.address, p.owner, p.name, p.serial_number, p.pack_supply, p.last_seen_at
  FROM public.candy_packs p JOIN public.candy_collections c ON c.registry_key = 'base26'
 WHERE NOT p.is_burnt AND p.owner IS NOT NULL
ON CONFLICT (token_mint) DO NOTHING;
INSERT INTO public.candy_sealed_packs (token_mint, pack_collection, owner, last_seen_at)
SELECT DISTINCT ON (l.token_mint) l.token_mint, l.pack_collection, '1BWutmTvYPwDtmw9abTkS4Ssr8no61spGAvW1X6NDix', l.escrow_confirmed_at
  FROM public.candy_product_pack_listings l
 WHERE l.is_active AND l.escrow_confirmed_at IS NOT NULL
 ORDER BY l.token_mint, l.escrow_confirmed_at DESC
ON CONFLICT (token_mint) DO NOTHING;
