-- DB invariant: the Panini Collection tab's answer for a walked profile (2026-12-30).
--   public.panini_profile_holdings_live(text, integer)            the answer computed from the cards (the body it had before)
--   public.refresh_panini_profile_holdings_stored(integer)       stores it for profiles of 1,000 cards or more
--   public.panini_profile_holdings(text, integer)                 the stored answer when it may stand in, otherwise the live one
-- Claims:
--   1. THE CORE ONE. What the tab gets from a stored answer equals the live answer, at every limit.
--   2. A stored answer is NOT used once it is 12 hours old or the profile's state changed; a small collection is never stored.
--   3. The refresh takes what is due and only that: never stored, a newer walk, or six hours old. A profile that fell under
--      1,000 cards or disappeared is removed. A run that is killed changes nothing and says ok = false.
--
-- The three functions below are VERBATIM from supabase/migrations/20261231040535_audit_20261230_panini_large_collections_are_answered_from_a_stored_copy.sql
-- (__tests__/db-invariants-drift-guard.test.ts fails CI on drift).

BEGIN;

create table public.panini_collector_walks (username text primary key, last_walk_at timestamptz, last_complete_at timestamptz, profile_state text, reported_total int, cards_collected int, unopened_packs int, last_error text);
create table public.panini_user_holdings (username text, url_key text, psku text, serial_number int, mint_cap int, athlete text, cardset text, sport text, image_url text, first_seen_at timestamptz, last_seen_at timestamptz, primary key (username, url_key));
create table public.panini_card_serials (sku text primary key, edition_external_id text, is_listed boolean, owner text, price_usd numeric, is_number_one boolean, is_jersey_mint boolean, is_perfect_mint boolean, is_special boolean, captured_at timestamptz);
create table public.panini_editions (external_id text primary key, player_name text, set_name text, tier text, thumbnail_url text);
create table public.editions (id uuid primary key default gen_random_uuid(), collection_id uuid, external_id text);
create table public.edition_fmv_current (edition_id uuid primary key, fmv_usd numeric, confidence text);
CREATE TABLE public.panini_profile_holdings_stored (
  username    text PRIMARY KEY,
  payload     jsonb NOT NULL,
  computed_at timestamptz NOT NULL
);

