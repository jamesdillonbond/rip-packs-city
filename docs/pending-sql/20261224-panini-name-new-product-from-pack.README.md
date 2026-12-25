# Panini: name a brand-new product from its pack

**State:** written and tested on a local Postgres 16, 2026-12-24 9:36 PM PT. Not applied: the auto-mode check blocked `apply_migration`. Needs Trevor's yes.

- **What it does:** replaces one function, `panini_name_products_from_asset_path()`, which already runs every 3 hours. A product with no name takes the name of the pack at least 80 % of its cards came from. It fills an empty name only and never overwrites one.
- **Why:** 2026 Combat Anthology (338 cards, $28,700 of sales) reads "Panini product 2459" on the site.
- **Effect today:** one product is named, 2459 → "2026 Panini NFT Combat Anthology Fight". Its page address changes with the name.
- **To apply:** `apply_migration` with the name `audit_20261224_panini_names_a_new_product_from_its_pack`, commit the file under `supabase/migrations/<version>_…`, delete these two files.
- **Without it:** the name arrives when the collector walk reads a collector who holds at least three of its cards.
- **Revert:** in the file's header.
