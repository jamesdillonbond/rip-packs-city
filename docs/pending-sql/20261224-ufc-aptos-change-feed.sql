-- STAGED, NOT APPLIED (2026-12-24). apply_migration was refused by the session's permission check, so it waits for
-- Trevor's yes. To land: apply as `audit_20261224_ufc_aptos_change_feed`, move this file (without this block) to
-- supabase/migrations/<version>_audit_20261224_ufc_aptos_change_feed.sql, pin the functions, add the ledger entry.
-- Proven on a local Postgres 16 by replaying 12-14 -> 12-24 as the chain answered it (1,492 events, 69 marketplace
-- transactions, a simulated 408, 429 and pruned node): 0 of 1,448 owners wrong, every lost sale booked, no failed run.
--
-- audit_20261224_ufc_aptos_change_feed
--
-- UFC Strike on Aptos, kept current from a CHANGE FEED instead of full walks (Trevor 2026-12-24: "build a
-- better Aptos pipeline").
--
-- WHY (measured 2026-12-24, 7:45-8:15 AM PT):
--   * The free Aptos API credit ran out on 12-15 (ledger 12-16; Trevor declined paying). Every pass of the holder
--     census re-read all ~530k Moments (~5,300 requests) and the holdings lane re-read one wallet at a time, to
--     find the few hundred that had moved. Since 12-15 the census failed every run (574 of 591 editions stale),
--     and the holdings table lacked 159,445 Moments the census already placed in LINKED collectors' wallets
--     (542 of 2,468 linked wallets had no rows at all), so their binders were short.
--   * The indexer answers "every UFC Strike token event since version X" without a key. The whole of
--     12-14 -> 12-24 (1,492 events, 1,448 Moments) took 29 requests, and in 1,448 of 1,448 Moments the last event's
--     recipient was the current owner.
--   * scripts/ufc-aptos-sales-ingest.mjs lost sales: a sale on the still-open UTC day has no APT/USD close yet, was
--     skipped, and the cursor moved past it (14 single purchases / accepted offers 12-13 -> 12-17). And it recorded
--     accepted offers with buyer and seller swapped (the Moment moves TO the proposer who gave the APT).
--
-- WHAT, all in the database (pg_net + pg_cron, the ESPN lane's shape):
--   ufc_aptos_feed_state     one row: the cursor (version, event), the window being read, the request in flight
--   ufc_aptos_token_events   every UFC Strike token event since the feed began (mint / list / buy / offer / move)
--   ufc_aptos_market_txs     one row per marketplace transaction: its price, buyer, seller, and whether it was booked
--   ufc_aptos_feed_apply()       events -> log, ufc_aptos_census (the indexer's CURRENT owner, sent with each event),
--                                per-edition counts, listings that ended, marketplace transactions to price
--   ufc_aptos_market_tx_book()   one transaction's own event -> a listing row, or a sale (source aptos_indexer_v1,
--                                the same rows and dedupe key the script writes); a sale waits for its day's close
--   ufc_aptos_feed_tick()        pg_cron, every 5 minutes: collect the last answer, apply it, ask for the next
--
-- READERS moved onto the census: get_ufc_aptos_holdings_for_flow, ufc_aptos_holds_any, get_ufc_set_progress. A
-- Moment a collector has listed for sale sits in a listing object on chain and is counted for its seller, as the
-- leaderboard already does. ufc_aptos_holdings (the table) is no longer read or written; it is left in place.
-- ufc_aptos_census_is_complete() accepts "walked once, and the feed has been current since" beside the old
-- "walked within 4 days".
--
-- The indexer's own progress marker (processor_status token_v2_processor) bounds every window, so a lagging
-- indexer delays the feed and can never be read past.
--
-- Revert:
--   select cron.unschedule('rpc-ufc-aptos-feed');
--   delete from public.pipeline_cadence_watchlist where pipeline = 'ufc-aptos-feed';
--   re-apply get_ufc_aptos_holdings_for_flow (20261116034644), ufc_aptos_holds_any and get_ufc_set_progress
--   (20261126215716) and ufc_aptos_census_is_complete (20261206201242);
--   drop function public.ufc_aptos_feed_tick(); drop function public.ufc_aptos_market_tx_book(bigint, jsonb);
--   drop function public.ufc_aptos_feed_apply(jsonb); drop function public.ufc_aptos_addr(jsonb);
--   drop table public.ufc_aptos_market_txs; drop table public.ufc_aptos_token_events; drop table public.ufc_aptos_feed_state;
--   alter table public.ufc_aptos_census drop column last_tx_version, drop column last_tx_at;

SET LOCAL lock_timeout = '3s';

create table public.ufc_aptos_feed_state (
  id                 smallint primary key default 1 check (id = 1),
  started_version    bigint not null,
  started_at         timestamptz not null,          -- chain time of started_version: census walks after it are a valid base
  cursor_version     bigint not null,               -- everything up to (cursor_version, cursor_event) is applied
  cursor_event       bigint not null default -1,
  target_version     bigint,                        -- the window end of the request in flight
  known_head         bigint not null,               -- the indexer's own last processed version, as last reported
  window_size        bigint not null default 8000000,
  request_id         bigint,
  requested_at       timestamptz,
  caught_up_at       timestamptz,                   -- last time the cursor reached known_head
  last_ok_at         timestamptz,
  consecutive_errors int not null default 0,
  last_error         text,
  hold_until         timestamptz,                   -- after a rate-limit answer
  close_request_id   bigint,                        -- the APT/USD daily close read in flight
  close_requested_at timestamptz,
  last_logged_at     timestamptz,
  events_total       bigint not null default 0
);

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
create index ufc_aptos_token_events_at_idx on public.ufc_aptos_token_events (event_at desc);
create index ufc_aptos_token_events_token_idx on public.ufc_aptos_token_events (token_data_id, tx_version desc);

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
create index ufc_aptos_market_txs_open_idx on public.ufc_aptos_market_txs (status, tx_version)
  where status in ('pending', 'requested', 'await_close');
create index ufc_aptos_market_txs_at_idx on public.ufc_aptos_market_txs (event_at desc);

alter table public.ufc_aptos_feed_state   enable row level security;
alter table public.ufc_aptos_token_events enable row level security;
alter table public.ufc_aptos_market_txs   enable row level security;
revoke all on public.ufc_aptos_feed_state, public.ufc_aptos_token_events, public.ufc_aptos_market_txs from public, anon, authenticated;
grant all on public.ufc_aptos_feed_state, public.ufc_aptos_token_events, public.ufc_aptos_market_txs to service_role;

-- An Aptos address as the indexer spells it (0x + 64 digits). Event data drops leading zeros, and may wrap an
-- object address as {"inner": "0x…"}; comparing raw spellings skipped every 0x0… token once (2026-11-15).
CREATE OR REPLACE FUNCTION public.ufc_aptos_addr(p jsonb)
RETURNS text
LANGUAGE sql IMMUTABLE
SET search_path TO 'pg_catalog', 'public'
AS $function$
  select case when s ~ '^[0-9a-f]{1,64}$' then '0x' || lpad(s, 64, '0') end
    from (select regexp_replace(lower(coalesce(case when jsonb_typeof(p) = 'object' then p->>'inner' else p #>> '{}' end, '')), '^0x', '') s) x
$function$;
-- anon-exec: revoked (ufc_aptos_addr) — new function; revoked from PUBLIC, anon, authenticated below.
revoke execute on function public.ufc_aptos_addr(jsonb) from public, anon, authenticated;
grant execute on function public.ufc_aptos_addr(jsonb) to postgres, service_role;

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
-- anon-exec: revoked (ufc_aptos_feed_apply) — new function; revoked from PUBLIC, anon, authenticated below.
revoke execute on function public.ufc_aptos_feed_apply(jsonb) from public, anon, authenticated;
grant execute on function public.ufc_aptos_feed_apply(jsonb) to postgres, service_role;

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
-- anon-exec: revoked (ufc_aptos_market_tx_book) — new function; revoked from PUBLIC, anon, authenticated below.
revoke execute on function public.ufc_aptos_market_tx_book(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.ufc_aptos_market_tx_book(bigint, jsonb) to postgres, service_role;

CREATE OR REPLACE FUNCTION public.ufc_aptos_feed_tick()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  c_page     constant int := 100;
  c_max_win  constant bigint := 12000000;
  c_node     constant text := 'https://api.mainnet.aptoslabs.com/v1';
  c_archive  constant text := 'https://archive.mainnet.aptoslabs.com/v1';
  c_query    constant text := 'query($hi:bigint!,$v:bigint!,$e:bigint!,$c:String!){token_activities_v2(where:{transaction_version:{_gte:$v,_lte:$hi},_or:[{transaction_version:{_gt:$v}},{event_index:{_gt:$e}}],type:{_neq:"0x4::collection::MintEvent"},current_token_data:{current_collection:{creator_address:{_eq:$c}}}},order_by:[{transaction_version:asc},{event_index:asc}],limit:100){transaction_version event_index transaction_timestamp entry_function_id_str from_address to_address token_data_id current_token_data{collection_id token_properties current_token_ownerships(where:{amount:{_gt:"0"}}){owner_address last_transaction_version}}} processor_status(where:{processor:{_eq:"token_v2_processor"}}){last_success_version}}';
  v_started  timestamptz := clock_timestamp();
  s          public.ufc_aptos_feed_state%rowtype;
  r          record;
  q          record;
  b          jsonb;
  v_rows     jsonb;
  v_n        int;
  v_head     bigint;
  v_applied  jsonb;
  v_err      text;
  v_dead     text;
  v_msg      text;
  v_booked   int := 0;
  v_txerr    int := 0;
  v_live     int := 0;
  v_target   bigint;
  v_ok       boolean;
  v_unknown  text;
begin
  if not pg_try_advisory_xact_lock(hashtext('ufc_aptos_feed_tick')::bigint) then
    return jsonb_build_object('skipped', 'concurrent');
  end if;
  select * into s from public.ufc_aptos_feed_state where id = 1 for update;
  if not found then
    return jsonb_build_object('skipped', 'not started');
  end if;

  -- ── 1. the feed: collect the answer in flight ──
  if s.request_id is not null then
    select h.status_code, h.content, h.error_msg, h.timed_out into r from net._http_response h where h.id = s.request_id;
    if not found and s.requested_at > now() - interval '3 minutes' then
      return jsonb_build_object('waiting', s.request_id);
    end if;
    begin
      if r.status_code is distinct from 200 then
        raise exception 'indexer %: %', coalesce(r.status_code::text, 'no answer'), left(coalesce(r.error_msg, r.content, ''), 160);
      end if;
      b := r.content::jsonb;
      if b ? 'errors' or jsonb_typeof(b->'data'->'token_activities_v2') is distinct from 'array' then
        raise exception 'indexer: %', left(coalesce(b->>'errors', r.content), 160);
      end if;
      v_rows := b->'data'->'token_activities_v2';
      v_n := jsonb_array_length(v_rows);
      v_head := (b->'data'->'processor_status'->0->>'last_success_version')::bigint;
      if v_head is null then
        raise exception 'indexer: no processor_status';
      end if;
      v_applied := public.ufc_aptos_feed_apply(v_rows);
      if v_n >= c_page then
        s.cursor_version := (v_rows->(v_n - 1)->>'transaction_version')::bigint;
        s.cursor_event := (v_rows->(v_n - 1)->>'event_index')::bigint;
      else
        s.cursor_version := greatest(s.cursor_version, s.target_version + 1);   -- the window was read to its end
        s.cursor_event := -1;
      end if;
      s.known_head := greatest(s.known_head, v_head);
      if v_n < c_page and s.target_version >= s.known_head - 2000000 then
        s.caught_up_at := s.requested_at;           -- current as of when we asked (2M versions is about 3 hours)
      end if;
      s.window_size := least(c_max_win, (s.window_size * 1.5)::bigint);
      s.last_ok_at := now(); s.consecutive_errors := 0; s.last_error := null; s.hold_until := null;
      s.events_total := s.events_total + coalesce((v_applied->>'events')::int, 0);
      v_unknown := v_applied->>'unknown_purchase_fns';
    -- when-others-timeout-blind: intentional — record the failed answer; the cursor has not moved, so the same
    -- window is asked again. A statement_timeout kill rolls the whole tick back, which is the same outcome.
    exception when others then
      get stacked diagnostics v_msg = message_text;
      v_err := left(v_msg, 300);
      v_applied := null;
      s.consecutive_errors := s.consecutive_errors + 1;
      s.last_error := v_err;
      if v_err like '%408%' or v_err like '%Timed Out%' or v_err like '%no answer%' then
        s.window_size := greatest(500000, s.window_size / 2);      -- too wide a scan for the indexer's 10 s
      elsif v_err like 'indexer 429%' then
        s.hold_until := now() + interval '6 minutes';              -- the anonymous limit is a 5-minute window
      end if;
    end;
    s.request_id := null;
  end if;

  -- ── 2. marketplace transactions: book what was answered ──
  for q in
    select m.tx_version, m.attempts, m.requested_at, h.id, h.status_code, h.content, h.error_msg
      from public.ufc_aptos_market_txs m
      left join net._http_response h on h.id = m.request_id
     where m.status = 'requested' and (h.id is not null or m.requested_at < now() - interval '3 minutes')
     order by m.tx_version limit 10
  loop
    begin
      if q.status_code is distinct from 200 then
        raise exception 'node %: %', coalesce(q.status_code::text, 'no answer'), left(coalesce(q.error_msg, q.content, ''), 120);
      end if;
      perform public.ufc_aptos_market_tx_book(q.tx_version, q.content::jsonb);
      v_booked := v_booked + 1;
    -- when-others-timeout-blind: intentional — one transaction's failure is recorded on its row and retried; the
    -- loop is bounded at 10 and a statement_timeout kill rolls the tick back with every row still 'requested'.
    exception when others then
      get stacked diagnostics v_msg = message_text;
      v_txerr := v_txerr + 1;
      update public.ufc_aptos_market_txs
         set status = case when q.attempts >= 8 then 'error' else 'pending' end, note = left(v_msg, 200)
       where tx_version = q.tx_version;
      if q.attempts >= 8 then v_dead := concat_ws(' | ', v_dead, 'v' || q.tx_version || ' ' || left(v_msg, 120)); end if;
    end;
  end loop;

  -- ── 3. APT/USD: yesterday's close, once it exists ──
  if s.close_request_id is not null then
    select h.status_code, h.content into r from net._http_response h where h.id = s.close_request_id;
    if found then
      if r.status_code = 200 and left(r.content, 1) = '[' then
        insert into public.apt_usd_daily (day, usd, source)
        select (to_timestamp((k->>0)::bigint) at time zone 'UTC')::date, (k->>4)::numeric, 'coinbase_apt_usd_1d_close'
          from jsonb_array_elements(r.content::jsonb) k
         where (to_timestamp((k->>0)::bigint) at time zone 'UTC')::date < (now() at time zone 'UTC')::date and (k->>4)::numeric > 0
        on conflict (day) do nothing;
      end if;
      s.close_request_id := null;
    end if;
  end if;
  if (s.close_requested_at is null or s.close_requested_at < now() - interval '30 minutes')
     and (now() at time zone 'UTC')::time > time '00:05'
     and not exists (select 1 from public.apt_usd_daily where day = (now() at time zone 'UTC')::date - 1) then
    s.close_request_id := net.http_get(
      'https://api.exchange.coinbase.com/products/APT-USD/candles?granularity=86400&start='
        || to_char((now() at time zone 'UTC')::date - 5, 'YYYY-MM-DD') || 'T00:00:00Z&end=' || to_char((now() at time zone 'UTC')::date, 'YYYY-MM-DD') || 'T00:00:00Z',
      headers => '{"User-Agent": "rippackscity-ufc-aptos"}'::jsonb, timeout_milliseconds => 20000);
    s.close_requested_at := now();
  end if;
  update public.ufc_aptos_market_txs m set status = 'pending'
   where m.status = 'await_close'
     and exists (select 1 from public.apt_usd_daily d where d.day = (m.event_at at time zone 'UTC')::date and d.usd > 0);

  -- ── 4. a listing whose Moment is still in it is live: the feed would have seen it leave ──
  if s.caught_up_at > now() - interval '1 hour' then
    update public.ufc_aptos_listings l set last_checked_at = s.caught_up_at
      from public.ufc_aptos_census t
     where t.token_data_id = l.token_data_id and t.owner_address = l.listing_address
       and l.last_checked_at < now() - interval '6 hours';
    get diagnostics v_live = row_count;
  end if;

  -- ── 5. ask for the next answers ──
  for q in
    select m.tx_version, m.attempts from public.ufc_aptos_market_txs m
     where m.status = 'pending' and (m.requested_at is null or m.requested_at < now() - interval '30 seconds')
     order by m.tx_version limit 5
  loop
    update public.ufc_aptos_market_txs
       set status = 'requested', requested_at = now(), attempts = attempts + 1,
           -- the public node keeps about two weeks; the archive answers older versions
           request_id = net.http_get(case when q.attempts % 2 = 0 then c_node else c_archive end || '/transactions/by_version/' || q.tx_version,
                                     timeout_milliseconds => 20000)
     where tx_version = q.tx_version;
  end loop;

  if s.hold_until is null or s.hold_until < now() then
    -- never past what the indexer says it has processed. With nothing new the window is empty (target = cursor - 1)
    -- and the request still brings back the indexer's newest marker for the next tick.
    v_target := greatest(s.cursor_version - 1, least(s.known_head, s.cursor_version + s.window_size));
    s.request_id := net.http_post(c_node || '/graphql',
      jsonb_build_object('query', c_query, 'variables', jsonb_build_object('hi', v_target, 'v', s.cursor_version, 'e', s.cursor_event,
        'c', '0x80f686c7bba12a0fce839ff160cb69774715497288996b861528727ccd256cdb')),
      timeout_milliseconds => 25000);
    s.target_version := v_target;
    s.requested_at := now();
  end if;

  -- ── 6. the record: when something happened, when something failed, and once an hour regardless ──
  v_ok := s.consecutive_errors < 3 and v_unknown is null and v_dead is null;
  v_err := concat_ws(' | ', v_err, v_dead);
  if v_unknown is not null then
    v_err := concat_ws(' | ', v_err, 'purchase function not known to this lane: ' || v_unknown);
  end if;
  if coalesce((v_applied->>'events')::int, 0) > 0 or v_booked > 0 or not v_ok or s.last_logged_at is null
     or s.last_logged_at < now() - interval '1 hour' then
    perform public.log_pipeline_run('ufc-aptos-feed', v_started, coalesce(v_n, 0),
      coalesce((v_applied->>'moments_written')::int, 0) + coalesce((v_applied->>'burned')::int, 0) + v_booked,
      coalesce((v_applied->>'unread')::int, 0), v_ok, case when v_ok then null else coalesce(nullif(v_err, ''), s.last_error) end, 'ufc_strike',
      null, s.cursor_version::text,
      coalesce(v_applied, '{}'::jsonb) || jsonb_build_object('booked', v_booked, 'tx_errors', v_txerr, 'listings_reconfirmed', v_live,
        'behind_versions', greatest(0, s.known_head - s.cursor_version), 'window', s.window_size, 'caught_up_at', s.caught_up_at,
        'consecutive_errors', s.consecutive_errors, 'last_error', s.last_error));
    s.last_logged_at := now();
  end if;

  update public.ufc_aptos_feed_state t
     set cursor_version = s.cursor_version, cursor_event = s.cursor_event, target_version = s.target_version, known_head = s.known_head,
         window_size = s.window_size, request_id = s.request_id, requested_at = s.requested_at, caught_up_at = s.caught_up_at,
         last_ok_at = s.last_ok_at, consecutive_errors = s.consecutive_errors, last_error = s.last_error, hold_until = s.hold_until,
         close_request_id = s.close_request_id, close_requested_at = s.close_requested_at, last_logged_at = s.last_logged_at,
         events_total = s.events_total
   where t.id = 1;
  return coalesce(v_applied, '{}'::jsonb) || jsonb_build_object('ok', v_ok, 'cursor', s.cursor_version, 'behind', s.known_head - s.cursor_version,
    'booked', v_booked, 'tx_errors', v_txerr, 'error', nullif(v_err, ''));
end
$function$;
-- anon-exec: revoked (ufc_aptos_feed_tick) — new function; revoked from PUBLIC, anon, authenticated below.
revoke execute on function public.ufc_aptos_feed_tick() from public, anon, authenticated;
grant execute on function public.ufc_aptos_feed_tick() to postgres, service_role;

-- Nullable, no default: a catalog-only change. After it, only function DDL and three small rows, so the lock is brief.
alter table public.ufc_aptos_census add column if not exists last_tx_version bigint, add column if not exists last_tx_at timestamptz;

-- ── readers ────────────────────────────────────────────────────────────────────────────────────────────
-- "Complete" now has two routes: every edition walked in the last 4 days (the old rule), or every edition walked
-- once since the feed began, the feed current within 12 hours, and the per-edition counts agreeing with the
-- chain's own supply (read by a separate lane) to within 1 % overall.
CREATE OR REPLACE FUNCTION public.ufc_aptos_census_is_complete()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH c AS (
    SELECT count(*) n,
           bool_and(coalesce(current_supply, 1) = 0 OR census_read_at >= now() - interval '4 days') walked_lately,
           bool_and(coalesce(current_supply, 1) = 0 OR census_read_at >= (SELECT f.started_at FROM ufc_aptos_feed_state f WHERE f.id = 1)) walked_since_feed,
           sum(current_supply) supply, sum(census_tokens) tokens,
           sum(abs(coalesce(census_tokens, 0) - coalesce(current_supply, 0))) off_by
      FROM ufc_aptos_collections)
  SELECT coalesce(c.n > 0 AND c.supply > 0 AND c.tokens BETWEEN c.supply * 0.98 AND c.supply * 1.02
     AND (c.walked_lately
          OR (c.walked_since_feed AND c.off_by <= c.supply * 0.01
              AND EXISTS (SELECT 1 FROM ufc_aptos_feed_state f WHERE f.id = 1 AND f.caught_up_at > now() - interval '12 hours'))), false)
    FROM c
$function$;
-- anon-exec: unchanged (ufc_aptos_census_is_complete) — CREATE OR REPLACE of an existing fn; ACL preserved, anon=false.

-- Every UFC Strike Moment these Aptos accounts hold, from the holder census (kept current by ufc_aptos_feed_tick).
-- The second arm is a Moment the account has LISTED: on chain it sits in the listing object until it sells, and it
-- is still theirs (the Top Collector Leaderboard has always counted it so).
CREATE OR REPLACE FUNCTION public.ufc_aptos_held_by(p_accounts text[])
 RETURNS TABLE(aptos_address text, token_data_id text, edition_id uuid, serial_number integer, last_tx_at timestamp with time zone, read_at timestamp with time zone, listed boolean)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT c.owner_address, c.token_data_id, c.edition_id, c.serial_number, c.last_tx_at, c.read_at, false
    FROM ufc_aptos_census c WHERE c.owner_address = ANY (p_accounts)
  UNION ALL
  SELECT s.seller, c.token_data_id, c.edition_id, c.serial_number, c.last_tx_at, c.read_at, true
    FROM (SELECT DISTINCT x.token_data_id, x.listing_address, '0x' || lpad(substr(x.seller, 3), 64, '0') AS seller
            FROM ufc_aptos_listings x WHERE x.seller LIKE '0x%') s
    JOIN ufc_aptos_census c ON c.token_data_id = s.token_data_id AND c.owner_address = s.listing_address
   WHERE s.seller = ANY (p_accounts)
$function$;
-- anon-exec: revoked (ufc_aptos_held_by) — new function; revoked from PUBLIC, anon, authenticated below.
revoke execute on function public.ufc_aptos_held_by(text[]) from public, anon, authenticated;
grant execute on function public.ufc_aptos_held_by(text[]) to postgres, service_role;

CREATE OR REPLACE FUNCTION public.get_ufc_aptos_holdings_for_flow(p_flow_address text)
 RETURNS TABLE(aptos_address text, link_confidence text, token_data_id text, edition_id uuid, serial_number integer, last_tx_at timestamp with time zone, refreshed_at timestamp with time zone)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  -- 2026-12-24: the holder census, not the per-wallet table a rate-limited lane rotated through.
  SELECT h.aptos_address, l.confidence, h.token_data_id, h.edition_id, h.serial_number, h.last_tx_at, h.read_at
    FROM ufc_aptos_held_by(ARRAY(SELECT k.aptos_address FROM ufc_aptos_wallet_links k WHERE k.flow_address = lower(p_flow_address))) h
    JOIN ufc_aptos_wallet_links l ON l.flow_address = lower(p_flow_address) AND l.aptos_address = h.aptos_address
   ORDER BY h.edition_id, h.serial_number
$function$;
-- anon-exec: unchanged (get_ufc_aptos_holdings_for_flow) — CREATE OR REPLACE of an existing fn; ACL preserved, anon=false.

CREATE OR REPLACE FUNCTION public.ufc_aptos_holds_any(p_flow_address text, p_collection_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT p_collection_id = '9b4824a8-736d-4a96-b450-8dcc0c46b023'::uuid
     AND EXISTS (
       SELECT 1
         FROM public.ufc_aptos_wallet_links l
         JOIN public.ufc_aptos_census h ON h.owner_address = l.aptos_address
        WHERE l.flow_address = lower(p_flow_address)
     )
$function$;
-- anon-exec: unchanged (ufc_aptos_holds_any) — CREATE OR REPLACE of an existing fn; ACL preserved, anon=false.

CREATE OR REPLACE FUNCTION public.get_ufc_set_progress(p_wallet text, p_collection_id uuid DEFAULT '9b4824a8-736d-4a96-b450-8dcc0c46b023'::uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path = public
AS $fn$
WITH owned_editions AS (
  SELECT DISTINCT e.id AS edition_id, e.set_id
  FROM wallet_moments_cache wmc
  JOIN editions e ON e.collection_id = wmc.collection_id AND e.external_id = wmc.edition_key
  WHERE wmc.wallet_address = CASE WHEN p_wallet ~* '^0x' THEN lower(p_wallet) ELSE p_wallet END
    AND wmc.collection_id = p_collection_id
    AND e.set_id IS NOT NULL
  UNION
  -- 2026-11-26: UFC Strike lives on Flow AND Aptos. Moments a collector holds on Aptos count
  -- toward his sets: through the wallets linked to this Flow address, or directly when the
  -- address searched IS an Aptos account. Aptos holdings are UFC-only, so this arm adds
  -- nothing for any other collection id.
  -- 2026-12-24: read from the holder census (ufc_aptos_held_by), listed Moments included.
  SELECT DISTINCT e.id AS edition_id, e.set_id
  FROM ufc_aptos_held_by(ARRAY(
         SELECT CASE WHEN p_wallet ~* '^0x' THEN lower(p_wallet) ELSE p_wallet END
         UNION
         SELECT l.aptos_address FROM ufc_aptos_wallet_links l
          WHERE l.flow_address = CASE WHEN p_wallet ~* '^0x' THEN lower(p_wallet) ELSE p_wallet END)) h
  JOIN editions e ON e.id = h.edition_id
  WHERE e.collection_id = p_collection_id
    AND e.set_id IS NOT NULL
),
universe AS (
  SELECT DISTINCT e.id AS edition_id, e.set_id, e.player_name, e.tier::text AS tier, e.thumbnail_url
  FROM editions e
  WHERE e.collection_id = p_collection_id AND e.set_id IS NOT NULL
),
edition_fmv AS (
  -- 2026-11-10: the CURRENT price per edition (edition_fmv_current), not the latest
  -- non-null snapshot: a price the engine has withdrawn must not price a missing piece.
  SELECT edition_id, fmv_usd
  FROM edition_fmv_current
  WHERE collection_id = p_collection_id AND fmv_usd IS NOT NULL
),
set_stats AS (
  SELECT
    s.id AS set_id, s.name AS set_name, s.tier::text AS set_tier,
    COUNT(DISTINCT u.edition_id) AS total_editions,
    COUNT(DISTINCT oe.edition_id) AS owned_editions,
    COALESCE(SUM(CASE WHEN oe.edition_id IS NULL THEN ef.fmv_usd ELSE 0 END), 0)::numeric(12,2) AS estimated_cost
  FROM sets s
  JOIN universe u ON u.set_id = s.id
  LEFT JOIN owned_editions oe ON oe.edition_id = u.edition_id
  LEFT JOIN edition_fmv ef ON ef.edition_id = u.edition_id
  WHERE s.collection_id = p_collection_id
  GROUP BY s.id, s.name, s.tier
)
SELECT jsonb_build_object(
  'wallet', p_wallet,
  'collection', 'ufc_strike',
  'totalSets', COUNT(*),
  'completeSets', COUNT(*) FILTER (WHERE ss.owned_editions = ss.total_editions AND ss.total_editions > 0),
  'inProgressSets', COUNT(*) FILTER (WHERE ss.owned_editions > 0 AND ss.owned_editions < ss.total_editions),
  'notStartedSets', COUNT(*) FILTER (WHERE ss.owned_editions = 0),
  'generatedAt', now(),
  'sets', jsonb_agg(jsonb_build_object(
    'setId', ss.set_id, 'setName', ss.set_name, 'setTier', ss.set_tier,
    'totalPlays', ss.total_editions, 'ownedPlays', ss.owned_editions,
    'missingPlays', ss.total_editions - ss.owned_editions,
    'completionPct', ROUND(100.0 * ss.owned_editions::numeric / NULLIF(ss.total_editions, 0), 1),
    'estimatedCostToComplete', ss.estimated_cost
  ) ORDER BY ss.owned_editions::numeric / NULLIF(ss.total_editions, 0) DESC NULLS LAST, ss.set_name)
)
FROM set_stats ss;
$fn$;
-- anon-exec: unchanged (get_ufc_set_progress) — CREATE OR REPLACE of an existing fn; ACL preserved, anon=false.

-- ── start ──────────────────────────────────────────────────────────────────────────────────────────────
-- The feed starts at v8,470,000,000 (2026-12-11 PT): before every edition's current census walk (oldest 12-15
-- 6:58 AM PT), so those walks are a valid base, and before the first sale the script lost (12-13).
insert into public.ufc_aptos_feed_state (id, started_version, started_at, cursor_version, known_head)
values (1, 8470000000, '2026-12-11 23:58:27.59+00', 8470000000, 8470000000)
on conflict (id) do nothing;

insert into public.pipeline_cadence_watchlist (pipeline, max_silent_minutes, severity, notes, is_active, max_minutes_without_success)
values ('ufc-aptos-feed', 180, 'medium', 'UFC Strike on Aptos change feed (pg_cron rpc-ufc-aptos-feed, every 5 min; logs hourly when quiet). ok=false = 3 failed indexer answers in a row, a marketplace transaction that could not be priced in 8 tries, or an unknown purchase function.', true, 360)
on conflict (pipeline) do nothing;

select cron.schedule('rpc-ufc-aptos-feed', '1-56/5 * * * *', 'select public.ufc_aptos_feed_tick()');
