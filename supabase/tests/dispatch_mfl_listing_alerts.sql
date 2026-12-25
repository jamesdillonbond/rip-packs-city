-- DB invariant: dispatch_mfl_listing_alerts + get_mfl_listing_matches (2026-12-24, MFL price alerts). Migration: see
-- the drift-guard registrations; the DDL below is a VERBATIM copy. Claims:
--   M1. position, rating, age and price all narrow; an open end does not; cheapest first;
--   M2. a sold listing, the reader's own listing, and a row left from an older walk never match;
--   D1. a listing is told once per linked channel, and only when it is newer than the marker;
--   D2. the marker is the newest listing in the CACHE, so one written by a walk still running is told later;
--   D3. no linked channel: nothing is sent and the marker stays; a paused alert is not looked at;
--   D4. a read over 30 hours old sends nothing and moves no marker.
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE TABLE mfl_open_listings_cache (listing_id bigint, player_id bigint, price_usd numeric, seller_address text, listed_at timestamptz, seen_at timestamptz, walk_finished_at timestamptz, age int, name text, overall int, positions text[]);
CREATE TABLE mfl_listings (listing_id bigint, first_seen_at timestamptz);
CREATE TABLE flow_item_sales (collection_id uuid, kind text, nft_id bigint, sold_at timestamptz);
CREATE TABLE saved_wallets (user_id uuid, wallet_addr text);
CREATE TABLE mfl_listing_alerts (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_key text, position text, min_overall int, max_overall int, max_age int, max_price numeric,
  active boolean DEFAULT true, told_through timestamptz, last_checked_at timestamptz, last_fired_at timestamptz, last_fired_count int, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now());
CREATE TABLE alert_deliveries (owner_key text, channel text, channel_user_id text, alert_kind text, subject_key text, dedup_bucket text, payload jsonb,
  UNIQUE (owner_key, channel, alert_kind, subject_key, dedup_bucket));
