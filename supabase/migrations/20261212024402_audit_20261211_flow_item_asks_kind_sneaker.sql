-- audit_20261211_flow_item_asks_kind_sneaker
-- OpenSea asks for BALLERZ Sneakerz (Gaia set 7) on Flow EVM: widen flow_item_asks.kind to 'sneaker'.
-- Added NOT VALID; validated in the next migration.
-- Revert: alter table public.flow_item_asks drop constraint flow_item_asks_kind_check;
--         alter table public.flow_item_asks add constraint flow_item_asks_kind_check check (kind = any (array['player','club','pack','baller']));
set local lock_timeout = '3s';
alter table public.flow_item_asks drop constraint if exists flow_item_asks_kind_check;
alter table public.flow_item_asks add constraint flow_item_asks_kind_check check (kind = any (array['player'::text, 'club'::text, 'pack'::text, 'baller'::text, 'sneaker'::text])) not valid;
