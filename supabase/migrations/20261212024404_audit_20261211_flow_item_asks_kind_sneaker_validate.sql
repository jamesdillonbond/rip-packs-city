-- audit_20261211_flow_item_asks_kind_sneaker_validate
-- Validates the widened kind CHECK added NOT VALID by the previous migration.
-- Revert: none needed (validation only).
set local lock_timeout = '3s';
alter table public.flow_item_asks validate constraint flow_item_asks_kind_check;
