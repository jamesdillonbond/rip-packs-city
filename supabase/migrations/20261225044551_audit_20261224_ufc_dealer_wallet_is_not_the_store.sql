-- UFC Strike on Aptos: the wallet we called "UFC Strike store" is a private dealer (Trevor asked which store, 12-24).
--
-- WHAT WAS WRONG. Since 2026-11-25 the account 0x8a94...8e7f was named "UFC Strike store" and left out of the leaderboard,
-- Top Owners, special serials and market cap as unsold stock. Nothing on record supported it but its size (424 of 464
-- single asks). Read on chain 12-24, 8:20 to 9 PM PT:
--   * its Moments came by issuer::mint_for in migration batches, the same shape as any collector's (control wallet read);
--   * it has never signed a call to UFC Strike's contract; it only lists, unlists and accepts offers on Rarible;
--   * of 708 of its Moments with a known last Flow buyer, 672 trace to one Flow wallet that bought UFC Moments from 98
--     sellers and also sold NFL All Day and Top Shot Moments.
-- UFC Strike's own account is the issuer, 0x80f6...6cdb, and it stays out. It holds 401.
--
-- WHAT CHANGES. The dealer counts like any collector. get_ufc_aptos_activity and get_ufc_aptos_bundles no longer return
-- `from_store`. issuer_held is recounted for every edition.
-- FMV is untouched: no pricing function looks at the seller.
--
-- anon-exec: unchanged (get_ufc_aptos_activity) — CREATE OR REPLACE of an existing fn; ACL preserved.
-- anon-exec: unchanged (get_ufc_aptos_bundles) — CREATE OR REPLACE of an existing fn; ACL preserved.
-- anon-exec: unchanged (get_ufc_edition_top_owners) — CREATE OR REPLACE of an existing fn; ACL preserved.
-- anon-exec: unchanged (get_ufc_moment_chain) — CREATE OR REPLACE of an existing fn; ACL preserved.
-- anon-exec: unchanged (ufc_aptos_feed_apply) — CREATE OR REPLACE of an existing fn; ACL preserved.
-- anon-exec: unchanged (market_cap_edition_rows) — CREATE OR REPLACE of an existing fn; ACL preserved.
-- anon-exec: unchanged (refresh_entity_top_fans) — CREATE OR REPLACE of an existing fn; ACL preserved.
--
-- APPLIED as an equivalent server-side rewrite: the same substitutions on each live definition, every body md5-checked
-- before and after against this file; any mismatch would have aborted the migration.
-- REVERT: re-apply each function from the migration that defined it before (see git blame of the drift-guard
-- registrations), the view from 20261224213643, then re-run the recount below with both accounts.
SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public.get_ufc_aptos_activity(p_limit integer DEFAULT 12)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH k AS (SELECT greatest(1, least(coalesce(p_limit, 12), 30)) AS n, '9b4824a8-736d-4a96-b450-8dcc0c46b023'::uuid AS ufc,
                    (SELECT d.usd FROM apt_usd_daily d WHERE d.usd > 0 ORDER BY d.day DESC LIMIT 1) AS apt_usd),
  month AS MATERIALIZED (
    SELECT s.sold_at, s.edition_id, s.serial_number, s.price_usd, s.buyer_address, s.seller_address
      FROM sales s, k
     WHERE s.collection_id = k.ufc AND s.source = 'aptos_indexer_v1' AND s.sold_at > now() - interval '30 days'),
  open_day AS (
    -- sold today: priced at the latest APT close until the day's own close arrives
    SELECT m.event_at, m.tx_version, m.price_apt, m.buyer, m.seller
      FROM ufc_aptos_market_txs m WHERE m.status = 'await_close' AND m.price_apt > 0),
  ev AS (
    (SELECT 'sale'::text AS kind, s.sold_at AS at, 1 AS moments, s.edition_id, s.serial_number, s.price_usd, false AS estimated
       FROM month s WHERE s.price_usd > 0 ORDER BY s.sold_at DESC LIMIT (SELECT n FROM k))
    UNION ALL
    SELECT 'sale', o.event_at, 1, e.edition_id, e.serial_number, round(o.price_apt * k.apt_usd, 2), true
      FROM open_day o CROSS JOIN k
      JOIN LATERAL (SELECT t.edition_id, t.serial_number FROM ufc_aptos_token_events t
                     WHERE t.tx_version = o.tx_version ORDER BY t.event_index LIMIT 1) e ON true
    UNION ALL
    (SELECT 'bundle_sale', m.event_at, m.tokens, NULL::uuid, NULL::int,
            round(m.price_apt * coalesce((SELECT d.usd FROM apt_usd_daily d WHERE d.day = (m.event_at AT TIME ZONE 'UTC')::date AND d.usd > 0), k.apt_usd), 2),
            NOT EXISTS (SELECT 1 FROM apt_usd_daily d WHERE d.day = (m.event_at AT TIME ZONE 'UTC')::date AND d.usd > 0)
       FROM ufc_aptos_market_txs m, k
      WHERE m.entry_fn = 'bundles::buy_bundle' AND m.price_apt > 0 AND m.event_at > now() - interval '30 days'
      ORDER BY m.event_at DESC LIMIT (SELECT n FROM k))
    UNION ALL
    -- still listed only: a Moment sold or unlisted since is not news
    (SELECT CASE WHEN l.kind = 'bundle' THEN 'bundle_listing' ELSE 'listing' END, max(l.listed_at), count(*)::int,
            CASE WHEN l.kind = 'single' THEN max(l.edition_id::text)::uuid END, CASE WHEN l.kind = 'single' THEN max(l.serial_number) END,
            round(max(coalesce(l.price_apt, l.bundle_price_apt)) * k.apt_usd, 2), true
       FROM ufc_aptos_listings l, k
      WHERE l.listed_at > now() - interval '30 days'
      GROUP BY l.listing_address, l.kind, k.apt_usd
      ORDER BY 2 DESC LIMIT (SELECT n FROM k))),
  shown AS (SELECT ev.* FROM ev WHERE ev.price_usd > 0 ORDER BY ev.at DESC LIMIT (SELECT n FROM k))
  SELECT jsonb_build_object(
    'as_of', (SELECT f.caught_up_at FROM ufc_aptos_feed_state f WHERE f.id = 1),
    'current', coalesce((SELECT f.caught_up_at > now() - interval '30 minutes' FROM ufc_aptos_feed_state f WHERE f.id = 1), false),
    'events', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'kind', v.kind, 'at', v.at, 'moments', v.moments, 'serial', v.serial_number, 'price_usd', v.price_usd, 'estimated', v.estimated,
        'edition_key', e.external_id, 'player', e.player_name, 'set_name', e.set_name)
        ORDER BY v.at DESC) FROM shown v LEFT JOIN editions e ON e.id = v.edition_id), '[]'::jsonb),
    'sales_30d', (SELECT count(*) FROM month) + (SELECT count(*) FROM open_day),
    'volume_30d_usd', round(coalesce((SELECT sum(price_usd) FROM month), 0)
                      + coalesce((SELECT sum(o.price_apt) FROM open_day o), 0) * (SELECT apt_usd FROM k), 2),
    'buyers_30d', (SELECT count(DISTINCT b) FROM (SELECT buyer_address b FROM month UNION SELECT buyer FROM open_day) z WHERE b IS NOT NULL),
    -- Flow -> Aptos: the issuer mints the same serial to the owner (never counted when it mints to itself)
    'migrated_7d', (SELECT count(DISTINCT t.token_data_id) FROM ufc_aptos_token_events t
                     WHERE t.event_at > now() - interval '7 days' AND t.entry_fn = 'issuer::mint_for'
                       AND t.to_address <> '0x80f686c7bba12a0fce839ff160cb69774715497288996b861528727ccd256cdb'))
    FROM k
