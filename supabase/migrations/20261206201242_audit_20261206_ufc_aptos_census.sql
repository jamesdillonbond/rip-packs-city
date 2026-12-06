-- audit_20261206_ufc_aptos_census — UFC Strike: a full holder census from Aptos, and the leaderboard built on it.
--
-- 2026-12-06 12:12 PM PT (Cowork cloud; Trevor: "Connect to the repo and do all you can").
-- Before: UFC's Top Collector Leaderboard was built from wallet_moments_cache (312 wallets RPC had looked up on
-- Flow, 7,616 Moments), so get_entity_top_fans said census_complete=false and every UFC fighter page rendered
-- "waiting on a full on-chain count". UFC lives on Aptos now: 526,719 Moments under 591 issuer collections, and
-- the Aptos indexer returns every token and its owner keylessly.
--
-- 1. ufc_aptos_census: one row per UFC Moment on Aptos (owner, serial). Written only by
--    scripts/ufc-aptos-census.mjs (last step of .github/workflows/ufc-aptos-sales-ingest.yml). Service role only.
-- 2. ufc_aptos_collections.census_read_at / census_tokens: when a collection was last read to its end, and how
--    many held tokens that pass saw.
-- 3. ufc_aptos_census_is_complete(): every collection with supply was read to its end in the last 4 days and the
--    census holds within 2 % of the supply. Fail closed: false when anything is unread or old.
-- 4. refresh_entity_top_fans: UFC reads the census (source 'aptos_census') when complete; while it has never
--    been complete the old walked-wallet arm still runs (and still renders as not-a-census); once the census has
--    owned the leaderboard a stale census keeps the previous set and logs ok=false.
-- 5. get_entity_top_fans: 'aptos_census' is a full census.
--
-- Applied through the MCP as the table DDL plus a DO block that replaced exactly the anchors below in the live
-- function text; the live prosrc md5s equal these literal bodies (refresh bb71c3f3…, reader ca4025b7…), read back
-- after the apply.
--
-- Revert: re-apply both functions from 20261128020000_audit_20261127_top_collector_census.sql;
--   DROP FUNCTION public.ufc_aptos_census_is_complete(); DROP TABLE public.ufc_aptos_census;
--   ALTER TABLE public.ufc_aptos_collections DROP COLUMN census_read_at, DROP COLUMN census_tokens;
--   then SELECT refresh_entity_top_fans('9b4824a8-736d-4a96-b450-8dcc0c46b023');

SET LOCAL lock_timeout = '3s';

