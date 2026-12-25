-- audit_20261224_mfl_listing_alerts — 2026-12-24 (Claude cloud, attended; Trevor "Yes do it all … just do it", 8:43 PM PT).
--
-- WHY: price alerts were the last useful gap between MFL and the edition collections. An edition alert names one
-- edition; every MFL Player is one of a kind, so an MFL alert names a KIND of Player: position, rating, age, price.
--
-- HOW: dispatch_mfl_listing_alerts, a leg of the alerts-dispatch cron, over mfl_open_listings_cache, which holds what
-- MFL's own API listed in the last three days as read twice a day (4:19 and 10:19 PM PT, Trevor's Chrome). No new read.
--   * told_through is the newest first_seen_at the reader has been told about. A walk in progress writes listings
--     before the cache shows them, so the marker is taken from the CACHE (seen_through), never from now().
--   * Never the reader's own listing; never one RPC has since seen sold; nothing at all from a read over 30 hours old.
--   * Nothing is dropped for a reader with no linked channel, while the listing is still open.
--
-- anon-exec: get_mfl_listing_matches is revoked from PUBLIC, anon and authenticated below; service_role only
-- anon-exec: dispatch_mfl_listing_alerts is revoked from PUBLIC, anon and authenticated below; service_role only
-- anon-exec: get_mfl_listing_alerts is revoked from PUBLIC, anon and authenticated below; service_role only
--
-- REVERT:
--   DROP FUNCTION public.dispatch_mfl_listing_alerts(integer);
--   DROP FUNCTION public.get_mfl_listing_alerts(text);
--   DROP FUNCTION public.get_mfl_listing_matches(text, text, integer, integer, integer, numeric, timestamptz, integer);
--   DROP TABLE public.mfl_listing_alerts;
--   then re-add the nine-value alert_kind CHECK from 20261225020011_audit_20261224_mfl_squad_alerts.sql
--   (only after deleting any 'mfl_listing' rows).

SET LOCAL lock_timeout = '3s';

CREATE TABLE public.mfl_listing_alerts (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_key        text NOT NULL,
  position         text CHECK (position IN ('GK','CB','LB','RB','LWB','RWB','CDM','CM','CAM','LM','RM','LW','RW','CF','ST')),
  min_overall      integer CHECK (min_overall BETWEEN 1 AND 99),
  max_overall      integer CHECK (max_overall BETWEEN 1 AND 99),
  max_age          integer CHECK (max_age BETWEEN 15 AND 60),
  max_price        numeric NOT NULL CHECK (max_price > 0 AND max_price <= 100000),
  active           boolean NOT NULL DEFAULT true,
  told_through     timestamptz NOT NULL,
  last_checked_at  timestamptz,
  last_fired_at    timestamptz,
  last_fired_count integer,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CHECK (min_overall IS NULL OR max_overall IS NULL OR min_overall <= max_overall)
);
CREATE INDEX mfl_listing_alerts_owner ON public.mfl_listing_alerts (owner_key);
ALTER TABLE public.mfl_listing_alerts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mfl_listing_alerts FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.mfl_listing_alerts TO service_role;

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

CREATE OR REPLACE FUNCTION public.get_mfl_listing_alerts(p_owner text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', a.id, 'position', a.position, 'min_overall', a.min_overall, 'max_overall', a.max_overall,
           'max_age', a.max_age, 'max_price', a.max_price, 'active', a.active, 'last_checked_at', a.last_checked_at,
           'last_fired_at', a.last_fired_at, 'last_fired_count', a.last_fired_count, 'created_at', a.created_at,
           'open_now', (m.j->>'count')::int, 'read_at', m.j->>'read_at') ORDER BY a.created_at, a.id), '[]'::jsonb)
  FROM mfl_listing_alerts a
  CROSS JOIN LATERAL (SELECT get_mfl_listing_matches(p_owner, a.position, a.min_overall, a.max_overall, a.max_age, a.max_price, NULL, 1) AS j) m
  WHERE a.owner_key = p_owner
$function$;

REVOKE EXECUTE ON FUNCTION public.get_mfl_listing_matches(text, text, integer, integer, integer, numeric, timestamptz, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_mfl_listing_matches(text, text, integer, integer, integer, numeric, timestamptz, integer) TO postgres, service_role;
REVOKE EXECUTE ON FUNCTION public.get_mfl_listing_alerts(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_mfl_listing_alerts(text) TO postgres, service_role;
REVOKE EXECUTE ON FUNCTION public.dispatch_mfl_listing_alerts(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dispatch_mfl_listing_alerts(integer) TO postgres, service_role;

-- Last, because it locks a live table (about 1,800 rows, so the re-check is instant).
ALTER TABLE public.alert_deliveries DROP CONSTRAINT alert_deliveries_alert_kind_check;
ALTER TABLE public.alert_deliveries ADD CONSTRAINT alert_deliveries_alert_kind_check
  CHECK (alert_kind = ANY (ARRAY['deal'::text, 'fmv'::text, 'pack_digest'::text, 'weekly_digest'::text, 'day1_onboarding'::text, 'signup_reminder'::text, 'challenge_launch'::text, 'wallet_move'::text, 'mfl_squad'::text, 'mfl_listing'::text]));