$function$;

CREATE OR REPLACE FUNCTION public.get_ufc_aptos_bundles()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH px AS (SELECT d.usd FROM apt_usd_daily d WHERE d.usd > 0 ORDER BY d.day DESC LIMIT 1),
  book AS (SELECT max(l.last_checked_at) AS checked_at FROM ufc_aptos_listings l),
  item AS (
    SELECT l.listing_address, l.bundle_price_apt, l.listed_at, l.seller, l.serial_number, e.external_id, e.player_name, e.set_name,
           e.tier::text AS tier, CASE WHEN f.floor_usd > 0 THEN f.floor_usd END AS single_usd
      FROM ufc_aptos_listings l
      LEFT JOIN editions e ON e.id = l.edition_id
      LEFT JOIN v_ufc_aptos_edition_floor f ON f.edition_id = l.edition_id
     WHERE l.kind = 'bundle'),
  b AS (
    SELECT i.listing_address, round(max(i.bundle_price_apt) * (SELECT usd FROM px), 2) AS price_usd, max(i.bundle_price_apt) AS price_apt,
           count(*)::int AS moments, count(i.single_usd)::int AS with_single, round(sum(i.single_usd), 2) AS singles_usd,
           max(i.listed_at) AS listed_at,
           jsonb_agg(jsonb_build_object('edition_key', i.external_id, 'player', i.player_name, 'set_name', i.set_name, 'tier', i.tier,
             'serial', i.serial_number, 'single_usd', i.single_usd) ORDER BY i.single_usd DESC NULLS LAST, i.external_id, i.serial_number) AS items
      FROM item i GROUP BY i.listing_address)
  SELECT jsonb_build_object(
    'checked_at', (SELECT checked_at FROM book),
    'current', coalesce((SELECT checked_at > now() - interval '48 hours' FROM book), false),
    'bundles', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'listing', b.listing_address, 'price_usd', b.price_usd, 'price_apt', b.price_apt, 'moments', b.moments,
        'with_single', b.with_single, 'singles_usd', b.singles_usd, 'listed_at', b.listed_at, 'items', b.items)
        ORDER BY (b.with_single = b.moments) DESC, b.price_usd / nullif(b.singles_usd, 0) NULLS LAST, b.listing_address)
      FROM (SELECT * FROM b WHERE b.price_usd > 0 ORDER BY b.price_usd / nullif(b.singles_usd, 0) NULLS LAST LIMIT 20) b), '[]'::jsonb))
