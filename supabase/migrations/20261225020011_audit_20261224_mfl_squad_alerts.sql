-- audit_20261224_mfl_squad_alerts — 2026-12-24 (Claude cloud, attended; Trevor "Yes do it all", 5:54 PM PT).
--
-- WHY: MFL Players gain ratings (in the week to 12-24, 12,022 of them across 1,333 of the 4,414 squads) and Clubs change
-- division when a season turns. RPC records both every morning, but a collector has to come back and look.
-- One alert per saved wallet: "tell me when a Player's rating or a Club's division changes".
--
-- HOW IT FIRES (dispatch_mfl_squad_alerts, called by the alerts-dispatch cron, every 10 minutes):
--   * It reads the changes the morning jobs already log (mfl_player_rating_changes, mfl_club_division_changes);
--     it reads no chain and prices nothing.
--   * told_through is the marker: only changes logged after it are told, and it moves only when a check found
--     nothing or the message was queued. Turning an alert on starts it at now(): no backlog in the first message.
--   * It waits until the newest batch is 60 minutes old, so Players (5:23 AM PT) and Clubs (5:47) share a message.
--   * 'daily' sends at most one message in 20 hours; 'weekly' one in about seven days.
--   * WHICH Players: mfl_wallet_holdings, read every morning. A squad read over 48 hours ago is not used, because
--     it can no longer say who is still in it; the change waits.
--   * Nothing is dropped for a reader with no linked channel; the look-back stops at 30 days.
--   * Deliveries ride alert_deliveries as alert_kind 'mfl_squad', sent by alerts-send like every other kind.
--
-- get_mfl_item_changes also feeds "Changed this week" in the MFL Binder (/api/flow-items/holdings).
--
-- Table: RLS on, no policies; read and written only by the session-authed /api/alerts/mfl-squad route and the
-- dispatcher (service role).
--
-- anon-exec: dispatch_mfl_squad_alerts is revoked from PUBLIC, anon and authenticated below; service_role only
-- anon-exec: get_mfl_item_changes is revoked from PUBLIC, anon and authenticated below; service_role only
--
-- REVERT:
--   DROP FUNCTION public.dispatch_mfl_squad_alerts(integer);
--   DROP FUNCTION public.get_mfl_item_changes(bigint[], bigint[], timestamptz, timestamptz, integer);
--   DROP TABLE public.mfl_squad_alerts;
--   then re-add the eight-value alert_kind CHECK from 20261221034359_audit_20261220_wallet_move_alerts.sql
--   (only after deleting any 'mfl_squad' rows).

SET LOCAL lock_timeout = '3s';

CREATE TABLE public.mfl_squad_alerts (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_key        text NOT NULL,
  wallet_addr      text NOT NULL,
  label            text,
  cadence          text NOT NULL DEFAULT 'daily' CHECK (cadence IN ('daily', 'weekly')),
  active           boolean NOT NULL DEFAULT true,
  told_through     timestamptz NOT NULL DEFAULT now(),
  last_checked_at  timestamptz,
  last_fired_at    timestamptz,
  last_fired_count integer,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_key, wallet_addr)
);
ALTER TABLE public.mfl_squad_alerts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mfl_squad_alerts FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.mfl_squad_alerts TO service_role;

