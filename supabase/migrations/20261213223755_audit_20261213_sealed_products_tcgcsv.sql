-- audit_20261213_sealed_products_tcgcsv
--
-- 2026-12-13 (Claude Code cloud; Trevor: "Yes do it all. Connect the repo and proceed." — the sealed-product
-- price pipeline from the "Physical sealed product on RPC — scoping" doc, handed off from a chat that could not
-- reach the repo).
--
-- WHAT. Physical sealed product (Pokémon EN/JP, One Piece, Riftbound, Lorcana, Magic) priced nightly from
-- TCGCSV, the free daily mirror of TCGplayer's catalogue and prices (https://tcgcsv.com). Source approved by
-- Trevor 2026-12-13 for this pipeline (docs/physical/README.md "Sealed product (TCGCSV)"). Everything here is
-- INTERNAL: RLS on, no policies, revoked from PUBLIC/anon/authenticated; no page reads it; PHYSICAL_CARDS stays off.
--
--   Writer:   edge function ingest-tcgcsv-sealed (pg_cron rpc-sealed-tcgcsv-ingest — scheduled in a FOLLOW-UP
--             migration once the function is deployed; Vault gate created here)
--   Backfill: scripts/sealed/tcgcsv-backfill.mjs (.github/workflows/sealed-tcgcsv-backfill.yml, dispatch only)
--   Reader:   public.get_sealed_spread_board(...) — service_role only
--
-- Sizing (ESTIMATE — re-measure after the first week): daily rows only for products whose TCGplayer group was
-- published in the last 730 days, a Sunday row for everything else → low thousands of rows a day.
--
-- anon-exec: revoked (get_sealed_spread_board) — new SECDEF reader; internal only until a flagged route ships.
--
-- REVERT:
--   SELECT cron.unschedule('rpc-sealed-tcgcsv-ingest');   -- once the follow-up has scheduled it
--   DROP FUNCTION IF EXISTS public.get_sealed_spread_board(text, numeric, int);
--   DROP TABLE IF EXISTS public.sealed_price_snapshots, public.sealed_products,
--                        public.sealed_ingest_state, public.sealed_tcgcsv_categories;
--   DELETE FROM vault.secrets WHERE name = 'cron_gate_key__ingest-tcgcsv-sealed';

SET LOCAL lock_timeout = '3s';