$function$;

CREATE OR REPLACE FUNCTION public.get_ufc_edition_top_owners(p_edition_id uuid, p_limit integer DEFAULT 10)
 RETURNS TABLE(owner_address text, moment_count integer, low_serial integer, total_holders integer, total_moments integer)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH held AS (
    SELECT coalesce(l.seller, c.owner_address) AS holder, c.serial_number
      FROM ufc_aptos_collections k
      JOIN ufc_aptos_census c ON c.aptos_collection_id = k.aptos_collection_id
      LEFT JOIN LATERAL (
        SELECT '0x' || lpad(substr(x.seller, 3), 64, '0') AS seller FROM ufc_aptos_listings x
         WHERE x.token_data_id = c.token_data_id AND x.listing_address = c.owner_address AND x.seller LIKE '0x%'
         LIMIT 1) l ON true
     WHERE k.edition_id = p_edition_id AND ufc_aptos_census_is_complete()),
  per AS (
    SELECT h.holder, count(*)::int AS n, min(h.serial_number)::int AS low
      FROM held h
     WHERE h.holder <> '0x80f686c7bba12a0fce839ff160cb69774715497288996b861528727ccd256cdb'  -- UFC Strike's own account (the one that mints)
     GROUP BY h.holder)
  SELECT p.holder, p.n, p.low, (count(*) OVER ())::int, (sum(p.n) OVER ())::int
    FROM per p
   ORDER BY p.n DESC, p.low ASC NULLS LAST, p.holder
   LIMIT greatest(1, least(coalesce(p_limit, 10), 25))
$function$;

CREATE OR REPLACE FUNCTION public.get_ufc_moment_chain(p_edition_id uuid, p_serial integer)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  -- current=false: the caller must ask the chain instead; found is then not an answer.
  WITH hit AS (
    SELECT c.token_data_id, c.aptos_collection_id,
           coalesce((SELECT '0x' || lpad(substr(l.seller, 3), 64, '0') FROM ufc_aptos_listings l
                      WHERE l.token_data_id = c.token_data_id AND l.listing_address = c.owner_address
                        AND l.seller LIKE '0x%' LIMIT 1), c.owner_address) AS holder
      FROM ufc_aptos_collections k
      JOIN ufc_aptos_census c ON c.aptos_collection_id = k.aptos_collection_id
     WHERE k.edition_id = p_edition_id AND c.serial_number = p_serial
     LIMIT 1)
  SELECT jsonb_build_object(
    'mapped', EXISTS (SELECT 1 FROM ufc_aptos_collections k WHERE k.edition_id = p_edition_id),
    'current', ufc_aptos_feed_is_current(),
    'token_data_id', (SELECT token_data_id FROM hit),
    'aptos_collection_id', (SELECT aptos_collection_id FROM hit),
    -- only UFC Strike's own account is ever named; any other holder is internal
    'ufc_wallet', (SELECT holder FROM hit WHERE holder = '0x80f686c7bba12a0fce839ff160cb69774715497288996b861528727ccd256cdb'))
$function$;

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
                 (count(*) filter (where x.owner_address = '0x80f686c7bba12a0fce839ff160cb69774715497288996b861528727ccd256cdb'))::int own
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