CREATE OR REPLACE FUNCTION public.get_mfl_item_changes(p_player_ids bigint[], p_club_ids bigint[], p_since timestamp with time zone, p_until timestamp with time zone, p_limit integer DEFAULT 10)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH p AS MATERIALIZED (
    -- a Player's first rating and last rating in the window; one that ended where it started is no change
    SELECT * FROM (
      SELECT c.player_id AS id,
             (array_agg(c.old_overall ORDER BY c.seen_at, c.id))[1] AS was,
             (array_agg(c.new_overall ORDER BY c.seen_at DESC, c.id DESC))[1] AS now_is,
             min(c.old_read_at) AS read_before, max(c.seen_at) AS seen_at
      FROM mfl_player_rating_changes c
      WHERE c.seen_at > p_since AND c.seen_at <= p_until AND c.player_id = ANY (p_player_ids)
      GROUP BY c.player_id) x
    WHERE x.was <> x.now_is
  ), k AS MATERIALIZED (
    SELECT * FROM (
      SELECT c.club_id AS id,
             (array_agg(c.old_division ORDER BY c.seen_at))[1] AS was,
             (array_agg(c.new_division ORDER BY c.seen_at DESC))[1] AS now_is,
             min(c.old_read_at) AS read_before, max(c.seen_at) AS seen_at
      FROM mfl_club_division_changes c
      WHERE c.seen_at > p_since AND c.seen_at <= p_until AND c.club_id = ANY (p_club_ids)
      GROUP BY c.club_id) x
    WHERE x.was <> x.now_is
  )
  SELECT jsonb_build_object(
    'players_changed', (SELECT count(*) FROM p),
    'players_up', (SELECT count(*) FROM p WHERE now_is > was),
    'clubs_changed', (SELECT count(*) FROM k),
    -- division 1 is the top one, so a lower number is a promotion
    'clubs_promoted', (SELECT count(*) FROM k WHERE now_is < was),
    'players', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', t.id, 'name', f.name, 'positions', to_jsonb(f.positions), 'from', t.was, 'to', t.now_is, 'read_before', t.read_before, 'seen_at', t.seen_at)
                       ORDER BY abs(t.now_is - t.was) DESC, t.now_is DESC, t.id)
      FROM (SELECT * FROM p ORDER BY abs(now_is - was) DESC, now_is DESC, id LIMIT greatest(1, least(p_limit, 100))) t
      LEFT JOIN flow_items f ON f.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' AND f.kind = 'player' AND f.nft_id = t.id), '[]'::jsonb),
    'clubs', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', t.id, 'name', f.name, 'from', t.was, 'to', t.now_is, 'read_before', t.read_before, 'seen_at', t.seen_at)
                       ORDER BY t.now_is, t.id)
      FROM (SELECT * FROM k ORDER BY now_is, id LIMIT greatest(1, least(p_limit, 100))) t
      LEFT JOIN flow_items f ON f.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' AND f.kind = 'club' AND f.nft_id = t.id), '[]'::jsonb))
$function$;

