-- audit_20261128_mfl_ballerz_item_grain_collections
--
-- Trevor 2026-11-28 1:46 PM PT: "do it all and figure out how we can go live with both
-- collections" — MFL (Metaverse Football League) and BALLERZ, both on Flow.
-- Scoping: Project doc claude/mfl-ballerz-scoping-2026-11-28.md (on-chain demand check).
--
-- Both are ITEM-grain collections: every NFT is one of a kind (an MFL player / club,
-- a Ballerz avatar), with no edition and no serial. So they get their own item tables
-- instead of `editions` / `sales`, which assume an edition per row. One shared
-- schema serves both, and one ingest lane writes both (lane budget, strategy 11-22).
--
--  * collections rows: is_active = false until go-live (the registry entry is
--    published:false too). Flipping both is the launch step.
--  * flow_items          one row per NFT we have seen: traits as read from its holder's
--                        collection (MetadataViews.Traits), holder, read stamps.
--  * flow_item_sales     one row per purchased listing / accepted offer on Dapper's
--                        NFTStorefront v1, NFTStorefrontV2 or OffersV2. Price in USD
--                        (DUC / FUT are $1-pegged). Traits AT SALE are copied in when
--                        the ingest read them from the buyer; NULL = not read (never a
--                        default) and traits_source says which read it came from.
--  * mfl_pack_templates  MFLPackTemplate.getPackTemplates() (public on chain).
--  * ballerz_templates   Gaia sets 1-3 (the three sets named "Ballerz"): one template per
--                        Baller #, public via Gaia.getTemplateMetaData.
--
-- Revert: DROP TABLE public.flow_item_sales, public.flow_items, public.mfl_pack_templates,
-- public.ballerz_templates; DELETE FROM public.event_cursor WHERE id = 'flow-items-indexer';
-- DELETE FROM public.collections WHERE slug IN ('mfl','ballerz') (nothing else references them).
-- No function is created in this file.

insert into public.collections (id, slug, name, chain, contract_address, is_active, hobby)
values
  ('46701f87-dc58-4edd-b38a-7b44d7acf6d4', 'mfl', 'MFL', 'flow', 'A.8ebcbfd516b1da27.MFLPlayer', false, 'soccer'),
  ('8ea6e910-7755-4130-8372-59693ee9b187', 'ballerz', 'BALLERZ', 'flow', 'A.8b148183c28ff88f.Gaia', false, 'basketball')
on conflict (id) do nothing;

create table if not exists public.flow_items (
  collection_id     uuid    not null references public.collections(id),
  kind              text    not null check (kind in ('player', 'club', 'pack', 'baller')),
  nft_id            bigint  not null,
  name              text,
  image_url         text,
  traits            jsonb,
  overall           integer,
  positions         text[],
  division          integer,
  pack_template_id  bigint,
  template_id       bigint,
  holder_address    text,
  holder_checked_at timestamptz,
  traits_read_at    timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  primary key (collection_id, kind, nft_id)
);
comment on table public.flow_items is
  'Item-grain Flow NFTs (MFL players/clubs/packs, Ballerz). traits NULL = never read; holder_checked_at NULL = holder unknown. Written by /api/flow-items-indexer and the 2026-11-28 backfill.';

create index if not exists flow_items_overall_idx on public.flow_items (collection_id, kind, overall) where overall is not null;
create index if not exists flow_items_holder_idx on public.flow_items (holder_address) where holder_address is not null;

create table if not exists public.flow_item_sales (
  id                bigserial primary key,
  collection_id     uuid    not null references public.collections(id),
  kind              text    not null check (kind in ('player', 'club', 'pack', 'baller')),
  nft_id            bigint  not null,
  price_usd         numeric(14, 2) not null check (price_usd >= 0),
  currency          text    not null,
  venue             text    not null check (venue in ('dapper_storefront_v1', 'dapper_storefront_v2', 'dapper_offers_v2', 'flowty_storefront_v2')),
  is_primary        boolean not null,
  seller_address    text,
  buyer_address     text,
  transaction_hash  text    not null,
  block_height      bigint  not null,
  sold_at           timestamptz not null,
  overall_at_sale   integer,
  positions_at_sale text[],
  division_at_sale  integer,
  pack_template_id  bigint,
  traits_source     text check (traits_source in ('buyer_read_at_ingest', 'holder_read_later')),
  ingested_at       timestamptz not null default now(),
  unique (transaction_hash, kind, nft_id)
);
comment on table public.flow_item_sales is
  'Item-grain Flow sales (MFL, Ballerz) from Dapper NFTStorefront v1/v2 and OffersV2. *_at_sale NULL = traits not read (traits_source NULL). is_primary = seller is the publisher (MFL treasury 0x15e71a9f7fe7d53d).';

create index if not exists flow_item_sales_recent_idx on public.flow_item_sales (collection_id, sold_at desc);
create index if not exists flow_item_sales_item_idx on public.flow_item_sales (collection_id, kind, nft_id, sold_at desc);
create index if not exists flow_item_sales_comp_idx on public.flow_item_sales (collection_id, kind, overall_at_sale, sold_at desc) where overall_at_sale is not null;

create table if not exists public.mfl_pack_templates (
  id              bigint primary key,
  name            text not null,
  description     text,
  max_supply      integer,
  current_supply  integer,
  is_openable     boolean,
  image_url       text,
  type            text,
  slots           jsonb,
  read_at         timestamptz not null default now()
);

create table if not exists public.ballerz_templates (
  template_id   bigint primary key,
  set_id        bigint not null,
  baller_number integer,
  title         text,
  team          text,
  role          text,
  body          text,
  hair          text,
  jersey        text,
  accessories   text,
  jersey_number text,
  shooting      integer,
  playmaking    integer,
  defense       integer,
  dunks         integer,
  image_url     text,
  metadata      jsonb not null,
  read_at       timestamptz not null default now()
);
create index if not exists ballerz_templates_number_idx on public.ballerz_templates (baller_number);

-- Public market data, read-only to clients; only service_role writes.
alter table public.flow_items enable row level security;
alter table public.flow_item_sales enable row level security;
alter table public.mfl_pack_templates enable row level security;
alter table public.ballerz_templates enable row level security;

revoke all on public.flow_items, public.flow_item_sales, public.mfl_pack_templates, public.ballerz_templates from anon, authenticated;
grant select on public.flow_items, public.flow_item_sales, public.mfl_pack_templates, public.ballerz_templates to anon, authenticated;
revoke all on sequence public.flow_item_sales_id_seq from anon, authenticated;

create policy flow_items_read on public.flow_items for select to anon, authenticated using (true);
create policy flow_item_sales_read on public.flow_item_sales for select to anon, authenticated using (true);
create policy mfl_pack_templates_read on public.mfl_pack_templates for select to anon, authenticated using (true);
create policy ballerz_templates_read on public.ballerz_templates for select to anon, authenticated using (true);

-- Live ingest starts at the sealed height read 2026-11-28 ~1:35 PM PT; the history
-- before it is filled by the one-off backfill (ledger 2026-11-28).
insert into public.event_cursor (id, last_processed_block, updated_at)
values ('flow-items-indexer', 172646057, now())
on conflict (id) do nothing;
