-- 2026-12-06 — Candy pack sales carry the product they belong to.
--
-- candy_pack_sales holds every sold asset with Item Type = Pack, across Candy's ~400 collections, and
-- carried no product. Migration 20261206200135 stopped the Base pack page from counting the others; this
-- one lets the others be published under their own names.
--
--   pack_collection  the pack asset's own Core collection address (candy_collections.address), or
--                    'unknown' when the token has no account any more. NULL = not attributed yet.
--   Writers (candy-sales-indexer, candy-opensea-sales-indexer) set it from the asset they already hold;
--   old rows are attributed from the chain by lib/candy/pack-sale-products.ts, 100 tokens a run.
--   The 469 rows whose token is a registered Base pack (candy_packs) are attributed here.
--
-- candy_pack_sales_by_product: one row per attributed product (name and brand from candy_collections).
-- A product with no candy_collections row is left out rather than shown unnamed.
-- No function is created or replaced here.
--
-- Revert: DROP VIEW public.candy_pack_sales_by_product; ALTER TABLE public.candy_pack_sales DROP COLUMN pack_collection;
-- (revert the code first: both writers send the column).

SET LOCAL lock_timeout = '3s';

ALTER TABLE public.candy_pack_sales ADD COLUMN IF NOT EXISTS pack_collection text;

COMMENT ON COLUMN public.candy_pack_sales.pack_collection IS
  'Core collection address of the sold pack asset (candy_collections.address); ''unknown'' = the token has no account any more; NULL = not attributed yet (lib/candy/pack-sale-products.ts).';

UPDATE public.candy_pack_sales s
   SET pack_collection = c.address
  FROM public.candy_collections c
 WHERE c.registry_key = 'base26'
   AND s.pack_collection IS NULL
   AND EXISTS (SELECT 1 FROM public.candy_packs p WHERE p.token_mint = s.token_mint);

CREATE INDEX IF NOT EXISTS idx_candy_pack_sales_pack_collection ON public.candy_pack_sales (pack_collection);

CREATE OR REPLACE VIEW public.candy_pack_sales_by_product WITH (security_invoker = on) AS
SELECT s.pack_collection,
       c.name                                   AS product_name,
       c.property_slug,
       c.registry_key,
       count(*)                                 AS sales_all,
       count(*) FILTER (WHERE s.sold_at > now() - interval '30 days') AS sales_30d,
       count(*) FILTER (WHERE s.sold_at > now() - interval '7 days')  AS sales_7d,
       round((percentile_cont(0.5) WITHIN GROUP (ORDER BY s.price_usd::double precision)
              FILTER (WHERE s.sold_at > now() - interval '30 days'))::numeric, 2) AS median_30d_usd,
       min(s.sold_at)                           AS first_sale_at,
       max(s.sold_at)                           AS last_sale_at,
       round((array_agg(s.price_usd ORDER BY s.sold_at DESC))[1], 2) AS last_sale_usd
  FROM public.candy_pack_sales s
  JOIN public.candy_collections c ON c.address = s.pack_collection
 WHERE s.price_usd > 0
 GROUP BY s.pack_collection, c.name, c.property_slug, c.registry_key;

REVOKE ALL ON public.candy_pack_sales_by_product FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.candy_pack_sales_by_product TO service_role;

COMMENT ON VIEW public.candy_pack_sales_by_product IS
  'Recorded sealed-pack sales per Candy product (pack asset collection), named from candy_collections. Unattributed (NULL) and ''unknown'' rows are not in it.';