CREATE OR REPLACE FUNCTION public.panini_asset_url(p_path text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = public
AS $$
  SELECT CASE
    WHEN p_path IS NULL THEN NULL
    WHEN btrim(p_path) LIKE 'https://assets.paniniamerica.net/catalog/product/%'
         AND btrim(p_path) !~ '\.\.' THEN btrim(p_path)
    WHEN btrim(p_path) ~ '^[A-Za-z0-9][A-Za-z0-9._/-]*$'
         AND btrim(p_path) !~ '\.\.'
         AND btrim(p_path) !~ '//' THEN 'https://assets.paniniamerica.net/catalog/product/' || btrim(p_path)
    ELSE NULL
  END
$$;

CREATE OR REPLACE FUNCTION public.panini_profile_holdings_live(p_username text, p_limit integer DEFAULT 200)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = public
AS $function$
  WITH u AS (SELECT lower(btrim(p_username)) AS username),
  walk AS (SELECT w.* FROM panini_collector_walks w, u WHERE w.username = u.username),
  base AS (
    SELECT h.*, s.edition_external_id, s.is_listed AS s_is_listed, s.owner AS s_owner, s.price_usd AS s_price_usd,
           s.is_number_one, s.is_jersey_mint, s.is_perfect_mint, s.is_special AS s_is_special,
           (coalesce(s.owner, '') <> '' AND lower(s.owner) <> u.username AND s.captured_at > h.last_seen_at) AS moved
    FROM panini_user_holdings h
    JOIN u ON u.username = h.username
    LEFT JOIN panini_card_serials s ON s.sku = h.url_key
  ),
  held AS (
    SELECT b.url_key, coalesce(b.edition_external_id, b.psku) AS psku, b.serial_number, b.mint_cap, b.last_seen_at,
           (b.s_is_listed AND lower(b.s_owner) = u.username) AS is_listed,
           CASE WHEN b.s_is_listed AND lower(b.s_owner) = u.username THEN b.s_price_usd END AS price_usd,
           b.is_number_one, b.is_jersey_mint, b.is_perfect_mint,
           coalesce(b.s_is_special, false) AS is_special,
           coalesce(pe.player_name, b.athlete) AS player_name,
           coalesce(pe.set_name, b.cardset) AS set_name,
           pe.tier::text AS tier, b.sport,
           public.panini_asset_url(coalesce(pe.thumbnail_url, b.image_url)) AS thumbnail_url,
           (pe.external_id IS NOT NULL) AS catalogued,
           f.fmv_usd, f.confidence::text AS confidence
    FROM base b
    JOIN u ON true
    LEFT JOIN panini_editions pe ON pe.external_id = coalesce(b.edition_external_id, b.psku)
    LEFT JOIN editions e
      ON e.collection_id = 'd1a0a7f5-609a-49f4-a1a7-4eaac55b020b'
     AND e.external_id = coalesce(b.edition_external_id, b.psku)
    LEFT JOIN edition_fmv_current f ON f.edition_id = e.id
    WHERE NOT b.moved
  )
  SELECT jsonb_build_object(
    'username', (SELECT username FROM u),
    'walk', (SELECT jsonb_build_object(
               'last_walk_at', last_walk_at, 'last_complete_at', last_complete_at,
               'profile_state', profile_state, 'reported_total', reported_total,
               'cards_collected', cards_collected, 'unopened_packs', unopened_packs,
               'last_error', last_error) FROM walk),
    'cards_held',       (SELECT count(*) FROM held),
    'cards_moved_since_seen', (SELECT count(*) FROM base WHERE moved),
    'editions',         (SELECT count(DISTINCT psku) FROM held),
    'catalogued_cards', (SELECT count(*) FROM held WHERE catalogued),
    'special_serials',  (SELECT count(*) FROM held WHERE is_special),
    'listed_now',       (SELECT count(*) FROM held WHERE is_listed IS TRUE),
    'fmv_held_usd',     (SELECT round(sum(fmv_usd), 2) FROM held WHERE fmv_usd > 0),
    'fmv_priced_cards', (SELECT count(*) FROM held WHERE fmv_usd > 0),
    'cards', COALESCE((
      SELECT jsonb_agg(to_jsonb(c.*) ORDER BY c.fmv_usd DESC NULLS LAST, c.sku)
      FROM (
        SELECT url_key AS sku, psku AS edition_external_id, serial_number, mint_cap,
               coalesce(is_listed, false) AS is_listed, price_usd AS ask_usd,
               NULL::numeric AS last_sale_usd, NULL::timestamptz AS last_sale_at,
               last_seen_at AS captured_at, is_number_one, is_jersey_mint, is_perfect_mint,
               player_name, set_name, tier, sport, catalogued, thumbnail_url, fmv_usd, confidence
        FROM held
        ORDER BY fmv_usd DESC NULLS LAST, url_key
        LIMIT LEAST(GREATEST(COALESCE(p_limit, 200), 1), 500)
      ) c
    ), '[]'::jsonb)
  )
$function$;

CREATE OR REPLACE FUNCTION public.refresh_panini_profile_holdings_stored(p_max integer DEFAULT 2)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_started timestamptz := clock_timestamp();
  v_user    text;
  v_written integer := 0;
  v_due     integer;
  v_gone    integer;
BEGIN
  -- Due: never stored, stored for an earlier walk of the profile, or stored over six hours ago (prices and listings move).
  SELECT count(*)::int INTO v_due
    FROM panini_collector_walks w LEFT JOIN panini_profile_holdings_stored s ON s.username = w.username
   WHERE w.cards_collected >= 1000
     AND (s.username IS NULL OR s.computed_at < now() - interval '6 hours'
          OR (s.payload->'walk'->>'last_walk_at')::timestamptz IS DISTINCT FROM w.last_walk_at);

  FOR v_user IN
    SELECT w.username
      FROM panini_collector_walks w LEFT JOIN panini_profile_holdings_stored s ON s.username = w.username
     WHERE w.cards_collected >= 1000
       AND (s.username IS NULL OR s.computed_at < now() - interval '6 hours'
            OR (s.payload->'walk'->>'last_walk_at')::timestamptz IS DISTINCT FROM w.last_walk_at)
     ORDER BY s.computed_at NULLS FIRST, w.username
     LIMIT greatest(1, least(coalesce(p_max, 2), 10))
  LOOP
    INSERT INTO panini_profile_holdings_stored AS t (username, payload, computed_at)
    VALUES (v_user, panini_profile_holdings_live(v_user, 500), clock_timestamp())
    ON CONFLICT (username) DO UPDATE SET payload = excluded.payload, computed_at = excluded.computed_at;
    v_written := v_written + 1;
  END LOOP;

  DELETE FROM panini_profile_holdings_stored s
   WHERE NOT EXISTS (SELECT 1 FROM panini_collector_walks w WHERE w.username = s.username AND w.cards_collected >= 1000);
  GET DIAGNOSTICS v_gone = ROW_COUNT;

  RETURN jsonb_build_object('ok', true, 'written', v_written, 'due', v_due, 'removed', v_gone,
    'compute_ms', (extract(epoch FROM clock_timestamp() - v_started) * 1000)::integer);
EXCEPTION WHEN query_canceled OR OTHERS THEN
  -- query_canceled is named: OTHERS alone does not catch a statement-timeout kill (57014). Everything above is undone.
  RETURN jsonb_build_object('ok', false, 'written', 0, 'error', SQLERRM, 'sqlstate', SQLSTATE);
END
$function$;

CREATE OR REPLACE FUNCTION public.panini_profile_holdings(p_username text, p_limit integer DEFAULT 200)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = public
AS $function$
  WITH st AS MATERIALIZED (
    -- The stored answer of a large collection, while it is under twelve hours old and Panini still shows the profile
    -- the way it did then (one that has gone private is answered live, so the page says so at once).
    SELECT s.payload, s.computed_at
      FROM panini_profile_holdings_stored s
      JOIN panini_collector_walks w ON w.username = s.username
     WHERE s.username = lower(btrim(p_username))
       AND s.computed_at >= now() - interval '12 hours'
       AND s.payload->'walk'->>'profile_state' IS NOT DISTINCT FROM w.profile_state
  )
  SELECT CASE WHEN EXISTS (SELECT 1 FROM st) THEN (
      SELECT st.payload || jsonb_build_object(
               'cards', jsonb_path_query_array(st.payload->'cards', '$[0 to $last]',
                          jsonb_build_object('last', LEAST(GREATEST(COALESCE(p_limit, 200), 1), 500) - 1)),
               'stored_at', st.computed_at)
        FROM st)
    -- stored_at null = computed for this request.
    ELSE panini_profile_holdings_live(p_username, p_limit) || jsonb_build_object('stored_at', NULL) END
$function$;

insert into panini_editions select 'e' || g, 'P' || g, 'S', 'RARE', 'pack/' || g || '.png' from generate_series(1, 40) g where g % 9 <> 0;
insert into editions (collection_id, external_id) select 'd1a0a7f5-609a-49f4-a1a7-4eaac55b020b', 'e' || g from generate_series(1, 40) g where g % 9 <> 0;
insert into edition_fmv_current select id, 1 + (substring(external_id from 2))::int % 7, 'LOW' from editions where (substring(external_id from 2))::int % 5 <> 0;
insert into panini_collector_walks values
  ('big',   now() - interval '1 hour', null, 'public', 1201, 1200, 3, 'partial'),
  ('big2',  now() - interval '1 hour', null, 'public', 1000, 1000, 0, null),
  ('small', now() - interval '1 hour', now() - interval '1 hour', 'public', 999, 999, null, null);
insert into panini_user_holdings select u, u || '-' || lpad(g::text, 5, '0'), 'e' || (1 + g % 40), g, 1500, 'A', 'C', 'Basketball', null, now(), now() - interval '1 day'
  from (values ('big', 1200), ('big2', 1000), ('small', 999)) v(u, n), lateral generate_series(1, n) g;
-- Every 4th card has no serial row; every 10th is listed; every 13th belongs to someone else since the walk.
insert into panini_card_serials select h.url_key, case when h.serial_number % 6 = 0 then 'e1' else h.psku end, h.serial_number % 10 = 0,
    case when h.serial_number % 13 = 0 then 'Other' else initcap(h.username) end, h.serial_number, h.serial_number = 1, false, false, h.serial_number % 50 = 0, now()
  from panini_user_holdings h where h.serial_number % 4 <> 0;

select _assert((panini_profile_holdings('big', 500)->>'stored_at') is null and panini_profile_holdings('big', 500) - 'stored_at' = panini_profile_holdings_live('big', 500), 'A1 nothing stored: the live answer');
select _assert((select (r->>'ok')::boolean and (r->>'written')::int = 1 and (r->>'due')::int = 2 from refresh_panini_profile_holdings_stored(1) r), 'B1 p_max bounds a run, and due counts what waits');
select _assert((select (r->>'written')::int = 1 and (r->>'due')::int = 1 from refresh_panini_profile_holdings_stored() r), 'B2 the next run takes the other one');
select _assert((select array_agg(username order by username) = array['big', 'big2'] from panini_profile_holdings_stored), 'B3 the 999-card profile is never stored');
select _assert((select (r->>'written')::int = 0 and (r->>'ok')::boolean from refresh_panini_profile_holdings_stored() r), 'B4 nothing due: nothing written, ok');
select _assert((select count(*) = 14 and bool_and((panini_profile_holdings(u, n)->>'stored_at') is not null and panini_profile_holdings(u, n) - 'stored_at' = panini_profile_holdings_live(u, n))
  from (values ('big'), ('big2')) a(u), (values (1), (2), (200), (500), (9999), (0), (null::int)) b(n)), 'C1 the stored answer equals the live one at every limit');
select _assert((select (p->>'cards_held')::int > 1000 and jsonb_array_length(p->'cards') = 500 and (p->>'listed_now')::int > 0 and (p->>'cards_moved_since_seen')::int > 0 and (p->>'fmv_held_usd')::numeric > 0 from panini_profile_holdings(' BIG ', 500) p), 'C2 not an empty comparison, and the name is folded');

-- A price changes: the stored answer is kept until it is due, then follows.
update edition_fmv_current set fmv_usd = fmv_usd + 100;
select _assert(panini_profile_holdings('big', 500)->>'fmv_held_usd' <> panini_profile_holdings_live('big', 500)->>'fmv_held_usd', 'D1 a young stored answer stands');
update panini_profile_holdings_stored set computed_at = now() - interval '6 hours 1 minute' where username = 'big';
select _assert((select (r->>'written')::int = 1 from refresh_panini_profile_holdings_stored() r), 'D the due one is refreshed');
select _assert(panini_profile_holdings('big', 500) - 'stored_at' = panini_profile_holdings_live('big', 500), 'D2 six hours old: refreshed');
update panini_collector_walks set last_walk_at = now() - interval '1 minute' where username = 'big2';
select _assert((select (r->>'written')::int = 1 from refresh_panini_profile_holdings_stored() r), 'D the due one is refreshed');
select _assert((panini_profile_holdings('big2', 1)->'walk'->>'last_walk_at')::timestamptz = now() - interval '1 minute', 'D3 a newer walk: refreshed');

update edition_fmv_current set fmv_usd = fmv_usd + 100;
update panini_profile_holdings_stored set computed_at = now() - interval '12 hours 1 minute' where username = 'big';
select _assert((panini_profile_holdings('big', 500)->>'stored_at') is null and panini_profile_holdings('big', 500) - 'stored_at' = panini_profile_holdings_live('big', 500), 'E1 past twelve hours: live');
update panini_collector_walks set profile_state = 'private' where username = 'big2';
select _assert((select (p->>'stored_at') is null and p->'walk'->>'profile_state' = 'private' from panini_profile_holdings('big2', 1) p), 'E2 a profile that went private is answered live');
select _assert((select (p->>'cards_held')::int = 0 and p->'walk' = 'null'::jsonb and (p->>'stored_at') is null from panini_profile_holdings('nobody', 5) p), 'E3 a name never walked');

-- A killed run: nothing changes, ok = false.
create function public.zz_slow() returns trigger language plpgsql as $$ begin perform pg_sleep(5); return new; end $$;
create trigger zz_slow before insert on panini_profile_holdings_stored for each row execute function zz_slow();
create temp table before_kill as select * from panini_profile_holdings_stored;
set local statement_timeout = '700ms';
create temp table killed as select refresh_panini_profile_holdings_stored() r;
set local statement_timeout = 0;
select _assert((select (r->>'ok')::boolean = false and r->>'sqlstate' = '57014' and (r->>'written')::int = 0 from killed) and not exists (select * from before_kill except select * from panini_profile_holdings_stored), 'F1 a killed run says so and changes nothing');
drop trigger zz_slow on panini_profile_holdings_stored;

update panini_collector_walks set cards_collected = 900 where username = 'big2';
select _assert((select (r->>'removed')::int = 1 from refresh_panini_profile_holdings_stored() r), 'G0 one removed');
select _assert(not exists (select 1 from panini_profile_holdings_stored where username = 'big2'), 'G1 under 1,000 cards: removed');
select _assert((select not prosecdef from pg_proc where proname = 'panini_profile_holdings'), 'H1 the tab''s read runs as its caller');

DO $$ BEGIN RAISE NOTICE '✓ panini_profile_holdings: a stored answer equals the live one, and stands in only while it may'; END $$;

ROLLBACK;
