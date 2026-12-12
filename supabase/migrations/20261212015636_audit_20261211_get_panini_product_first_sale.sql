-- audit_20261211_get_panini_product_first_sale
-- 2026-12-11 ~6 PM PT (Cowork cloud). The earliest sale RPC holds for any edition of a Panini product (one or more
-- product set ids), as evidence of when it was issued. The product page uses it for one claim only: an NBA product
-- first sold before October 2025, or an NFL product before April 1, 2026, was issued while Panini held that league's
-- licence (NBA moved to Fanatics in October 2025; NFL ended March 31, 2026). Measured 12-11: earliest sales on
-- record reach back to 2021, every Basketball product first sold by 2025-09-25, every Football product but one
-- (2026 Mangaverse Football, 12-10) by 2026-02-19. Service role only (the product page reads it server-side).
-- Revert: DROP FUNCTION public.get_panini_product_first_sale(integer[]);

CREATE OR REPLACE FUNCTION public.get_panini_product_first_sale(p_set_ids integer[])
RETURNS timestamptz
LANGUAGE sql
STABLE
SET search_path TO 'public'
AS $function$
  SELECT min(x.sold_at)
    FROM panini_editions e
    CROSS JOIN LATERAL (
      SELECT s.sold_at FROM panini_sales s
       WHERE s.edition_external_id = e.external_id
       ORDER BY s.sold_at ASC
       LIMIT 1
    ) x
   WHERE e.product_set_id = ANY (p_set_ids)
$function$;

-- anon-exec: revoked (get_panini_product_first_sale) — new function over panini_* tables (no anon grant); service_role only.
REVOKE EXECUTE ON FUNCTION public.get_panini_product_first_sale(integer[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_panini_product_first_sale(integer[]) TO service_role;