CREATE OR REPLACE FUNCTION public.dispatch_mfl_squad_alerts(p_max integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_a record;
  v_h record;
  v_t jsonb;
  v_targets jsonb;
  v_changes jsonb;
  v_until timestamptz;
  v_total int;
  v_eligible int := 0;
  v_scanned int := 0;
  v_quiet int := 0;
  v_fired int := 0;
  v_enqueued int := 0;
  v_no_channel int := 0;
  v_no_squad int := 0;
  v_stale int := 0;
  v_stopped_early boolean := false;
  v_started timestamptz := clock_timestamp();
BEGIN
  -- The newest batch of changes recorded. seen_at is the START of the job that wrote it.
  SELECT greatest((SELECT max(seen_at) FROM public.mfl_player_rating_changes),
                  (SELECT max(seen_at) FROM public.mfl_club_division_changes)) INTO v_until;
  IF v_until IS NULL THEN
    RETURN jsonb_build_object('scanned', 0, 'eligible', 0, 'enqueued', 0, 'skipped', 'no_changes_recorded');
  END IF;
  -- Players are read at 5:23 AM PT and Clubs at 5:47: an hour's wait puts both in ONE message and
  -- never reads a batch that is still being written.
  IF v_until > now() - interval '60 minutes' THEN
    RETURN jsonb_build_object('scanned', 0, 'eligible', 0, 'enqueued', 0, 'skipped', 'settling');
  END IF;

  SELECT count(*) INTO v_eligible
  FROM public.mfl_squad_alerts a
  WHERE a.active AND a.told_through < v_until
    AND (a.last_checked_at IS NULL OR a.last_checked_at < now() - interval '2 hours')
    AND CASE a.cadence WHEN 'weekly' THEN COALESCE(a.last_fired_at, a.created_at) < now() - interval '6 days 20 hours'
                       ELSE a.last_fired_at IS NULL OR a.last_fired_at < now() - interval '20 hours' END;

  FOR v_a IN
    SELECT a.*
    FROM public.mfl_squad_alerts a
    WHERE a.active AND a.told_through < v_until
      AND (a.last_checked_at IS NULL OR a.last_checked_at < now() - interval '2 hours')
      AND CASE a.cadence WHEN 'weekly' THEN COALESCE(a.last_fired_at, a.created_at) < now() - interval '6 days 20 hours'
                         ELSE a.last_fired_at IS NULL OR a.last_fired_at < now() - interval '20 hours' END
    ORDER BY a.last_checked_at ASC NULLS FIRST, a.id
    LIMIT GREATEST(p_max, 1)
    FOR UPDATE SKIP LOCKED
  LOOP
    IF v_scanned > 0 AND clock_timestamp() - v_started > interval '12 seconds' THEN
      v_stopped_early := true;
      EXIT;
    END IF;
    v_scanned := v_scanned + 1;

    SELECT h.players, h.clubs, h.player_ids, h.club_ids, h.checked_at INTO v_h
    FROM public.mfl_wallet_holdings h WHERE h.address = v_a.wallet_addr;
    -- No squad read yet, or one too old to say who is still in it: say nothing, and do not move the
    -- marker, so the change is still told once the squad has been read.
    IF NOT FOUND THEN
      v_no_squad := v_no_squad + 1;
      UPDATE public.mfl_squad_alerts SET last_checked_at = now() WHERE id = v_a.id;
      CONTINUE;
    END IF;
    IF v_h.players + v_h.clubs > 0 AND v_h.checked_at < now() - interval '48 hours' THEN
      v_stale := v_stale + 1;
      UPDATE public.mfl_squad_alerts SET last_checked_at = now() WHERE id = v_a.id;
      CONTINUE;
    END IF;

    v_changes := public.get_mfl_item_changes(COALESCE(v_h.player_ids, '{}'), COALESCE(v_h.club_ids, '{}'),
                   greatest(v_a.told_through, now() - interval '30 days'), v_until, 10);
    v_total := (v_changes->>'players_changed')::int + (v_changes->>'clubs_changed')::int;
    IF v_total = 0 THEN
      v_quiet := v_quiet + 1;
      UPDATE public.mfl_squad_alerts SET last_checked_at = now(), told_through = v_until WHERE id = v_a.id;
      CONTINUE;
    END IF;

    v_targets := public.get_owner_channel_targets(v_a.owner_key, NULL);
    IF v_targets IS NULL OR jsonb_array_length(v_targets) = 0 THEN
      -- The marker stays: linking a channel later still gets the reader these changes.
      v_no_channel := v_no_channel + 1;
      UPDATE public.mfl_squad_alerts SET last_checked_at = now() WHERE id = v_a.id;
      CONTINUE;
    END IF;

    FOR v_t IN SELECT * FROM jsonb_array_elements(v_targets) LOOP
      INSERT INTO public.alert_deliveries
        (owner_key, channel, channel_user_id, alert_kind, subject_key, dedup_bucket, payload)
      VALUES (v_a.owner_key, v_t->>'channel', v_t->>'channel_user_id', 'mfl_squad', v_a.id::text,
              to_char(v_until AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISS'),
              v_changes || jsonb_build_object('alert_id', v_a.id, 'wallet_addr', v_a.wallet_addr, 'label', v_a.label,
                'cadence', v_a.cadence, 'players_held', v_h.players, 'clubs_held', v_h.clubs))
      ON CONFLICT (owner_key, channel, alert_kind, subject_key, dedup_bucket) DO NOTHING;
      IF FOUND THEN v_enqueued := v_enqueued + 1; END IF;
    END LOOP;
    -- Same transaction as the inserts above: the marker moves only if the messages were queued.
    UPDATE public.mfl_squad_alerts
    SET last_checked_at = now(), told_through = v_until, last_fired_at = now(), last_fired_count = v_total
    WHERE id = v_a.id;
    v_fired := v_fired + 1;
  END LOOP;

  RETURN jsonb_build_object('scanned', v_scanned, 'eligible', v_eligible, 'quiet', v_quiet, 'fired', v_fired,
    'enqueued', v_enqueued, 'no_channel', v_no_channel, 'no_squad', v_no_squad, 'stale_squad', v_stale,
    'stopped_early', v_stopped_early, 'changes_through', v_until);
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.get_mfl_item_changes(bigint[], bigint[], timestamptz, timestamptz, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_mfl_item_changes(bigint[], bigint[], timestamptz, timestamptz, integer) TO postgres, service_role;
REVOKE EXECUTE ON FUNCTION public.dispatch_mfl_squad_alerts(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dispatch_mfl_squad_alerts(integer) TO postgres, service_role;

-- Last, because it locks a live table (1,760 rows, so the re-check is instant).
ALTER TABLE public.alert_deliveries DROP CONSTRAINT alert_deliveries_alert_kind_check;
ALTER TABLE public.alert_deliveries ADD CONSTRAINT alert_deliveries_alert_kind_check
  CHECK (alert_kind = ANY (ARRAY['deal'::text, 'fmv'::text, 'pack_digest'::text, 'weekly_digest'::text, 'day1_onboarding'::text, 'signup_reminder'::text, 'challenge_launch'::text, 'wallet_move'::text, 'mfl_squad'::text]));
