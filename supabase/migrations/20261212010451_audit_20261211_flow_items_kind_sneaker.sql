-- audit_20261211_flow_items_kind_sneaker
--
-- Sneakerz (Gaia set 7) are stored as flow_items kind 'sneaker' under the BALLERZ collection
-- (2026-12-11, see audit_20261211_sneakerz_catalog). The CHECK is swapped NOT VALID so the swap
-- holds ACCESS EXCLUSIVE for milliseconds, not a 445k-row scan; the next migration validates it
-- under SHARE UPDATE EXCLUSIVE (readers and writers keep going).
-- Revert: swap both back to array['player','club','pack','baller'] (after deleting kind 'sneaker' rows).

set local lock_timeout = '3s';

alter table public.flow_items drop constraint if exists flow_items_kind_check;
alter table public.flow_items add constraint flow_items_kind_check check (kind = any (array['player','club','pack','baller','sneaker'])) not valid;
alter table public.flow_item_sales drop constraint if exists flow_item_sales_kind_check;
alter table public.flow_item_sales add constraint flow_item_sales_kind_check check (kind = any (array['player','club','pack','baller','sneaker'])) not valid;
