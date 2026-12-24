-- DB invariant: the UFC Strike Aptos change feed — ufc_aptos_feed_apply (events -> holders, counts, listings, queue)
-- and ufc_aptos_market_tx_book (one marketplace transaction -> a listing or a sale). Migration:
-- supabase/migrations/20261224165949_audit_20261224_ufc_aptos_change_feed.sql (the DDL below is a VERBATIM copy; __tests__/db-invariants-drift-guard.test.ts).
-- Claims:
--   F1. a changed Moment takes the indexer's CURRENT owner, and a re-read window changes nothing;
--   F2. a Moment with no owner row is burned and leaves the census; one with no reading, or two owners, is left alone;
--   F3. an older answer never overwrites a newer one;
--   F4. touched editions' token / holder / store counts are recounted;
--   F5. a listing ends when its Moment leaves the listing object;
--   F6. a purchase function nobody taught the lane is named;
--   B1. an accepted offer books the party that PAID as buyer (the script had it reversed);
--   B2. a sale on a day with no APT close waits, writes nothing, and books once the close exists;
--   B3. booking twice writes one sale;
--   B4. a listing already gone is not published as an ask.
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE TABLE ufc_aptos_collections (aptos_collection_id text primary key, edition_id uuid, census_tokens int, holders int, issuer_held int, holders_read_at timestamptz);
CREATE TABLE ufc_aptos_census (token_data_id text primary key, aptos_collection_id text, edition_id uuid, owner_address text, serial_number int, read_at timestamptz, last_tx_version bigint, last_tx_at timestamptz);
CREATE TABLE ufc_aptos_listings (listing_address text, token_data_id text, aptos_collection_id text, edition_id uuid, serial_number int, kind text, marketplace text, price_apt numeric, bundle_price_apt numeric, seller text, listed_version bigint, listed_at timestamptz, last_checked_at timestamptz, primary key (listing_address, token_data_id));
CREATE TABLE apt_usd_daily (day date primary key, usd numeric);
CREATE TABLE sales (id uuid default gen_random_uuid(), edition_id uuid not null, collection_id uuid, collection text, serial_number int, nft_id text, price_native numeric, currency text, price_usd numeric not null, buyer_address text, seller_address text, marketplace text, transaction_hash text, sold_at timestamptz not null, source text);
create table public.ufc_aptos_token_events (
  tx_version          bigint not null,
  event_index         bigint not null,
  event_at            timestamptz not null,
  entry_fn            text,                         -- "marketplace::buy", "issuer::mint_for" (address dropped)
  module_address      text,
  token_data_id       text not null,
  aptos_collection_id text,
  edition_id          uuid,
  serial_number       integer,
  from_address        text,
  to_address          text,
  recorded_at         timestamptz not null default now(),
  primary key (tx_version, event_index)
);
create table public.ufc_aptos_market_txs (
  tx_version   bigint primary key,
  event_at     timestamptz not null,
  entry_fn     text not null,
  kind         text not null check (kind in ('list', 'sale')),
  tokens       int not null default 1,
  status       text not null default 'pending'
               check (status in ('pending', 'requested', 'await_close', 'booked', 'skipped', 'error')),
  request_id   bigint,
  requested_at timestamptz,
  attempts     int not null default 0,
  tx_hash      text,
  price_apt    numeric,                             -- the whole transaction's price (a bundle has one price)
  buyer        text,
  seller       text,
  note         text,
  booked_at    timestamptz
);