-- 1. Which TCGplayer categories to ingest. category_id is resolved by the ingest from
--    https://tcgcsv.com/tcgplayer/categories by exact (case-insensitive) name, so a wrong guess here cannot
--    silently ingest the wrong game: an unmatched row is reported in pipeline_runs.error with the closest real
--    names. ⚠ The names below are UNVERIFIED (tcgcsv.com was not reachable from the authoring sessions);
--    Riftbound's and Lorcana's are the likeliest misses. Correct the name and the next tick resolves it.
CREATE TABLE IF NOT EXISTS public.sealed_tcgcsv_categories (
  game          text PRIMARY KEY CHECK (game IN ('pokemon','pokemon_jp','one_piece','riftbound','lorcana','magic')),
  category_name text NOT NULL,
  category_id   int,
  enabled       boolean NOT NULL DEFAULT true,
  added_at      timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.sealed_tcgcsv_categories (game, category_name) VALUES
  ('pokemon',    'Pokemon'),
  ('pokemon_jp', 'Pokemon Japan'),
  ('one_piece',  'One Piece Card Game'),
  ('riftbound',  'Riftbound: League of Legends Trading Card Game'),
  ('lorcana',    'Lorcana TCG'),
  ('magic',      'Magic: The Gathering')
ON CONFLICT (game) DO NOTHING;

-- 2. Per-game ingest progress (resumable across invocations).
CREATE TABLE IF NOT EXISTS public.sealed_ingest_state (
  game            text PRIMARY KEY REFERENCES public.sealed_tcgcsv_categories(game),
  snapshot_at     timestamptz,          -- TCGCSV last-updated value this pass is ingesting
  snapshot_date   date,                 -- the date rows are stamped with
  group_cursor    int NOT NULL DEFAULT 0,
  groups_total    int,
  status          text NOT NULL DEFAULT 'idle' CHECK (status IN ('idle','running','done','error')),
  last_error      text,
  updated_at      timestamptz NOT NULL DEFAULT now()
);

-- 3. Catalogue: one row per sealed TCGplayer product.
CREATE TABLE IF NOT EXISTS public.sealed_products (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source             text NOT NULL DEFAULT 'tcgcsv' CHECK (source IN ('tcgcsv','manual')),
  source_product_id  bigint NOT NULL,                -- TCGplayer productId (tcgplayer.com/product/<id>)
  game               text NOT NULL REFERENCES public.sealed_tcgcsv_categories(game),
  category_id        int NOT NULL,
  group_id           int NOT NULL,
  group_name         text NOT NULL,
  group_published_on date,                           -- TCGplayer group publishedOn ≈ set release
  name               text NOT NULL,
  clean_name         text,
  product_type       text NOT NULL DEFAULT 'other' CHECK (product_type IN
                       ('booster_box','booster_box_case','etb','booster_bundle','collection','tin','blister',
                        'build_battle','booster_pack','deck','vault_bundle','other')),
  is_store_exclusive boolean NOT NULL DEFAULT false,  -- Pokémon Center name match; re-derived every ingest
  image_url          text,
  tcgplayer_url      text,
  msrp_usd           numeric(10,2),                   -- manual, from the retailer's own listing at launch
  msrp_source        text,                            -- where msrp_usd came from (required when msrp_usd is set)
  pack_count         int CHECK (pack_count IS NULL OR pack_count > 0),
  first_seen_at      timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source, source_product_id),
  CHECK (msrp_usd IS NULL OR (msrp_usd > 0 AND msrp_source IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS sealed_products_game_type ON public.sealed_products (game, product_type);
CREATE INDEX IF NOT EXISTS sealed_products_group ON public.sealed_products (category_id, group_id);

-- 4. Daily price history. Upsert per (product, date, sub_type): one TCGCSV snapshot per day, so a re-run of
--    the same day replaces identical values (this is not fmv_snapshots; the delete-then-insert rule is for FMV).
CREATE TABLE IF NOT EXISTS public.sealed_price_snapshots (
  product_id      uuid NOT NULL REFERENCES public.sealed_products(id) ON DELETE CASCADE,
  snapshot_date   date NOT NULL,
  sub_type        text NOT NULL DEFAULT 'Normal',
  market_usd      numeric(12,2),
  low_usd         numeric(12,2),
  mid_usd         numeric(12,2),
  high_usd        numeric(12,2),
  direct_low_usd  numeric(12,2),
  source          text NOT NULL DEFAULT 'tcgcsv_daily' CHECK (source IN ('tcgcsv_daily','tcgcsv_archive')),
  written_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (product_id, snapshot_date, sub_type)
);
CREATE INDEX IF NOT EXISTS sealed_price_snapshots_date ON public.sealed_price_snapshots (snapshot_date);

-- 5. Internal only (service_role). RLS on with no policies.
ALTER TABLE public.sealed_tcgcsv_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sealed_ingest_state      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sealed_products          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sealed_price_snapshots   ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sealed_tcgcsv_categories, public.sealed_ingest_state,
              public.sealed_products, public.sealed_price_snapshots
  FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.sealed_tcgcsv_categories, public.sealed_ingest_state,
             public.sealed_products, public.sealed_price_snapshots
  TO service_role;

-- 6. Reader: the sealed spread board (phase 1 of the sealed-product scoping doc).
--    Net = market × 0.8675 (eBay 13.25% trading-card fee) − $0.40 per order − shipping ($10 booster box/case,
--    else $5) − MSRP. NULL whenever MSRP or a market price is missing; an unknown is never shown as $0.
--    Latest price = newest snapshot in the last 14 days with a market price (Normal sub-type preferred).
CREATE OR REPLACE FUNCTION public.get_sealed_spread_board(
  p_game       text    DEFAULT NULL,
  p_min_market numeric DEFAULT 0,
  p_limit      int     DEFAULT 100
)
RETURNS TABLE (
  product_id         uuid,
  game               text,
  group_name         text,
  name               text,
  product_type       text,
  is_store_exclusive boolean,
  tcgplayer_url      text,
  msrp_usd           numeric,
  market_usd         numeric,
  priced_on          date,
  spread_pct         numeric,
  net_per_unit_usd   numeric,
  change_7d_pct      numeric,
  change_30d_pct     numeric
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH latest AS (
    SELECT DISTINCT ON (s.product_id) s.product_id, s.market_usd, s.snapshot_date
    FROM public.sealed_price_snapshots s
    WHERE s.market_usd IS NOT NULL
      AND s.snapshot_date >= current_date - 14
    ORDER BY s.product_id, s.snapshot_date DESC, (s.sub_type = 'Normal') DESC
  )
  SELECT p.id, p.game, p.group_name, p.name, p.product_type, p.is_store_exclusive, p.tcgplayer_url,
         p.msrp_usd, l.market_usd, l.snapshot_date,
         CASE WHEN p.msrp_usd > 0 THEN round((l.market_usd / p.msrp_usd - 1) * 100, 1) END,
         CASE WHEN p.msrp_usd > 0 THEN round(l.market_usd * 0.8675 - 0.40
              - CASE WHEN p.product_type IN ('booster_box','booster_box_case') THEN 10 ELSE 5 END
              - p.msrp_usd, 2) END,
         (SELECT round((l.market_usd / NULLIF(o.market_usd, 0) - 1) * 100, 1)
            FROM public.sealed_price_snapshots o
           WHERE o.product_id = p.id AND o.market_usd IS NOT NULL
             AND o.snapshot_date <= l.snapshot_date - 7
           ORDER BY o.snapshot_date DESC, (o.sub_type = 'Normal') DESC LIMIT 1),
         (SELECT round((l.market_usd / NULLIF(o.market_usd, 0) - 1) * 100, 1)
            FROM public.sealed_price_snapshots o
           WHERE o.product_id = p.id AND o.market_usd IS NOT NULL
             AND o.snapshot_date <= l.snapshot_date - 30
           ORDER BY o.snapshot_date DESC, (o.sub_type = 'Normal') DESC LIMIT 1)
  FROM public.sealed_products p
  JOIN latest l ON l.product_id = p.id
  WHERE (p_game IS NULL OR p.game = p_game)
    AND l.market_usd >= COALESCE(p_min_market, 0)
  ORDER BY (p.msrp_usd IS NULL), 12 DESC NULLS LAST, l.market_usd DESC
  LIMIT LEAST(GREATEST(COALESCE(p_limit, 100), 1), 500);
$$;
REVOKE EXECUTE ON FUNCTION public.get_sealed_spread_board(text, numeric, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_sealed_spread_board(text, numeric, int) TO postgres, service_role;

-- 7. Vault gate key for the ingest (the 20261014155620 recipe): generated in SQL, never selected; shape and
--    no-collision asserted.
DO $mig$
DECLARE v_md5 text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'cron_gate_key__ingest-tcgcsv-sealed') THEN
    PERFORM vault.create_secret(
      'rpc_pls_' || encode(extensions.gen_random_bytes(16), 'hex'),
      'cron_gate_key__ingest-tcgcsv-sealed',
      'Gate key for the ingest-tcgcsv-sealed edge function (pg_cron rpc-sealed-tcgcsv-ingest). 2026-12-13.'
    );
  END IF;

  IF public.cron_gate_key('ingest-tcgcsv-sealed') !~ '^rpc_pls_[0-9a-f]{32}$' THEN
    RAISE EXCEPTION 'ingest-tcgcsv-sealed gate key has the wrong shape';
  END IF;
  SELECT md5(d.decrypted_secret) INTO v_md5 FROM vault.decrypted_secrets d
  WHERE d.name = 'cron_gate_key__ingest-tcgcsv-sealed';
  IF (SELECT count(*) FROM vault.decrypted_secrets d
      WHERE d.name LIKE 'cron\_gate\_key\_\_%' AND md5(d.decrypted_secret) = v_md5) <> 1 THEN
    RAISE EXCEPTION 'ingest-tcgcsv-sealed gate key collides with another gate key';
  END IF;
END
$mig$;
