-- Sealed products a collector has (2026-12-24): boxes, bundles, tins and packs kept closed. Their own record, like a raw
-- card claim: a product from the sealed catalogue, how many, and (if they say) what they paid for each.
--
-- One row per product. The page sends the count it wants, not "one more", so a retry after a lost answer changes nothing.
-- paid_each_usd is the collector's own number: NULL = not said, 0 = a gift. It never touches RPC cost basis or FMV.
--
-- get_sealed_latest_prices: each product's newest TCGplayer market price from the last 14 days (the rule
-- get_set_pack_price uses), the 'Normal' line first. A product with none has no row: unknown, never $0.
--
-- anon-exec: revoked (get_sealed_latest_prices) — service_role only.
-- Revert: DROP FUNCTION public.get_sealed_latest_prices(uuid[]); DROP TABLE public.physical_sealed_holdings;

SET LOCAL lock_timeout = '3s';

CREATE TABLE IF NOT EXISTS public.physical_sealed_holdings (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  product_id    uuid NOT NULL REFERENCES public.sealed_products(id),
  quantity      int  NOT NULL CHECK (quantity BETWEEN 1 AND 999),
  paid_each_usd numeric CHECK (paid_each_usd >= 0 AND paid_each_usd <= 100000),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, product_id)
);
CREATE INDEX IF NOT EXISTS physical_sealed_holdings_product ON public.physical_sealed_holdings (product_id);
ALTER TABLE public.physical_sealed_holdings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.physical_sealed_holdings FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.physical_sealed_holdings TO authenticated;
GRANT ALL ON TABLE public.physical_sealed_holdings TO service_role;
CREATE POLICY physical_sealed_holdings_select_own ON public.physical_sealed_holdings
  FOR SELECT TO authenticated USING (user_id = (select auth.uid()));
COMMENT ON TABLE public.physical_sealed_holdings IS
  'Sealed products a collector says they have (2026-12-24). Self-reported. Writes via app/api/physical/sealed only.';

CREATE OR REPLACE FUNCTION public.get_sealed_latest_prices(p_ids uuid[])
RETURNS TABLE(product_id uuid, market_usd numeric, priced_on date)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT i.id, s.market_usd, s.snapshot_date
    FROM (SELECT DISTINCT unnest(p_ids) AS id) i
    CROSS JOIN LATERAL (
      SELECT x.market_usd, x.snapshot_date FROM public.sealed_price_snapshots x
       WHERE x.product_id = i.id AND x.snapshot_date >= current_date - 14 AND x.market_usd > 0
       ORDER BY x.snapshot_date DESC, (x.sub_type = 'Normal') DESC, x.market_usd LIMIT 1) s
$$;
REVOKE ALL ON FUNCTION public.get_sealed_latest_prices(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_sealed_latest_prices(uuid[]) TO service_role;
