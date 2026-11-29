-- audit_20261128_mfl_player_deliveries_pk
--
-- One MFL distribution tx may deliver to more than one recipient, so a delivery is keyed by
-- (delivery_tx, to_address), not the tx alone. The table was created minutes earlier
-- (20261129050000) and held 0 rows when this ran (2026-11-28 ~9:20 PM PT).
-- Revert: alter table public.mfl_player_deliveries drop constraint mfl_player_deliveries_pkey, add primary key (delivery_tx);

set local lock_timeout = '3s';
alter table public.mfl_player_deliveries drop constraint if exists mfl_player_deliveries_pkey;
alter table public.mfl_player_deliveries add constraint mfl_player_deliveries_pkey primary key (delivery_tx, to_address);