CREATE OR REPLACE FUNCTION public.market_cap_edition_rows(p_collection text, p_badges boolean)
 RETURNS TABLE(coll text, ext_id text, player_key text, player_name text, team_name text, set_name text, set_slug text, tier text, series_num integer, series_name text, is_team_moment boolean, badges text[], minted bigint, burned bigint, issuer_held bigint, collector_held bigint, fmv_usd numeric, confidence text, supply_source text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
    SELECT c.slug::text AS coll,
           e.external_id::text AS ext_id,
           coalesce(e.player_id::text, lower(btrim(e.player_name))) AS player_key,
           btrim(e.player_name) AS player_name,
           btrim(e.team_name) AS team_name,
           btrim(e.set_name) AS set_name,
           regexp_replace(lower(e.set_name), '[^a-z0-9]+', '-', 'g') AS set_slug,
           e.tier::text AS tier,
           e.series::integer AS series_num,
           NULL::text AS series_name,
           (btrim(e.player_name) = btrim(e.team_name) OR btrim(e.team_name) LIKE btrim(e.player_name) || ' %') AS is_team_moment,
           CASE WHEN p_badges THEN ARRAY(
             SELECT DISTINCT CASE WHEN regexp_replace(lower(t.title), '[^a-z0-9]+', '', 'g') = 'codenamemercury'
                                  THEN 'Leaderboard Reward' ELSE btrim(t.title) END
             FROM (
               SELECT x->>'title' AS title
               FROM jsonb_array_elements(CASE WHEN jsonb_typeof(b.play_tags) = 'array' THEN b.play_tags ELSE '[]'::jsonb END) x
               WHERE regexp_replace(lower(coalesce(x->>'title', x->>'id', '')), '[^a-z0-9]+', '', 'g') = ANY (ARRAY[
                 'topshotdebut','rookieyear','rookiemint','rookiepremiere',
                 'mvpyear','championshipyear','rookieoftheyear','allstar','threestarrookie'])
               UNION ALL
               SELECT x->>'title'
               FROM jsonb_array_elements(CASE WHEN jsonb_typeof(b.set_play_tags) = 'array' THEN b.set_play_tags ELSE '[]'::jsonb END) x
               UNION ALL SELECT 'Rookie Mint' WHERE b.has_rookie_mint IS TRUE
               UNION ALL SELECT 'Three-Star Rookie' WHERE b.is_three_star_rookie IS TRUE
               UNION ALL SELECT unnest(coalesce(e.badges, '{}'::text[]))
             ) t
             WHERE btrim(coalesce(t.title, '')) <> ''
           ) END AS badges,
           s.minted, s.burned, s.issuer_held, s.collector_held,
           f.fmv_usd,
           f.confidence::text AS confidence,
           k.src AS supply_source
    FROM editions e
    JOIN collections c ON c.id = e.collection_id
    LEFT JOIN badge_editions b
      ON b.collection_id = e.collection_id AND b.external_id = e.external_id
     AND c.slug IN ('nba_top_shot','nfl_all_day')
    LEFT JOIN atlas_edition_supply g
      ON c.slug = 'laliga_golazos' AND g.product = 'laliga' AND g.edition_id = e.external_id
     AND g.fetched_at > now() - interval '3 days'
    LEFT JOIN panini_editions p
      ON p.collection_id = e.collection_id AND p.external_id = e.external_id
     AND c.slug = 'panini_blockchain'
    LEFT JOIN mv_candy_scarcity_board cs
      ON c.slug = 'candy_mlb' AND cs.external_id = e.external_id
    -- UFC Strike (2026-12-06): the Aptos holder census. Fresh = read to its end within 4 days, or (2026-12-24) kept
    -- current by the change feed: the whole census complete, whenever each edition was last walked.
    LEFT JOIN ufc_aptos_collections ua
      ON c.slug = 'ufc_strike' AND ua.edition_id = e.id
     AND (ua.census_read_at > now() - interval '4 days' OR (SELECT public.ufc_aptos_census_is_complete()))
    -- UFC Strike's own live listings sit in listing objects, not in its account: still issuer stock.
    LEFT JOIN (
      SELECT l.edition_id, count(*) AS n
        FROM ufc_aptos_listings l
       WHERE l.seller = '0x80f686c7bba12a0fce839ff160cb69774715497288996b861528727ccd256cdb'
         AND l.last_checked_at > now() - interval '3 days'
       GROUP BY l.edition_id
    ) uo ON c.slug = 'ufc_strike' AND uo.edition_id = e.id
    LEFT JOIN edition_fmv_current f ON f.edition_id = e.id
    CROSS JOIN LATERAL (
      SELECT CASE
        WHEN b.circulation_count > 0 AND b.burned IS NOT NULL AND b.hidden_in_packs IS NOT NULL
             AND b.circulation_count - b.burned - b.hidden_in_packs >= 0 THEN 'atlas_badge'
        WHEN g.minted > 0 AND g.minted - g.burned - g.hidden >= 0 THEN 'atlas_supply'
        WHEN p.mint_cap IS NOT NULL THEN 'panini'
        WHEN cs.circulation_count > 0 AND cs.sealed IS NOT NULL AND cs.circulating IS NOT NULL
             AND cs.circulation_count - cs.sealed - cs.circulating >= 0 THEN 'candy'
        WHEN ua.current_supply IS NOT NULL AND ua.issuer_held IS NOT NULL
             AND ua.current_supply - ua.issuer_held - coalesce(uo.n, 0) >= 0 THEN 'aptos_census'
      END AS src
    ) k
    CROSS JOIN LATERAL (
      SELECT
        CASE k.src WHEN 'atlas_badge'  THEN b.circulation_count
                   WHEN 'atlas_supply' THEN g.minted
                   WHEN 'panini'       THEN p.mint_cap
                   WHEN 'candy'        THEN cs.circulation_count
                   ELSE e.circulation_count END::bigint AS minted,
        CASE k.src WHEN 'atlas_badge'  THEN b.burned
                   WHEN 'atlas_supply' THEN g.burned
                   WHEN 'panini'       THEN p.burned_count
                   WHEN 'candy'        THEN cs.circulation_count - cs.sealed - cs.circulating END::bigint AS burned,
        CASE k.src WHEN 'atlas_badge'  THEN b.hidden_in_packs
                   WHEN 'atlas_supply' THEN g.hidden
                   WHEN 'panini'       THEN p.still_in_packs
                   WHEN 'candy'        THEN cs.sealed
                   WHEN 'aptos_census' THEN ua.issuer_held + coalesce(uo.n, 0) END::bigint AS issuer_held,
        CASE k.src WHEN 'atlas_badge'  THEN b.circulation_count - b.burned - b.hidden_in_packs
                   WHEN 'atlas_supply' THEN g.minted - g.burned - g.hidden
                   WHEN 'panini'       THEN p.pulled_count
                   WHEN 'candy'        THEN cs.circulating
                   -- Moments on Aptos in collectors' wallets. A Moment that never left Flow is neither
                   -- burned nor issuer-held nor counted here: it cannot be bought or sold anywhere.
                   WHEN 'aptos_census' THEN ua.current_supply - ua.issuer_held - coalesce(uo.n, 0) END::bigint AS collector_held
    ) s
    WHERE p_collection IS NULL OR c.slug = p_collection

    UNION ALL

    SELECT 'disney_pinnacle', pc.render_id::text, NULL, NULL, NULL,
           btrim(pc.set_name), regexp_replace(lower(btrim(pc.set_name)), '[^a-z0-9]+', '-', 'g'),
           pc.edition_type, NULL::integer, btrim(pc.series_name), false,
           NULL::text[],
           CASE WHEN dk.ok THEN d.minted ELSE pc.total_minted::bigint END,
           CASE WHEN dk.ok THEN d.burned END,
           CASE WHEN dk.ok THEN d.hidden END,
           CASE WHEN dk.ok THEN d.minted - d.burned - d.hidden END,
           pc.fmv_usd, pc.fmv_confidence::text,
           CASE WHEN dk.ok THEN 'atlas_supply' END
    FROM pinnacle_catalog pc
    LEFT JOIN atlas_edition_supply d
      ON d.product = 'disney' AND d.edition_id = pc.edition_id
     AND d.fetched_at > now() - interval '3 days'
    CROSS JOIN LATERAL (SELECT coalesce(d.minted > 0 AND d.minted - d.burned - d.hidden >= 0, false) AS ok) dk
    WHERE p_collection IS NULL OR p_collection = 'disney_pinnacle';
$function$;

CREATE OR REPLACE FUNCTION public.refresh_entity_top_fans(p_collection_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_started timestamptz := clock_timestamp();
  v_slug    text;
  v_source  text;
  v_rows    integer := 0;
  v_items   bigint := 0;
  v_owners  integer := 0;
  c_keep    CONSTANT integer := 25;
  v_queued  integer := 0;
BEGIN
  SELECT slug INTO v_slug FROM collections WHERE id = p_collection_id;
  IF v_slug IS NULL THEN
    RAISE EXCEPTION 'refresh_entity_top_fans: unknown collection %', p_collection_id;
  END IF;

  -- A full Dune census owns this collection's leaderboard once it lands (audit_20261127_top_collector_census):
  -- the walked-wallet rebuild below would replace every holder with the subset RPC happens to know.
  IF EXISTS (SELECT 1 FROM entity_top_fans_runs r WHERE r.collection_id = p_collection_id AND r.source = 'dune_census') THEN
    PERFORM public.log_pipeline_run('entity-top-fans', v_started, 0, 0, 0, true, NULL,
      v_slug, NULL, NULL, jsonb_build_object('skipped', 'dune_census_owns_this_collection', 'migration', 'audit_20261127_top_collector_census'));
    RETURN 0;
  END IF;

  -- UFC Strike (audit_20261206_ufc_aptos_census): once the Aptos census has owned this leaderboard, a run that
  -- finds the census stale keeps the previous set. Falling back to the walked Flow wallets would replace every
  -- Aptos holder with the 312 wallets RPC has looked up on a chain UFC no longer trades on.
  IF v_slug = 'ufc_strike' AND NOT public.ufc_aptos_census_is_complete()
     AND EXISTS (SELECT 1 FROM entity_top_fans_runs r WHERE r.collection_id = p_collection_id AND r.source = 'aptos_census') THEN
    PERFORM public.log_pipeline_run('entity-top-fans', v_started, 0, 0, 0, false, 'aptos census is stale or incomplete; previous leaderboard kept',
      v_slug, NULL, NULL, jsonb_build_object('skipped', 'aptos_census_stale', 'migration', 'audit_20261206_ufc_aptos_census'));
    RETURN 0;
  END IF;

  DROP TABLE IF EXISTS _etf_agg;
  CREATE TEMP TABLE _etf_agg (
    entity_kind text, entity_key text, owner text,
    items integer, special_items integer, fmv_usd numeric, fmv_items integer
  ) ON COMMIT DROP;

  IF v_slug = 'disney_pinnacle' THEN
    v_source := 'mv_pinnacle_render_owners';
    INSERT INTO _etf_agg
    SELECT k.kind, k.key, m.owner,
           sum(m.copies)::int, NULL::int,
           sum(m.copies * pc.fmv_usd) FILTER (WHERE pc.fmv_usd > 0),
           coalesce(sum(m.copies) FILTER (WHERE pc.fmv_usd > 0), 0)::int
      FROM mv_pinnacle_render_owners m
      JOIN pinnacle_catalog pc ON pc.render_id = m.render_id
     CROSS JOIN LATERAL (
       SELECT DISTINCT kk.kind, kk.key FROM (
         SELECT 'player'::text AS kind, lower(btrim(c)) AS key FROM unnest(pc.characters) c
         UNION ALL
         SELECT 'player', lower(array_to_string(pc.characters, ' & ')) WHERE cardinality(pc.characters) > 1
         UNION ALL
         SELECT 'player', lower(array_to_string(pc.characters, ' ')) WHERE cardinality(pc.characters) > 1
         UNION ALL
         SELECT 'team', regexp_replace(lower(btrim(regexp_replace(fr, '[™®©]', '', 'g'))), '[^a-z0-9]+', '-', 'g')
           FROM unnest(pc.franchises) fr
          WHERE btrim(regexp_replace(fr, '[™®©]', '', 'g')) <> ''
       ) kk WHERE kk.key IS NOT NULL AND kk.key <> ''
     ) k
     WHERE NOT m.is_system
     GROUP BY 1, 2, 3;
    SELECT coalesce(sum(m.copies), 0), count(DISTINCT m.owner) INTO v_items, v_owners
      FROM mv_pinnacle_render_owners m WHERE NOT m.is_system;
  ELSE
    DROP TABLE IF EXISTS _etf_hold;
    CREATE TEMP TABLE _etf_hold (owner text, edition_id uuid, items integer, special_items integer) ON COMMIT DROP;

    IF v_slug = 'nba_top_shot' THEN
      v_source := 'wallet_moments_cache+topshot_ownership';
      INSERT INTO _etf_hold
      SELECT u.owner, e.id, count(*)::int,
             (count(*) FILTER (WHERE u.serial = 1 OR u.serial = e.circulation_count OR u.serial = e.jersey_number))::int
        FROM (
          SELECT DISTINCT ON (x.nft) x.nft, x.owner, x.ek, x.serial
            FROM (
              SELECT w.moment_id AS nft, w.wallet_address AS owner, w.edition_key AS ek, w.serial_number AS serial, w.last_seen_at AS ts
                FROM wallet_moments_cache w
               WHERE w.collection_id = p_collection_id
              UNION ALL
              SELECT o.nft_id, o.owner_address, o.edition_external_id, o.serial_number, o.observed_at
                FROM topshot_ownership o
               WHERE o.walk_missed_at IS NULL
            ) x
           ORDER BY x.nft, x.ts DESC NULLS LAST
        ) u
        JOIN editions e ON e.collection_id = p_collection_id AND e.external_id = u.ek
       WHERE NOT EXISTS (SELECT 1 FROM flowty_excluded_addresses xa WHERE lower(xa.address) = u.owner)
       GROUP BY 1, 2;
    ELSIF v_slug = 'ufc_strike' AND public.ufc_aptos_census_is_complete() THEN
      -- Every UFC Strike Moment on Aptos, by holder (scripts/ufc-aptos-census.mjs). A listed Moment sits in
      -- its listing object on Aptos, so it is counted for the seller. UFC Strike's own account (the one
      -- that mints) holds stock, not a collection, and is left out. Moments still on Flow are not counted:
      -- nothing has traded there since 2026-05-13.
      v_source := 'aptos_census';
      INSERT INTO _etf_hold
      SELECT coalesce(l.seller, c.owner_address), e.id, count(*)::int,
             (count(*) FILTER (WHERE c.serial_number = 1 OR c.serial_number = e.circulation_count OR c.serial_number = e.jersey_number))::int
        FROM ufc_aptos_census c
        JOIN editions e ON e.id = c.edition_id AND e.collection_id = p_collection_id
        LEFT JOIN (SELECT DISTINCT ON (x.listing_address) x.listing_address, x.seller
                     FROM ufc_aptos_listings x WHERE x.seller IS NOT NULL
                    ORDER BY x.listing_address, x.last_checked_at DESC NULLS LAST) l ON l.listing_address = c.owner_address
       WHERE coalesce(l.seller, c.owner_address) <> '0x80f686c7bba12a0fce839ff160cb69774715497288996b861528727ccd256cdb'
       GROUP BY 1, 2;
    ELSIF v_slug IN ('nfl_all_day', 'laliga_golazos', 'ufc_strike') THEN
      v_source := 'wallet_moments_cache';
      INSERT INTO _etf_hold
      SELECT u.owner, e.id, count(*)::int,
             (count(*) FILTER (WHERE u.serial = 1 OR u.serial = e.circulation_count OR u.serial = e.jersey_number))::int
        FROM (
          SELECT DISTINCT ON (w.moment_id) w.moment_id, w.wallet_address AS owner, w.edition_key AS ek, w.serial_number AS serial
            FROM wallet_moments_cache w
           WHERE w.collection_id = p_collection_id
           ORDER BY w.moment_id, w.last_seen_at DESC NULLS LAST
        ) u
        JOIN editions e ON e.collection_id = p_collection_id AND e.external_id = u.ek
       WHERE NOT EXISTS (SELECT 1 FROM flowty_excluded_addresses xa WHERE lower(xa.address) = lower(u.owner))
       GROUP BY 1, 2;
    ELSIF v_slug = 'candy_mlb' THEN
      -- ⛔ Solana keys are CASE-SENSITIVE: never lower() them.
      v_source := 'wallet_moments_cache (candy census)';
      INSERT INTO _etf_hold
      SELECT w.wallet_address, e.id, count(*)::int,
             (count(*) FILTER (WHERE w.serial_number = 1 OR w.serial_number = e.circulation_count OR w.serial_number = e.jersey_number))::int
        FROM wallet_moments_cache w
        JOIN editions e ON e.collection_id = p_collection_id AND e.external_id = w.edition_key
       WHERE w.collection_id = p_collection_id
         AND w.wallet_address NOT IN (SELECT wallet_address FROM candy_treasury_wallet
                                      UNION SELECT wallet_address FROM candy_holder_board_exclusions)
       GROUP BY 1, 2;
    ELSIF v_slug = 'panini_blockchain' THEN
      v_source := 'panini_card_serials';
      INSERT INTO _etf_hold
      SELECT s.owner, e.id, count(*)::int, (count(*) FILTER (WHERE s.is_special))::int
        FROM panini_card_serials s
        JOIN editions e ON e.collection_id = p_collection_id AND e.external_id = s.edition_external_id
       WHERE s.owner <> '' AND s.serial_state IS DISTINCT FROM 'BURNT'
       GROUP BY 1, 2;
    ELSE
      RAISE EXCEPTION 'refresh_entity_top_fans: no owner source for %', v_slug;
    END IF;

    SELECT coalesce(sum(items), 0), count(DISTINCT owner) INTO v_items, v_owners FROM _etf_hold;

    INSERT INTO _etf_agg
    SELECT k.kind, k.key, h.owner,
           sum(h.items)::int, sum(h.special_items)::int,
           sum(h.items * f.fmv) FILTER (WHERE f.fmv > 0),
           coalesce(sum(h.items) FILTER (WHERE f.fmv > 0), 0)::int
      FROM _etf_hold h
      JOIN editions e ON e.id = h.edition_id
      LEFT JOIN LATERAL (
        SELECT CASE WHEN v_slug = 'candy_mlb'
                    THEN (SELECT cf.fmv_usd FROM candy_fmv_current cf WHERE cf.edition_id = h.edition_id LIMIT 1)
                    ELSE (SELECT ef.fmv_usd FROM edition_fmv_current ef WHERE ef.edition_id = h.edition_id LIMIT 1)
               END AS fmv
      ) f ON true
     CROSS JOIN LATERAL (
       SELECT 'player'::text AS kind, coalesce(e.player_id::text, 'name:' || e.player_name) AS key
        WHERE e.player_id IS NOT NULL OR e.player_name IS NOT NULL
       UNION ALL
       SELECT 'team', regexp_replace(lower(trim(e.team_name)), '[^a-z0-9]+', '-', 'g')
        WHERE e.team_name IS NOT NULL AND trim(e.team_name) <> ''
       UNION ALL
       SELECT 'franchise', fk
         FROM panini_edition_team_keys t CROSS JOIN LATERAL unnest(t.franchise_keys) fk
        WHERE v_slug = 'panini_blockchain' AND t.external_id = e.external_id
     ) k
     GROUP BY 1, 2, 3;
  END IF;

  DELETE FROM entity_top_fans        WHERE collection_id = p_collection_id;
  DELETE FROM entity_top_fans_totals WHERE collection_id = p_collection_id;

  INSERT INTO entity_top_fans_totals (collection_id, entity_kind, entity_key, holders, items, special_items)
  SELECT p_collection_id, a.entity_kind, a.entity_key, count(*)::int, sum(a.items),
         CASE WHEN v_slug = 'disney_pinnacle' THEN NULL ELSE sum(a.special_items) END
    FROM _etf_agg a
   GROUP BY 2, 3;

  INSERT INTO entity_top_fans (collection_id, entity_kind, entity_key, owner, items, special_items, fmv_usd, fmv_items)
  SELECT p_collection_id, r.entity_kind, r.entity_key, r.owner, r.items, r.special_items, round(r.fmv_usd, 2), r.fmv_items
    FROM (
      SELECT a.*,
             row_number() OVER (PARTITION BY a.entity_kind, a.entity_key ORDER BY a.items DESC, a.fmv_usd DESC NULLS LAST, a.owner) AS r_items,
             row_number() OVER (PARTITION BY a.entity_kind, a.entity_key ORDER BY a.fmv_usd DESC NULLS LAST, a.items DESC, a.owner) AS r_fmv,
             row_number() OVER (PARTITION BY a.entity_kind, a.entity_key ORDER BY a.special_items DESC NULLS LAST, a.fmv_usd DESC NULLS LAST, a.owner) AS r_special
        FROM _etf_agg a
    ) r
   WHERE r.r_items <= c_keep OR r.r_fmv <= c_keep OR (r.r_special <= c_keep AND coalesce(r.special_items, 0) > 0);
  GET DIAGNOSTICS v_rows = ROW_COUNT;

  INSERT INTO entity_top_fans_runs (collection_id, refreshed_at, source, items, owners)
  VALUES (p_collection_id, now(), v_source, v_items, v_owners)
  ON CONFLICT (collection_id) DO UPDATE
    SET refreshed_at = EXCLUDED.refreshed_at, source = EXCLUDED.source, items = EXCLUDED.items, owners = EXCLUDED.owners;

  -- Usernames for the owners now on a leaderboard (Trevor 11-27: "figure out usernames for those pinnacle
  -- users"). Dispatched to Atlas SearchUserProfiles and queued in member_wallet_username_requests, which the
  -- username job (pg_cron 650, every 10 min) already drains. Its own block: a failure here never rolls back
  -- the refresh.
  BEGIN
    v_queued := public.queue_top_collector_usernames(p_collection_id);
  EXCEPTION WHEN query_canceled OR OTHERS THEN
    v_queued := -1;
  END;

  PERFORM public.log_pipeline_run('entity-top-fans', v_started, v_items::int, v_rows, 0, v_rows > 0,
    CASE WHEN v_rows > 0 THEN NULL ELSE 'refresh produced no rows' END,
    v_slug, NULL, NULL, jsonb_build_object('source', v_source, 'owners', v_owners, 'usernames_queued', v_queued, 'migration', 'audit_20261127_top_collector_usernames'));
  RETURN v_rows;
EXCEPTION WHEN query_canceled OR OTHERS THEN
  -- Bounded after the catch: one log call, then exit. The whole refresh rolled back, so the previous set stands.
  PERFORM public.log_pipeline_run('entity-top-fans', v_started, 0, 0, 0, false, SQLERRM,
    v_slug, NULL, NULL, jsonb_build_object('sqlstate', SQLSTATE, 'migration', 'audit_20261127_entity_top_fans'));
  RETURN -1;
END;
$function$;

CREATE OR REPLACE VIEW public.ufc_special_serial_owners WITH (security_invoker = on) AS
  SELECT e.id AS edition_id, e.external_id AS edition_key, e.player_name, e.set_name, e.tier, e.series, NULL::text AS team_name,
         e.circulation_count, s.serial, s.tag, h.holder_address, NULL::text AS nft_id, h.moved_at AS holder_seen_at, f.fmv_usd AS edition_fmv
    FROM public.ufc_aptos_collections k
    JOIN public.editions e ON e.id = k.edition_id
    CROSS JOIN LATERAL (
      SELECT 1 AS serial, '#1'::text AS tag
      UNION ALL
      SELECT e.circulation_count, 'perfect' WHERE e.circulation_count > 1) s
    CROSS JOIN LATERAL (
      SELECT coalesce((SELECT '0x' || lpad(substr(l.seller, 3), 64, '0') FROM public.ufc_aptos_listings l
                        WHERE l.token_data_id = c.token_data_id AND l.listing_address = c.owner_address
                          AND l.seller LIKE '0x%' LIMIT 1), c.owner_address) AS holder_address,
             c.last_tx_at AS moved_at
        FROM public.ufc_aptos_census c
       WHERE c.aptos_collection_id = k.aptos_collection_id AND c.serial_number = s.serial
       LIMIT 1) h
    LEFT JOIN public.edition_fmv_current f ON f.edition_id = e.id
   WHERE h.holder_address <> '0x80f686c7bba12a0fce839ff160cb69774715497288996b861528727ccd256cdb';
REVOKE ALL ON public.ufc_special_serial_owners FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.ufc_special_serial_owners TO service_role;

-- every edition's own-account count, from the census (the feed recounts only the editions it touches)
UPDATE public.ufc_aptos_collections c
   SET issuer_held = n.own
  FROM (SELECT x.aptos_collection_id, (count(*) FILTER (WHERE x.owner_address = '0x80f686c7bba12a0fce839ff160cb69774715497288996b861528727ccd256cdb'))::int AS own
          FROM public.ufc_aptos_census x GROUP BY 1) n
 WHERE c.aptos_collection_id = n.aptos_collection_id
   AND c.issuer_held IS NOT NULL AND c.issuer_held IS DISTINCT FROM n.own;