-- >>> BEGIN verbatim ufc_aptos_addr (keep byte-identical to the migration) >>>
CREATE OR REPLACE FUNCTION public.ufc_aptos_addr(p jsonb)
RETURNS text
LANGUAGE sql IMMUTABLE
SET search_path TO 'pg_catalog', 'public'
AS $function$
  select case when s ~ '^[0-9a-f]{1,64}$' then '0x' || lpad(s, 64, '0') end
    from (select regexp_replace(lower(coalesce(case when jsonb_typeof(p) = 'object' then p->>'inner' else p #>> '{}' end, '')), '^0x', '') s) x
$function$;
-- <<< END verbatim ufc_aptos_addr <<<

-- >>> BEGIN verbatim ufc_aptos_feed_apply (keep byte-identical to the migration) >>>
CREATE OR REPLACE FUNCTION public.ufc_aptos_feed_apply(p_rows jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_events  int := 0;
  v_moved   int := 0;
  v_burned  int := 0;
  v_ended   int := 0;
  v_market  int := 0;
  v_unread  int := 0;
  v_unmapped int := 0;
  v_unknown text;
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'ufc_aptos_feed_apply: rows must be an array';
  end if;

  -- 1. the log (a re-read window inserts nothing twice)
  insert into public.ufc_aptos_token_events (tx_version, event_index, event_at, entry_fn, module_address, token_data_id,
                                             aptos_collection_id, edition_id, serial_number, from_address, to_address)
  select (r->>'transaction_version')::bigint, (r->>'event_index')::bigint,
         ((r->>'transaction_timestamp') || 'Z')::timestamptz,
         nullif(substring(r->>'entry_function_id_str' from '^0x[0-9a-fA-F]+::(.+)$'), ''),
         substring(r->>'entry_function_id_str' from '^(0x[0-9a-fA-F]+)::'),
         r->>'token_data_id', r->'current_token_data'->>'collection_id', c.edition_id,
         nullif(substring(r->'current_token_data'->'token_properties'->>'Serial Number' from '^[0-9]{1,9}$'), '')::int,
         r->>'from_address', r->>'to_address'
    from jsonb_array_elements(p_rows) r
    left join public.ufc_aptos_collections c on c.aptos_collection_id = r->'current_token_data'->>'collection_id'
   where r->>'token_data_id' is not null
  on conflict (tx_version, event_index) do nothing;
  get diagnostics v_events = row_count;

  -- 2. who holds each changed Moment NOW: the owner row the indexer sent with the event, never the event itself.
  --    One owner = held. No owner row = burned. No token row, or two owners = not a reading: nothing is written.
  select count(distinct r->>'token_data_id') into v_unread
    from jsonb_array_elements(p_rows) r
   where coalesce(jsonb_typeof(r->'current_token_data'->'current_token_ownerships'), '') <> 'array'
      or jsonb_array_length(r->'current_token_data'->'current_token_ownerships') > 1;
  select count(distinct r->'current_token_data'->>'collection_id') into v_unmapped
    from jsonb_array_elements(p_rows) r
   where r->'current_token_data'->>'collection_id' is not null
     and not exists (select 1 from public.ufc_aptos_collections c where c.aptos_collection_id = r->'current_token_data'->>'collection_id');

  with latest as (
    select distinct on (r->>'token_data_id')
           r->>'token_data_id' tok, r->'current_token_data'->>'collection_id' coll,
           nullif(substring(r->'current_token_data'->'token_properties'->>'Serial Number' from '^[0-9]{1,9}$'), '')::int ser,
           r->'current_token_data'->'current_token_ownerships'->0 own,
           ((r->>'transaction_timestamp') || 'Z')::timestamptz at, (r->>'transaction_version')::bigint ver
      from jsonb_array_elements(p_rows) r
     where jsonb_typeof(r->'current_token_data'->'current_token_ownerships') = 'array'
       and jsonb_array_length(r->'current_token_data'->'current_token_ownerships') = 1
     order by r->>'token_data_id', (r->>'transaction_version')::bigint desc, (r->>'event_index')::bigint desc)
  insert into public.ufc_aptos_census as t (token_data_id, aptos_collection_id, edition_id, owner_address, serial_number,
                                            read_at, last_tx_version, last_tx_at)
  select l.tok, l.coll, c.edition_id, l.own->>'owner_address', l.ser, now(),
         coalesce((l.own->>'last_transaction_version')::bigint, l.ver), l.at
    from latest l
    join public.ufc_aptos_collections c on c.aptos_collection_id = l.coll
   where l.own->>'owner_address' is not null
  on conflict (token_data_id) do update
     set owner_address = excluded.owner_address, serial_number = coalesce(excluded.serial_number, t.serial_number),
         read_at = excluded.read_at, last_tx_version = excluded.last_tx_version, last_tx_at = excluded.last_tx_at
   where t.last_tx_version is null or excluded.last_tx_version > t.last_tx_version
      or (excluded.last_tx_version = t.last_tx_version and excluded.owner_address <> t.owner_address);
  get diagnostics v_moved = row_count;

  delete from public.ufc_aptos_census t
   using (select distinct r->>'token_data_id' tok
            from jsonb_array_elements(p_rows) r
           where jsonb_typeof(r->'current_token_data'->'current_token_ownerships') = 'array'
             and jsonb_array_length(r->'current_token_data'->'current_token_ownerships') = 0) g
   where t.token_data_id = g.tok;
  get diagnostics v_burned = row_count;

  -- 3. each touched edition's counts, recounted from the census (what the full walk used to write)
  update public.ufc_aptos_collections c
     set census_tokens = n.tokens, holders = n.holders, issuer_held = n.own, holders_read_at = now()
    from (select t.coll, count(x.token_data_id)::int tokens, count(distinct x.owner_address)::int holders,
                 (count(*) filter (where x.owner_address in (
                    '0x8a94446716e60160571b930bd1097b31c7788decbe4d375802bebfc79d928e7f',
                    '0x80f686c7bba12a0fce839ff160cb69774715497288996b861528727ccd256cdb')))::int own
            from (select distinct r->'current_token_data'->>'collection_id' coll from jsonb_array_elements(p_rows) r) t
            left join public.ufc_aptos_census x on x.aptos_collection_id = t.coll
           group by t.coll) n
   where c.aptos_collection_id = n.coll
     and (c.census_tokens, c.holders, c.issuer_held) is distinct from (n.tokens, n.holders, n.own);

  -- 4. a listing ends when its Moment leaves the listing object (sold, unlisted, or re-listed in a new one)
  delete from public.ufc_aptos_listings l
   using public.ufc_aptos_census t
   where t.token_data_id = l.token_data_id
     and t.owner_address <> l.listing_address
     and t.last_tx_version > coalesce(l.listed_version, 0)
     and l.token_data_id in (select r->>'token_data_id' from jsonb_array_elements(p_rows) r);
  get diagnostics v_ended = row_count;

  -- 5. marketplace transactions whose own event carries a price
  insert into public.ufc_aptos_market_txs (tx_version, event_at, entry_fn, kind, tokens)
  select e.tx_version, min(e.event_at), min(e.entry_fn),
         case when min(e.entry_fn) in ('marketplace::list', 'bundles::list_bundle') then 'list' else 'sale' end,
         count(distinct e.token_data_id)
    from public.ufc_aptos_token_events e
   where e.tx_version in (select distinct (r->>'transaction_version')::bigint from jsonb_array_elements(p_rows) r)
     and ((e.module_address = '0xe7201624dc99aee9a6d5f6e9bb3cf2061c4facc92e2aa0c05bf9057508deee77'
           and e.entry_fn in ('marketplace::list', 'bundles::list_bundle', 'marketplace::buy', 'bundles::buy_bundle', 'offers::accept'))
       or (e.module_address = '0xe11c12ec495f3989c35e1c6a0af414451223305b579291fc8f3d9d0575a23c26'
           and e.entry_fn in ('markets_v2::buy_tokens_v2', 'biddings_v2::accept_collection_bid',
                              'biddings_v2::unlist_and_accept_collection_bid', 'biddings_v2::accept_token_bid')))
   group by e.tx_version
  on conflict (tx_version) do nothing;
  get diagnostics v_market = row_count;

  -- 6. a purchase-shaped function nobody has taught this lane is a NEW venue: named, so the run reads as failed.
  select string_agg(distinct e.module_address || '::' || e.entry_fn, ', ') into v_unknown
    from public.ufc_aptos_token_events e
   where e.tx_version in (select distinct (r->>'transaction_version')::bigint from jsonb_array_elements(p_rows) r)
     and e.entry_fn ~* '::[a-z_]*(buy|purchase|accept|fill|sell)'
     and not exists (select 1 from public.ufc_aptos_market_txs m where m.tx_version = e.tx_version);

  return jsonb_build_object('events', v_events, 'moments_written', v_moved, 'burned', v_burned, 'listings_ended', v_ended,
                            'market_txs', v_market, 'unread', v_unread, 'unmapped_collections', v_unmapped,
                            'unknown_purchase_fns', v_unknown);
end
$function$;
-- <<< END verbatim ufc_aptos_feed_apply <<<

-- >>> BEGIN verbatim ufc_aptos_market_tx_book (keep byte-identical to the migration) >>>
CREATE OR REPLACE FUNCTION public.ufc_aptos_market_tx_book(p_version bigint, p_tx jsonb)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  c_ufc      constant uuid := '9b4824a8-736d-4a96-b450-8dcc0c46b023';
  c_rarible  constant text := '0xe7201624dc99aee9a6d5f6e9bb3cf2061c4facc92e2aa0c05bf9057508deee77';
  c_tradeport constant text := '0xe11c12ec495f3989c35e1c6a0af414451223305b579291fc8f3d9d0575a23c26';
  m          public.ufc_aptos_market_txs%rowtype;
  v_at       timestamptz;
  v_hash     text;
  v_ev       jsonb;
  v_octas    numeric;
  v_buyer    text;
  v_seller   text;
  v_note     text;
  v_rate     numeric;
  v_status   text;
  v_tok      record;
  v_n        int := 0;
  v_rows     int;
begin
  select * into m from public.ufc_aptos_market_txs where tx_version = p_version for update;
  if not found then
    raise exception 'ufc_aptos_market_tx_book: v% is not queued', p_version;
  end if;
  if (p_tx->>'version')::bigint is distinct from p_version or jsonb_typeof(p_tx->'events') <> 'array' then
    raise exception 'ufc_aptos_market_tx_book: v% answered with another transaction', p_version;
  end if;
  v_hash := p_tx->>'hash';
  -- milliseconds, exactly as the script stores it: sold_at is part of the sales dedupe key
  v_at := date_trunc('milliseconds', to_timestamp((p_tx->>'timestamp')::numeric / 1000000));

  if (p_tx->>'success') is distinct from 'true' then
    v_status := 'skipped'; v_note := 'failed transaction';

  elsif m.kind = 'list' then
    select e into v_ev from jsonb_array_elements(p_tx->'events') e
     where e->>'type' ~ ('^' || c_rarible || '::(marketplace::Listed|bundles::\w*Listed)$') limit 1;
    v_octas := nullif(v_ev->'data'->>'price', '')::numeric;
    v_seller := coalesce(public.ufc_aptos_addr(v_ev->'data'->'seller'), public.ufc_aptos_addr(p_tx->'sender'));
    if v_octas is null then
      v_status := 'skipped'; v_note := 'no price in the listing event';
    else
      -- only what is STILL in the listing object: a Moment sold or unlisted since is not an ask
      insert into public.ufc_aptos_listings as l (listing_address, token_data_id, aptos_collection_id, edition_id, serial_number,
             kind, marketplace, price_apt, bundle_price_apt, seller, listed_version, listed_at, last_checked_at)
      select distinct on (e.to_address, e.token_data_id) e.to_address, e.token_data_id, e.aptos_collection_id, e.edition_id, e.serial_number,
             case when m.entry_fn = 'bundles::list_bundle' then 'bundle' else 'single' end, 'rarible',
             case when m.entry_fn = 'bundles::list_bundle' then null else v_octas / 1e8 end,
             case when m.entry_fn = 'bundles::list_bundle' then v_octas / 1e8 end,
             v_seller, p_version, v_at, now()
        from public.ufc_aptos_token_events e
        join public.ufc_aptos_census t on t.token_data_id = e.token_data_id and t.owner_address = e.to_address
       where e.tx_version = p_version
       order by e.to_address, e.token_data_id, e.event_index desc
      on conflict (listing_address, token_data_id) do update
         set price_apt = excluded.price_apt, bundle_price_apt = excluded.bundle_price_apt, seller = excluded.seller,
             listed_version = excluded.listed_version, listed_at = excluded.listed_at, last_checked_at = excluded.last_checked_at;
      get diagnostics v_n = row_count;
      v_status := 'booked';
      if v_n = 0 then v_note := 'no longer listed'; end if;
    end if;

  elsif m.entry_fn = 'bundles::buy_bundle' then
    -- one price for many Moments: recorded here, never split into per-Moment sales
    select e into v_ev from jsonb_array_elements(p_tx->'events') e where e->>'type' = c_rarible || '::bundles::BundleSold' limit 1;
    v_octas := nullif(v_ev->'data'->>'price', '')::numeric;
    v_buyer := public.ufc_aptos_addr(v_ev->'data'->'buyer');
    v_seller := public.ufc_aptos_addr(v_ev->'data'->'seller');
    v_status := 'skipped'; v_note := 'bundle (no per-Moment price)';

  else
    select d.usd into v_rate from public.apt_usd_daily d where d.day = (v_at at time zone 'UTC')::date and d.usd > 0;
    for v_tok in
      select e.token_data_id, max(e.edition_id::text)::uuid edition_id, max(e.serial_number) serial_number,
             -- where the Moment ended up in THIS transaction: the buyer, whatever the event calls its parties
             (array_agg(e.to_address order by e.event_index desc) filter (where e.to_address is not null))[1] got_it
        from public.ufc_aptos_token_events e where e.tx_version = p_version group by e.token_data_id
    loop
      v_ev := null; v_octas := null;
      if m.entry_fn = 'offers::accept' then
        select e->'data' into v_ev from jsonb_array_elements(p_tx->'events') e
         where e->>'type' = c_rarible || '::offers::OfferAccepted' limit 1;
        -- APT for exactly this one Moment, in either direction; anything else is a swap
        if jsonb_array_length(coalesce(v_ev->'want_tokens', '[]'::jsonb)) = 1 and jsonb_array_length(coalesce(v_ev->'give_tokens', '[]'::jsonb)) = 0
           and public.ufc_aptos_addr(v_ev->'want_tokens'->0) = v_tok.token_data_id
           and coalesce((v_ev->>'give_apt')::numeric, 0) > 0 and coalesce((v_ev->>'want_apt')::numeric, 0) = 0 then
          v_octas := (v_ev->>'give_apt')::numeric;
          v_buyer := public.ufc_aptos_addr(v_ev->'proposer'); v_seller := public.ufc_aptos_addr(v_ev->'counterparty');
        elsif jsonb_array_length(coalesce(v_ev->'give_tokens', '[]'::jsonb)) = 1 and jsonb_array_length(coalesce(v_ev->'want_tokens', '[]'::jsonb)) = 0
           and public.ufc_aptos_addr(v_ev->'give_tokens'->0) = v_tok.token_data_id
           and coalesce((v_ev->>'want_apt')::numeric, 0) > 0 and coalesce((v_ev->>'give_apt')::numeric, 0) = 0 then
          v_octas := (v_ev->>'want_apt')::numeric;
          v_buyer := public.ufc_aptos_addr(v_ev->'counterparty'); v_seller := public.ufc_aptos_addr(v_ev->'proposer');
        else
          v_note := 'offer swap (Moments on both sides, or several)';
        end if;
      else
        select e->'data' into v_ev from jsonb_array_elements(p_tx->'events') e
         where (e->>'type' like c_rarible || '::%' or e->>'type' like c_tradeport || '::%')
           and e->'data'->>'price' is not null and public.ufc_aptos_addr(e->'data'->'token') = v_tok.token_data_id limit 1;
        v_octas := nullif(v_ev->>'price', '')::numeric;
        v_buyer := public.ufc_aptos_addr(coalesce(v_ev->'buyer', v_ev->'bid_buyer'));
        v_seller := public.ufc_aptos_addr(coalesce(v_ev->'seller', v_ev->'bid_seller'));
        if v_octas is null then v_note := 'no marketplace price for the Moment'; end if;
      end if;
      continue when v_octas is null or v_octas <= 0;
      -- the chain's transfer settles who bought it
      if v_tok.got_it is not null and v_buyer is distinct from v_tok.got_it then
        if v_seller = v_tok.got_it then v_seller := v_buyer; end if;
        v_buyer := v_tok.got_it;
      end if;
      if v_tok.edition_id is null then v_note := 'edition not mapped'; continue; end if;

      if v_rate is null then
        -- the day is still open: keep the sale queued for its close instead of dropping it (12-13 -> 12-17 lost 14)
        update public.ufc_aptos_market_txs
           set status = 'await_close', tx_hash = v_hash, price_apt = v_octas / 1e8, buyer = v_buyer, seller = v_seller, note = null
         where tx_version = p_version;
        return 'await_close';
      end if;

      insert into public.sales (edition_id, collection_id, collection, serial_number, nft_id, price_native, currency, price_usd,
                                buyer_address, seller_address, marketplace, transaction_hash, sold_at, source)
      select v_tok.edition_id, c_ufc, 'ufc_strike', v_tok.serial_number, v_tok.token_data_id, v_octas / 1e8, 'APT',
             round(v_octas / 1e8 * v_rate, 2), v_buyer, v_seller,
             case when m.entry_fn ~ '^(markets_v2|biddings_v2)::' then 'tradeport' else 'rarible' end, v_hash, v_at, 'aptos_indexer_v1'
       where not exists (select 1 from public.sales s
                          where s.transaction_hash = v_hash and s.nft_id = v_tok.token_data_id
                            and s.sold_at between v_at - interval '1 minute' and v_at + interval '1 minute');
      get diagnostics v_rows = row_count;
      v_n := v_n + 1;
      if v_rows = 0 then v_note := 'already recorded'; else v_note := null; end if;
    end loop;
    v_status := case when v_n > 0 then 'booked' else 'skipped' end;
  end if;

  update public.ufc_aptos_market_txs
     set status = v_status, tx_hash = v_hash, price_apt = v_octas / 1e8, buyer = v_buyer, seller = v_seller,
         note = v_note, booked_at = clock_timestamp()
   where tx_version = p_version;
  return v_status;
end
$function$;
-- <<< END verbatim ufc_aptos_market_tx_book <<<

-- fixtures: S = UFC Strike's store, C = a collector, L = a listing object; T1..T4 = Moments
CREATE FUNCTION pg_temp.a(c text) RETURNS text LANGUAGE sql AS $$ select '0x' || repeat(c, 64) $$;
CREATE FUNCTION pg_temp.s() RETURNS text LANGUAGE sql AS $$ select '0x8a94446716e60160571b930bd1097b31c7788decbe4d375802bebfc79d928e7f' $$;
CREATE FUNCTION pg_temp.ev(v bigint, i int, fn text, tok text, f text, t text, owners jsonb) RETURNS jsonb LANGUAGE sql AS $$
  select jsonb_build_object('transaction_version', v, 'event_index', i, 'transaction_timestamp', '2026-12-15T18:03:07.537', 'entry_function_id_str', fn,
    'from_address', f, 'to_address', t, 'token_data_id', tok,
    'current_token_data', jsonb_build_object('collection_id', pg_temp.a('c'), 'token_properties', '{"Serial Number":"93"}'::jsonb, 'current_token_ownerships', owners)) $$;
CREATE FUNCTION pg_temp.own(o text, v bigint) RETURNS jsonb LANGUAGE sql AS $$ select jsonb_build_array(jsonb_build_object('owner_address', o, 'last_transaction_version', v)) $$;
\set R '0xe7201624dc99aee9a6d5f6e9bb3cf2061c4facc92e2aa0c05bf9057508deee77'
INSERT INTO ufc_aptos_collections VALUES (pg_temp.a('c'), '00000000-0000-0000-0000-0000000000ed');
INSERT INTO ufc_aptos_census VALUES
  (pg_temp.a('1'), pg_temp.a('c'), '00000000-0000-0000-0000-0000000000ed', pg_temp.a('9'), 93, now()),
  (pg_temp.a('2'), pg_temp.a('c'), '00000000-0000-0000-0000-0000000000ed', pg_temp.a('b'), 2, now()),
  (pg_temp.a('3'), pg_temp.a('c'), '00000000-0000-0000-0000-0000000000ed', pg_temp.a('b'), 3, now());
INSERT INTO ufc_aptos_listings VALUES (pg_temp.a('9'), pg_temp.a('1'), pg_temp.a('c'), '00000000-0000-0000-0000-0000000000ed', 93, 'single', 'rarible', 60, null, pg_temp.s(), 50, now(), now());

-- v100: T1's listing is cancelled into the store and handed to the collector (a real accepted offer); T2 burned; T3 unreadable
CREATE TEMP TABLE r1 AS SELECT jsonb_build_array(
  pg_temp.ev(100, 0, :'R' || '::offers::accept', pg_temp.a('1'), pg_temp.a('9'), pg_temp.s(), pg_temp.own(pg_temp.a('d'), 100)),
  pg_temp.ev(100, 2, :'R' || '::offers::accept', pg_temp.a('1'), pg_temp.s(), pg_temp.a('d'), pg_temp.own(pg_temp.a('d'), 100)),
  pg_temp.ev(101, 0, pg_temp.a('e') || '::issuer::burn', pg_temp.a('2'), pg_temp.a('b'), null, '[]'::jsonb),
  pg_temp.ev(102, 0, '0x1::object::transfer', pg_temp.a('3'), pg_temp.a('b'), pg_temp.a('d'), pg_temp.own(pg_temp.a('b'), 1) || pg_temp.own(pg_temp.a('d'), 2))) j;
CREATE TEMP TABLE a1 AS SELECT ufc_aptos_feed_apply(j) r FROM r1;
SELECT _assert_eq((SELECT owner_address FROM ufc_aptos_census WHERE token_data_id = pg_temp.a('1')), pg_temp.a('d'), 'F1 the current owner is stored');
SELECT _assert((SELECT count(*) = 0 FROM ufc_aptos_census WHERE token_data_id = pg_temp.a('2')), 'F2 a burned Moment leaves the census');
SELECT _assert_eq((SELECT owner_address FROM ufc_aptos_census WHERE token_data_id = pg_temp.a('3')), pg_temp.a('b'), 'F2 two owners is not a reading');
SELECT _assert_eq((SELECT r->>'unread' FROM a1), '1', 'F2 the unreadable Moment is counted');
SELECT _assert_eq((SELECT concat_ws('/', census_tokens, holders, issuer_held) FROM ufc_aptos_collections), '2/2/0', 'F4 the edition is recounted');
SELECT _assert((SELECT count(*) = 0 FROM ufc_aptos_listings), 'F5 the listing ended with the sale');
SELECT _assert((SELECT (ufc_aptos_feed_apply(j)->>'moments_written')::int = 0 FROM r1), 'F1 a re-read window writes nothing');
SELECT _assert((SELECT count(*) = 4 FROM ufc_aptos_token_events), 'F1 a re-read window logs nothing twice');
SELECT ufc_aptos_feed_apply(jsonb_build_array(pg_temp.ev(99, 0, '0x1::object::transfer', pg_temp.a('1'), pg_temp.a('b'), pg_temp.a('b'), pg_temp.own(pg_temp.a('b'), 99))));
SELECT _assert_eq((SELECT owner_address FROM ufc_aptos_census WHERE token_data_id = pg_temp.a('1')), pg_temp.a('d'), 'F3 an older answer does not win');
SELECT _assert((SELECT ufc_aptos_feed_apply(jsonb_build_array(pg_temp.ev(110, 0, pg_temp.a('f') || '::market_v9::buy_now', pg_temp.a('3'), pg_temp.a('b'), pg_temp.a('d'), pg_temp.own(pg_temp.a('d'), 110))))->>'unknown_purchase_fns' LIKE '%market_v9::buy_now'), 'F6 an unknown purchase function is named');

-- the offer: the collector gave 50 APT for the Moment
CREATE TEMP TABLE t1 AS SELECT jsonb_build_object('version', '100', 'hash', '0xabc', 'success', true, 'timestamp', '1797357787537646', 'sender', pg_temp.s(), 'events',
  jsonb_build_array(jsonb_build_object('type', :'R' || '::offers::OfferAccepted', 'data', jsonb_build_object('proposer', pg_temp.a('d'), 'counterparty', pg_temp.s(),
    'give_apt', '5000000000', 'want_apt', '0', 'give_tokens', '[]'::jsonb, 'want_tokens', jsonb_build_array(pg_temp.a('1')))))) j;
SELECT _assert_eq((SELECT ufc_aptos_market_tx_book(100, j) FROM t1), 'await_close', 'B2 no close for the day: the sale waits');
SELECT _assert((SELECT count(*) = 0 FROM sales), 'B2 and nothing is written');
INSERT INTO apt_usd_daily SELECT (to_timestamp(1797357787) at time zone 'UTC')::date, 0.30;
SELECT _assert_eq((SELECT ufc_aptos_market_tx_book(100, j) FROM t1), 'booked', 'B2 booked once the close exists');
SELECT _assert((SELECT buyer_address = pg_temp.a('d') AND seller_address = pg_temp.s() AND price_native = 50 AND price_usd = 15.00 AND serial_number = 93 FROM sales), 'B1 the party that paid is the buyer');
SELECT ufc_aptos_market_tx_book(100, j) FROM t1;
SELECT _assert((SELECT count(*) = 1 FROM sales), 'B3 booking twice writes one sale');

-- a listing whose Moment has already moved on
SELECT ufc_aptos_feed_apply(jsonb_build_array(pg_temp.ev(120, 0, :'R' || '::marketplace::list', pg_temp.a('3'), pg_temp.a('d'), pg_temp.a('8'), pg_temp.own(pg_temp.a('7'), 125))));
SELECT ufc_aptos_market_tx_book(120, jsonb_build_object('version', '120', 'hash', '0xdef', 'success', true, 'timestamp', '1797357787537646', 'sender', pg_temp.a('d'), 'events',
  jsonb_build_array(jsonb_build_object('type', :'R' || '::marketplace::Listed', 'data', jsonb_build_object('price', '95000000', 'seller', pg_temp.a('d'), 'token', pg_temp.a('3'))))));
SELECT _assert((SELECT count(*) = 0 FROM ufc_aptos_listings), 'B4 a listing already gone is not an ask');

ROLLBACK;
