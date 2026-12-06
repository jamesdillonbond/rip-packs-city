-- 2026-12-06 — the Candy pack market counts only 2026 Base Series pack sales.
--
-- /candy-mlb/packs is one product: "2026 MLB Base Series ICONs · $10.00 retail · 2,500 packs". Its
-- sales came from candy_pack_sales, which both sales indexers fill with EVERY asset whose metadata says
-- Item Type = Pack, whatever collection it is in. Read 12-06 ~12:05 PM PT: of 957 rows, 469 are packs
-- in candy_packs (the Base pack registry; last sale 2026-10-09) and 488 are not — read from the chain,
-- the page's "Last sale $19.54 · Dec 4" was "Batman (1940-2011) #181 695", and the rest of that week's
-- eight were "Absolute Batman (2024-) #12", "2026 MLB All-Star Game ICONs (2145/2414)" and the like.
-- So the page's last sale, 7-day median ($26.81), 7-day count (8), all-time count (957) and the
-- median-vs-retail / vs-EV ratios described other products under the Base pack's name.
--
-- candy_base_pack_sales = candy_pack_sales rows whose token is a registered Base pack. candy_pack_market
-- reads its sales from it; nothing else in the view changes. candy_pack_sales keeps every row (the other
-- products' pack sales are real and unpublished — a later per-product pack page can read them).
--
-- The view body is rebuilt from the LIVE definition with one FROM swapped (aliased back to the old name
-- so every column reference stands), rather than retyped: a retyped 80-line view is a transcription
-- risk, and the swap asserts it happened exactly once. Columns, order and security_invoker are unchanged.
-- No function is created or replaced here.
--
-- Revert: re-run with the swap reversed (candy_base_pack_sales candy_pack_sales -> candy_pack_sales),
-- then DROP VIEW public.candy_base_pack_sales.

SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE VIEW public.candy_base_pack_sales WITH (security_invoker = on) AS
SELECT s.transaction_hash, s.token_mint, s.collection_id, s.serial_number, s.price_sol, s.price_usd,
       s.buyer, s.seller, s.marketplace, s.sold_at, s.ingested_at
FROM public.candy_pack_sales s
WHERE EXISTS (SELECT 1 FROM public.candy_packs p WHERE p.token_mint = s.token_mint);

REVOKE ALL ON public.candy_base_pack_sales FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.candy_base_pack_sales TO service_role;

COMMENT ON VIEW public.candy_base_pack_sales IS
  'candy_pack_sales rows whose token_mint is a registered 2026 Base Series pack (candy_packs). candy_pack_sales itself holds pack sales of EVERY Candy product (DC comic packs, All-Star Game packs, legacy packs).';

DO $$
DECLARE
  v_def text := pg_get_viewdef('public.candy_pack_market'::regclass, true);
  v_new text;
  v_hits int;
BEGIN
  IF position('candy_base_pack_sales' in v_def) > 0 THEN
    RAISE NOTICE 'candy_pack_market already reads candy_base_pack_sales; nothing to do';
    RETURN;
  END IF;
  v_hits := (length(v_def) - length(replace(v_def, 'FROM candy_pack_sales', ''))) / length('FROM candy_pack_sales');
  IF v_hits <> 1 THEN
    RAISE EXCEPTION 'expected exactly one "FROM candy_pack_sales" in candy_pack_market, found %', v_hits;
  END IF;
  v_new := replace(v_def, 'FROM candy_pack_sales', 'FROM candy_base_pack_sales candy_pack_sales');
  EXECUTE 'CREATE OR REPLACE VIEW public.candy_pack_market WITH (security_invoker = on) AS ' || v_new;
END $$;
