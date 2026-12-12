-- audit_20261211_flow_items_kind_sneaker_validate
--
-- Validates the two kind CHECKs added NOT VALID by audit_20261211_flow_items_kind_sneaker.
-- VALIDATE CONSTRAINT takes SHARE UPDATE EXCLUSIVE: reads and writes continue during the scan.
-- Revert: nothing to undo (a validated CHECK equals the NOT VALID one plus a proof).

set local lock_timeout = '3s';

alter table public.flow_items validate constraint flow_items_kind_check;
alter table public.flow_item_sales validate constraint flow_item_sales_kind_check;