CREATE TABLE IF NOT EXISTS public.ufc_aptos_census (
  token_data_id       text PRIMARY KEY,
  aptos_collection_id text NOT NULL,
  edition_id          uuid,
  owner_address       text NOT NULL,
  serial_number       integer,
  read_at             timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ufc_aptos_census_collection_idx ON public.ufc_aptos_census (aptos_collection_id, token_data_id);
CREATE INDEX IF NOT EXISTS ufc_aptos_census_owner_idx ON public.ufc_aptos_census (owner_address);
ALTER TABLE public.ufc_aptos_census ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ufc_aptos_census FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ufc_aptos_census TO service_role;
COMMENT ON TABLE public.ufc_aptos_census IS 'One row per UFC Strike Moment on Aptos: who holds it. Written by scripts/ufc-aptos-census.mjs. A listed Moment is owned by its listing object (map through ufc_aptos_listings.listing_address). Service role only.';

ALTER TABLE public.ufc_aptos_collections
  ADD COLUMN IF NOT EXISTS census_read_at timestamptz,
  ADD COLUMN IF NOT EXISTS census_tokens integer;

CREATE OR REPLACE FUNCTION public.ufc_aptos_census_is_complete()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT NOT EXISTS (
           SELECT 1 FROM ufc_aptos_collections c
            WHERE coalesce(c.current_supply, 1) > 0
              AND (c.census_read_at IS NULL OR c.census_read_at < now() - interval '4 days'))
     AND (SELECT count(*) FROM ufc_aptos_collections) > 0
     AND (SELECT count(*) FROM ufc_aptos_census)
         BETWEEN (SELECT sum(current_supply) FROM ufc_aptos_collections) * 0.98
             AND (SELECT sum(current_supply) FROM ufc_aptos_collections) * 1.02;
$$;
-- anon-exec: revoked (ufc_aptos_census_is_complete) — new SECDEF reader; service role and the refresh only.
REVOKE EXECUTE ON FUNCTION public.ufc_aptos_census_is_complete() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ufc_aptos_census_is_complete() TO postgres, service_role, cron_heavy;

CREATE OR REPLACE FUNCTION public.refresh_entity_top_fans(p_collection_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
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
      -- its listing object on Aptos, so it is counted for the seller. UFC Strike's own store wallet and issuer
      -- account hold unsold stock, not a collection, and are left out. Moments still on Flow are not counted:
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
       WHERE coalesce(l.seller, c.owner_address) NOT IN (
               '0x8a94446716e60160571b930bd1097b31c7788decbe4d375802bebfc79d928e7f',
               '0x80f686c7bba12a0fce839ff160cb69774715497288996b861528727ccd256cdb')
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
$$;
-- anon-exec: unchanged (refresh_entity_top_fans) — CREATE OR REPLACE of an existing fn; ACL preserved, verified has_function_privilege('anon')=false on 2026-12-06.

CREATE OR REPLACE FUNCTION public.get_entity_top_fans(
  p_collection_id uuid, p_kind text, p_key text, p_name text DEFAULT NULL, p_limit integer DEFAULT 10)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
SET statement_timeout = '8s'
AS $$
DECLARE
  v_pinnacle CONSTANT uuid := '7dd9dd11-e8b6-45c4-ac99-71331f959714';
  v_limit    integer := least(greatest(coalesce(p_limit, 10), 1), 25);
  v_run      entity_top_fans_runs%ROWTYPE;
  v_keys     text[];
  v_pid      uuid;
  v_tot_n    integer;
  v_out      jsonb;
BEGIN
  IF p_collection_id IS NULL OR p_kind NOT IN ('team', 'player', 'franchise') OR coalesce(p_key, '') = '' THEN
    RETURN NULL;
  END IF;
  SELECT * INTO v_run FROM entity_top_fans_runs WHERE collection_id = p_collection_id;
  IF NOT FOUND THEN RETURN NULL; END IF;

  IF p_kind = 'team' THEN
    IF p_collection_id = v_pinnacle THEN
      v_keys := ARRAY[p_key];
    ELSE
      v_keys := ARRAY(SELECT DISTINCT s FROM unnest(public.team_franchise_slugs(p_collection_id, p_key) || ARRAY[p_key]) s);
    END IF;
  ELSIF p_kind = 'player' THEN
    IF p_collection_id = v_pinnacle THEN
      v_keys := ARRAY[lower(btrim(coalesce(p_name, p_key)))];
    ELSE
      IF p_key ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN v_pid := p_key::uuid; END IF;
      v_keys := ARRAY[p_key]
        || CASE WHEN p_name IS NULL THEN ARRAY[]::text[] ELSE ARRAY['name:' || p_name] END
        || CASE WHEN p_name IS NULL OR v_pid IS NULL THEN ARRAY[]::text[] ELSE
             ARRAY(SELECT p2.id::text FROM players p2
                    WHERE p2.collection_id = p_collection_id AND p2.name = p_name AND p2.id <> v_pid
                      AND NOT public.edition_player_is_other_person(p2.id, v_pid)) END;
    END IF;
  ELSE
    v_keys := ARRAY[p_key];
  END IF;

  SELECT count(*) INTO v_tot_n FROM entity_top_fans_totals t
   WHERE t.collection_id = p_collection_id AND t.entity_kind = p_kind AND t.entity_key = ANY (v_keys);

  WITH agg AS (
    SELECT f.owner, sum(f.items)::int AS items, sum(f.special_items)::int AS special_items,
           round(sum(f.fmv_usd), 2) AS fmv_usd, sum(f.fmv_items)::int AS fmv_items
      FROM entity_top_fans f
     WHERE f.collection_id = p_collection_id AND f.entity_kind = p_kind AND f.entity_key = ANY (v_keys)
     GROUP BY f.owner
  ), ranked AS (
    SELECT a.*,
           row_number() OVER (ORDER BY a.items DESC, a.fmv_usd DESC NULLS LAST, a.owner) AS r_items,
           row_number() OVER (ORDER BY a.fmv_usd DESC NULLS LAST, a.items DESC, a.owner) AS r_fmv,
           row_number() OVER (ORDER BY a.special_items DESC NULLS LAST, a.fmv_usd DESC NULLS LAST, a.owner) AS r_special
      FROM agg a
  ), top AS (
    SELECT * FROM ranked
     WHERE r_items <= v_limit OR r_fmv <= v_limit OR (r_special <= v_limit AND coalesce(special_items, 0) > 0)
  )
  SELECT jsonb_build_object(
    'refreshed_at',    v_run.refreshed_at,
    'source',          v_run.source,
    'special_tracked', p_collection_id <> v_pinnacle,
    -- true only when the owner source is a census of EVERY holder; the page ranks only then.
    'census_complete', v_run.source IN ('dune_census', 'panini_card_serials', 'wallet_moments_cache (candy census)', 'aptos_census'),
    -- holders/items are exact for one key; across several labels an owner can be counted under each, so no total.
    'holders',         CASE WHEN v_tot_n <= 1 THEN coalesce((SELECT sum(t.holders) FROM entity_top_fans_totals t
                              WHERE t.collection_id = p_collection_id AND t.entity_kind = p_kind AND t.entity_key = ANY (v_keys)), 0) END,
    'items',           coalesce((SELECT sum(t.items) FROM entity_top_fans_totals t
                              WHERE t.collection_id = p_collection_id AND t.entity_kind = p_kind AND t.entity_key = ANY (v_keys)), 0),
    'rows', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'owner', t.owner,
               'username', CASE WHEN p_collection_id = 'd1a0a7f5-609a-49f4-a1a7-4eaac55b020b'::uuid THEN t.owner ELSE wu.username END,
               'items', t.items, 'special_items', t.special_items, 'fmv_usd', t.fmv_usd, 'fmv_items', t.fmv_items)
             ORDER BY t.r_fmv)
        FROM top t
        LEFT JOIN LATERAL (SELECT u.username FROM wallet_usernames u WHERE u.wallet_addr = t.owner AND u.username IS NOT NULL LIMIT 1) wu ON true
    ), '[]'::jsonb)
  ) INTO v_out;
  RETURN v_out;
END;
$$;
-- anon-exec: unchanged (get_entity_top_fans) — CREATE OR REPLACE of an existing fn; ACL preserved, verified has_function_privilege('anon')=false on 2026-12-06.
