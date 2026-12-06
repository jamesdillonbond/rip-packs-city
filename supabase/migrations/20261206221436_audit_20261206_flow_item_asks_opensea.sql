-- audit_20261206_flow_item_asks_opensea
--
-- Live asks for item-grain NFTs on a venue RPC reads item by item. First user: BALLERZ bridged
-- to Flow EVM and listed on OpenSea (lib/flow-items/evm.ts, runBallerzOpenSeaAsks). A Seaport
-- listing is a signed order OpenSea holds, not a chain event, and OpenSea's API needs a key RPC
-- does not have; OpenSea's own item page states the ask in schema.org data. Read 12-06: 17
-- Ballerz on EVM, one listed (Baller #1749, 50,000 FLOW).
-- New table, service-role only (RLS on, no anon / authenticated grant); read server-side.
-- Revert: drop table public.flow_item_asks;
-- No function is created in this file.

create table if not exists public.flow_item_asks (
  collection_id uuid not null references public.collections(id),
  kind text not null check (kind in ('player', 'club', 'pack', 'baller')),
  nft_id bigint not null,
  venue text not null check (venue in ('opensea_flow_evm')),
  -- The venue's own dollar figure for the ask, and the ask in the token it is listed in.
  price_usd numeric check (price_usd >= 0),
  price_native numeric check (price_native > 0),
  currency text,
  seller_name text,
  expires_at timestamptz,
  venue_url text not null,
  first_seen_at timestamptz not null default now(),
  -- The last read of the venue's page that showed this ask. A reader must gate on its age.
  last_seen_at timestamptz not null,
  primary key (collection_id, kind, nft_id, venue)
);
alter table public.flow_item_asks enable row level security;
revoke all on public.flow_item_asks from public, anon, authenticated;
grant select, insert, update, delete on public.flow_item_asks to service_role;
comment on table public.flow_item_asks is
  'Live asks for item-grain NFTs on a venue RPC reads item by item (2026-12-06: BALLERZ on OpenSea, Flow EVM). A row is an ask the venue page showed at last_seen_at; it is deleted when a later read of that page shows none. Not public; read server-side.';
