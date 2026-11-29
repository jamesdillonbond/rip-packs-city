-- audit_20261129_panini_pack_drops_art — 2026-11-29 (Cowork cloud, ~9:05 AM PT; Trevor, after the
-- Sunday drops draft: "can we include pack art on these graphics?").
--
-- WHY. The Sunday drops image (scripts/social/x-image.mjs --slot sun) now shows each drop's own pack
-- art. Dapper packs carry theirs in atlas_pack_market.image_url; Panini's pack rows had none, though
-- the store's `packs` / `packsTimeline` payload the runner already forwards carries it:
--   pack_img   "pack/bcpacktrackkings6491.png"  → https://assets.paniniamerica.net/catalog/product/<pack_img>
--   pack_label [{label:"GUARANTEED", children:["1 Insert card (#/25, …)", …]}]  → what a pack guarantees
-- (read from nft.paniniamerica.net/nft-store/nft-pack.html, 11-29 ~8:40 AM PT). lib/panini/pack-drops.ts
-- now parses both; these columns hold them. Pure additions: no reader breaks on them.
--
-- SEED. Track Kings Racing (1067, drops Fri 12-04 8 AM PT) with the values read above, so the drops
-- image has its art before the runner's next pass rewrites the row.
--
-- REVERT: ALTER TABLE public.panini_pack_drops DROP COLUMN IF EXISTS image_url, DROP COLUMN IF EXISTS description;

-- Nullable columns, no default: a catalog-only change, but it still takes ACCESS EXCLUSIVE briefly.
SET LOCAL lock_timeout = '3s';

ALTER TABLE public.panini_pack_drops
  ADD COLUMN IF NOT EXISTS image_url   text,
  ADD COLUMN IF NOT EXISTS description text;

UPDATE public.panini_pack_drops
   SET image_url   = 'https://assets.paniniamerica.net/catalog/product/pack/bcpacktrackkings6491.png',
       description = 'Guaranteed: 1 Insert card (#/25, #/25–#/10, or #/49–1/1); 1 Base Parallel card from Base or Base Cars (#/95–1/1); 2 Base cards from Base or Base Cars (#/272 each)'
 WHERE pack_id = '1067'
   AND image_url IS NULL;