CREATE FUNCTION get_owner_channel_targets(p_owner text, p_channel text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT CASE WHEN p_owner = 'nochan' THEN '[]'::jsonb ELSE '[{"channel":"email","channel_user_id":"a@b.c"},{"channel":"telegram","channel_user_id":"77"}]'::jsonb END $$;

-- >>> BEGIN verbatim get_mfl_listing_matches (keep byte-identical to the migration) >>>
CREATE OR REPLACE FUNCTION public.get_mfl_listing_matches(p_owner text, p_position text, p_min_overall integer, p_max_overall integer, p_max_age integer, p_max_price numeric, p_since timestamp with time zone, p_limit integer DEFAULT 10)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH w AS (
    SELECT max(c.walk_finished_at) AS walk FROM mfl_open_listings_cache c
  ), seen AS (
    SELECT max(l.first_seen_at) AS through FROM mfl_open_listings_cache c JOIN mfl_listings l ON l.listing_id = c.listing_id
  ), m AS MATERIALIZED (
    SELECT c.listing_id, c.player_id, c.name, c.positions, c.overall, c.age, c.price_usd, c.listed_at
    FROM w JOIN mfl_open_listings_cache c ON c.walk_finished_at = w.walk
    JOIN mfl_listings l ON l.listing_id = c.listing_id
    WHERE c.price_usd <= p_max_price
      AND (p_position IS NULL OR p_position = ANY (c.positions))
      AND (p_min_overall IS NULL OR c.overall >= p_min_overall)
      AND (p_max_overall IS NULL OR c.overall <= p_max_overall)
      AND (p_max_age IS NULL OR c.age <= p_max_age)
      AND (p_since IS NULL OR l.first_seen_at > p_since)
      -- never the reader's own listing
      AND NOT EXISTS (SELECT 1 FROM saved_wallets s WHERE s.user_id::text = p_owner AND lower(s.wallet_addr) = c.seller_address)
      -- nor one RPC has since seen sold
      AND NOT EXISTS (SELECT 1 FROM flow_item_sales s
                      WHERE s.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' AND s.kind = 'player'
                        AND s.nft_id = c.player_id AND s.sold_at > c.seen_at)
  )
  SELECT jsonb_build_object(
    'count', (SELECT count(*) FROM m),
    'read_at', (SELECT walk FROM w),
    'seen_through', (SELECT through FROM seen),
    'listings', COALESCE((SELECT jsonb_agg(jsonb_build_object('listing_id', t.listing_id, 'player_id', t.player_id, 'name', t.name,
                            'positions', to_jsonb(t.positions), 'overall', t.overall, 'age', t.age, 'price_usd', t.price_usd, 'listed_at', t.listed_at)
                            ORDER BY t.price_usd, t.overall DESC, t.listing_id)
                          FROM (SELECT * FROM m ORDER BY price_usd, overall DESC, listing_id LIMIT greatest(1, least(p_limit, 50))) t), '[]'::jsonb))
$function$;
-- <<< END verbatim get_mfl_listing_matches <<<

-- >>> BEGIN verbatim dispatch_mfl_listing_alerts (keep byte-identical to the migration) >>>
CREATE OR REPLACE FUNCTION public.dispatch_mfl_listing_alerts(p_max integer DEFAULT 100)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_a record;
  v_t jsonb;
  v_targets jsonb;
  v_m jsonb;
  v_walk timestamptz;
  v_seen timestamptz;
  v_eligible int := 0;
  v_scanned int := 0;
  v_quiet int := 0;
  v_fired int := 0;
  v_enqueued int := 0;
  v_no_channel int := 0;
  v_stopped_early boolean := false;
  v_started timestamptz := clock_timestamp();
BEGIN
  SELECT max(c.walk_finished_at), max(l.first_seen_at) INTO v_walk, v_seen
  FROM public.mfl_open_listings_cache c JOIN public.mfl_listings l ON l.listing_id = c.listing_id;
  -- Listings are read twice a day. A read over 30 hours old says nothing about what is for sale now.
  IF v_walk IS NULL OR v_walk < now() - interval '30 hours' THEN
    RETURN jsonb_build_object('scanned', 0, 'eligible', 0, 'enqueued', 0, 'skipped', 'stale_listings');
  END IF;

  SELECT count(*) INTO v_eligible
  FROM public.mfl_listing_alerts a
  WHERE a.active AND a.told_through < v_seen
    AND (a.last_checked_at IS NULL OR a.last_checked_at < v_walk OR a.last_checked_at < now() - interval '2 hours');

  FOR v_a IN
    SELECT a.*
    FROM public.mfl_listing_alerts a
    WHERE a.active AND a.told_through < v_seen
      AND (a.last_checked_at IS NULL OR a.last_checked_at < v_walk OR a.last_checked_at < now() - interval '2 hours')
    ORDER BY a.last_checked_at ASC NULLS FIRST, a.id
    LIMIT GREATEST(p_max, 1)
    FOR UPDATE SKIP LOCKED
  LOOP
    IF v_scanned > 0 AND clock_timestamp() - v_started > interval '12 seconds' THEN
      v_stopped_early := true;
      EXIT;
    END IF;
    v_scanned := v_scanned + 1;

    v_m := public.get_mfl_listing_matches(v_a.owner_key, v_a.position, v_a.min_overall, v_a.max_overall, v_a.max_age, v_a.max_price, v_a.told_through, 10);
    IF (v_m->>'count')::int = 0 THEN
      v_quiet := v_quiet + 1;
      UPDATE public.mfl_listing_alerts SET last_checked_at = now(), told_through = v_seen WHERE id = v_a.id;
      CONTINUE;
    END IF;

    v_targets := public.get_owner_channel_targets(v_a.owner_key, NULL);
    IF v_targets IS NULL OR jsonb_array_length(v_targets) = 0 THEN
      -- The marker stays: a listing still open when a channel is linked is still told.
      v_no_channel := v_no_channel + 1;
      UPDATE public.mfl_listing_alerts SET last_checked_at = now() WHERE id = v_a.id;
      CONTINUE;
    END IF;

    FOR v_t IN SELECT * FROM jsonb_array_elements(v_targets) LOOP
      INSERT INTO public.alert_deliveries
        (owner_key, channel, channel_user_id, alert_kind, subject_key, dedup_bucket, payload)
      VALUES (v_a.owner_key, v_t->>'channel', v_t->>'channel_user_id', 'mfl_listing', v_a.id::text,
              to_char(v_seen AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISS'),
              v_m || jsonb_build_object('alert_id', v_a.id, 'position', v_a.position, 'min_overall', v_a.min_overall,
                'max_overall', v_a.max_overall, 'max_age', v_a.max_age, 'max_price', v_a.max_price))
      ON CONFLICT (owner_key, channel, alert_kind, subject_key, dedup_bucket) DO NOTHING;
      IF FOUND THEN v_enqueued := v_enqueued + 1; END IF;
    END LOOP;
    UPDATE public.mfl_listing_alerts
    SET last_checked_at = now(), told_through = v_seen, last_fired_at = now(), last_fired_count = (v_m->>'count')::int
    WHERE id = v_a.id;
    v_fired := v_fired + 1;
  END LOOP;

  RETURN jsonb_build_object('scanned', v_scanned, 'eligible', v_eligible, 'quiet', v_quiet, 'fired', v_fired,
    'enqueued', v_enqueued, 'no_channel', v_no_channel, 'stopped_early', v_stopped_early, 'listings_read', v_walk);
END;
$function$;
-- <<< END verbatim dispatch_mfl_listing_alerts <<<

INSERT INTO saved_wallets VALUES ('00000000-0000-0000-0000-0000000000aa', '0xMINE');
INSERT INTO mfl_listings SELECT i, now() - interval '3 hours' FROM generate_series(1, 7) i;
UPDATE mfl_listings SET first_seen_at = now() - interval '2 days' WHERE listing_id = 1;
INSERT INTO mfl_listings VALUES (8, now() - interval '5 minutes');
INSERT INTO mfl_open_listings_cache VALUES
  (1, 101, 5, '0xs', now(), now() - interval '2 hours', now() - interval '2 hours', 24, 'Old listing', 72, '{ST}'),
  (2, 102, 4, '0xs', now(), now() - interval '2 hours', now() - interval '2 hours', 30, 'New striker', 71, '{CF,ST}'),
  (3, 103, 3, '0xs', now(), now() - interval '2 hours', now() - interval '2 hours', 22, 'Keeper', 75, '{GK}'),
  (4, 104, 9, '0xs', now(), now() - interval '2 hours', now() - interval '2 hours', 22, 'Too dear', 80, '{ST}'),
  (5, 105, 2, '0xmine', now(), now() - interval '2 hours', now() - interval '2 hours', 22, 'Own listing', 80, '{ST}'),
  (6, 106, 2, '0xs', now(), now() - interval '2 hours', now() - interval '2 hours', 22, 'Sold since', 80, '{ST}'),
  (7, 107, 1, '0xs', now(), now() - interval '1 day', now() - interval '1 day', 22, 'Older walk', 80, '{ST}');
INSERT INTO flow_item_sales VALUES ('46701f87-dc58-4edd-b38a-7b44d7acf6d4', 'player', 106, now() - interval '1 hour');

SELECT _assert_eq((SELECT string_agg(x->>'name', ',') FROM jsonb_array_elements(get_mfl_listing_matches('00000000-0000-0000-0000-0000000000aa', 'ST', 70, NULL, NULL, 5, NULL, 10)->'listings') x), 'New striker,Old listing', 'M1/M2: strikers 70+ at $5, cheapest first, no own, sold or old-walk listing');
SELECT _assert_eq((SELECT r->>'count' FROM get_mfl_listing_matches('x', NULL, NULL, 74, 24, 5, NULL, 10) r), '1', 'M1: a rating ceiling and an age ceiling narrow');
SELECT _assert_eq((SELECT r->>'count' FROM get_mfl_listing_matches('x', NULL, NULL, NULL, NULL, 5, NULL, 1) r), '4', 'M1: open ends match all; count is not the limit');

INSERT INTO mfl_listing_alerts (owner_key, position, min_overall, max_price, active, told_through) VALUES
  ('00000000-0000-0000-0000-0000000000aa', 'ST', 70, 5, true, now() - interval '1 day'), ('nochan', 'ST', 70, 5, true, now() - interval '1 day'),
  ('paused', 'ST', 70, 5, false, now() - interval '1 day'), ('quiet', 'LWB', 70, 5, true, now() - interval '1 day');
SELECT _assert_eq((SELECT concat_ws(':', r->>'scanned', r->>'fired', r->>'enqueued', r->>'no_channel', r->>'quiet') FROM dispatch_mfl_listing_alerts(50) r), '3:1:2:1:1', 'D1/D3: who is told, each counted');
SELECT _assert_eq((SELECT string_agg(channel || '=' || (payload->>'count') || ' ' || (payload->'listings'->0->>'name'), ',' ORDER BY channel) FROM alert_deliveries), 'email=1 New striker,telegram=1 New striker', 'D1: only the listing newer than the marker');
SELECT _assert_eq((SELECT string_agg(owner_key, ',' ORDER BY owner_key) FROM mfl_listing_alerts WHERE told_through = now() - interval '3 hours'), '00000000-0000-0000-0000-0000000000aa,quiet', 'D2/D3: the marker is the newest CACHED listing, and stays for no channel');
UPDATE mfl_listing_alerts SET last_checked_at = now() - interval '3 hours';
SELECT _assert_eq((SELECT r->>'fired' FROM dispatch_mfl_listing_alerts(50) r), '0', 'D1: a second tick tells nothing again');
INSERT INTO mfl_open_listings_cache VALUES (8, 108, 1, '0xs', now(), now(), now(), 20, 'From the running walk', 90, '{ST}');
UPDATE mfl_listing_alerts SET last_checked_at = now() - interval '3 hours';
SELECT _assert_eq((SELECT (r->>'fired') FROM dispatch_mfl_listing_alerts(50) r), '1', 'D2: told once the cache shows it');
UPDATE mfl_open_listings_cache SET walk_finished_at = now() - interval '31 hours';
UPDATE mfl_listing_alerts SET told_through = now() - interval '9 days', last_checked_at = NULL;
SELECT _assert_eq((SELECT (r->>'skipped') || ':' || (SELECT count(*) FROM mfl_listing_alerts WHERE last_checked_at IS NOT NULL) FROM dispatch_mfl_listing_alerts(50) r), 'stale_listings:0', 'D4: an old read sends nothing and touches no alert');

SELECT '✓ dispatch_mfl_listing_alerts invariants pass' AS result;
ROLLBACK;
