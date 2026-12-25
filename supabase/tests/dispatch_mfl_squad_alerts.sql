-- DB invariant: dispatch_mfl_squad_alerts + get_mfl_item_changes (2026-12-24, MFL squad alerts). Migration: see the
-- drift-guard registrations; the DDL below is a VERBATIM copy. Claims:
--   C1. a Player that rose twice is one line, first rating to last; one that went back to where it started is none;
--   C2. only the wallet's own Players and Clubs count, and only changes after the marker, up to the newest batch;
--   C3. a promotion is a LOWER division number;
--   D1. nothing is sent while the newest batch is under 60 minutes old, and no marker moves;
--   D2. a change is queued once per linked channel, the marker moves, and a second tick queues nothing;
--   D3. no linked channel, no squad read, or a squad read over 48 hours ago: nothing is sent and the marker stays;
--   D4. a quiet squad moves the marker without a message; a paused alert is not looked at;
--   D5. weekly waits its week and then tells the whole week.
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE TABLE mfl_player_rating_changes (id bigserial, player_id bigint, old_overall int, new_overall int, old_read_at timestamptz, seen_at timestamptz);
CREATE TABLE mfl_club_division_changes (club_id bigint, old_division int, new_division int, old_read_at timestamptz, seen_at timestamptz);
CREATE TABLE mfl_wallet_holdings (address text, players int, clubs int, player_ids bigint[], club_ids bigint[], checked_at timestamptz);
CREATE TABLE flow_items (collection_id uuid, kind text, nft_id bigint, name text, positions text[]);
CREATE TABLE mfl_squad_alerts (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_key text, wallet_addr text, label text, cadence text DEFAULT 'daily',
  active boolean DEFAULT true, told_through timestamptz DEFAULT now(), last_checked_at timestamptz, last_fired_at timestamptz, last_fired_count int,
  created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now());
CREATE TABLE alert_deliveries (owner_key text, channel text, channel_user_id text, alert_kind text, subject_key text, dedup_bucket text, payload jsonb,
  UNIQUE (owner_key, channel, alert_kind, subject_key, dedup_bucket));
CREATE FUNCTION get_owner_channel_targets(p_owner text, p_channel text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT CASE WHEN p_owner = 'nochan' THEN '[]'::jsonb ELSE '[{"channel":"email","channel_user_id":"a@b.c"},{"channel":"telegram","channel_user_id":"77"}]'::jsonb END $$;

-- >>> BEGIN verbatim get_mfl_item_changes (keep byte-identical to the migration) >>>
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
-- <<< END verbatim get_mfl_item_changes <<<

-- >>> BEGIN verbatim dispatch_mfl_squad_alerts (keep byte-identical to the migration) >>>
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
-- <<< END verbatim dispatch_mfl_squad_alerts <<<

INSERT INTO flow_items VALUES ('46701f87-dc58-4edd-b38a-7b44d7acf6d4', 'player', 1, 'Ada One', '{ST}'), ('46701f87-dc58-4edd-b38a-7b44d7acf6d4', 'player', 2, 'Bo Two', '{GK}'),
  ('46701f87-dc58-4edd-b38a-7b44d7acf6d4', 'club', 9, 'FC Nine', NULL);
INSERT INTO mfl_player_rating_changes (player_id, old_overall, new_overall, old_read_at, seen_at) VALUES
  (1, 60, 61, now() - interval '12 days', now() - interval '5 days'), (1, 61, 63, now() - interval '5 days', now() - interval '3 hours'),
  (2, 50, 51, now() - interval '12 days', now() - interval '5 days'), (2, 51, 50, now() - interval '5 days', now() - interval '3 hours'),
  (3, 70, 75, now() - interval '9 days', now() - interval '3 hours');
INSERT INTO mfl_club_division_changes VALUES (9, 8, 7, now() - interval '1 day', now() - interval '2 hours'), (10, 5, 6, now() - interval '1 day', now() - interval '2 hours');

SELECT _assert_eq((SELECT (r->>'players_changed') || ':' || (r->'players'->0->>'name') || ':' || (r->'players'->0->>'from') || '>' || (r->'players'->0->>'to') FROM get_mfl_item_changes('{1,2}', '{9}', now() - interval '7 days', now()) r),
  '1:Ada One:60>63', 'C1: one line, first to last; back to the start is no change');
SELECT _assert_eq((SELECT (r->'players'->0->>'from') || '>' || (r->'players'->0->>'to') || ':' || (r->>'players_changed') FROM get_mfl_item_changes('{1}', '{}', now() - interval '1 day', now()) r), '61>63:1', 'C2: after the marker only');
SELECT _assert_eq((SELECT r->>'clubs_changed' FROM get_mfl_item_changes('{}', '{9}', now() - interval '7 days', now() - interval '1 day') r), '0', 'C2: nothing past the newest batch asked for');
SELECT _assert_eq((SELECT (r->>'clubs_changed') || ':' || (r->>'clubs_promoted') FROM get_mfl_item_changes('{}', '{9,10}', now() - interval '7 days', now()) r), '2:1', 'C3: 8 to 7 is up, 5 to 6 is down');

INSERT INTO mfl_wallet_holdings VALUES ('0xa', 2, 1, '{1,2}', '{9}', now() - interval '4 hours'), ('0xquiet', 1, 0, '{8}', '{}', now() - interval '4 hours'),
  ('0xold', 1, 0, '{1}', '{}', now() - interval '3 days');
INSERT INTO mfl_squad_alerts (owner_key, wallet_addr, cadence, active, told_through, created_at, last_fired_at) VALUES
  ('u', '0xa', 'daily', true, now() - interval '1 day', now() - interval '9 days', NULL),
  ('nochan', '0xa', 'daily', true, now() - interval '1 day', now() - interval '9 days', NULL),
  ('u2', '0xquiet', 'daily', true, now() - interval '1 day', now() - interval '9 days', NULL),
  ('u3', '0xold', 'daily', true, now() - interval '1 day', now() - interval '9 days', NULL),
  ('u4', '0xnever', 'daily', true, now() - interval '1 day', now() - interval '9 days', NULL),
  ('u5', '0xa', 'daily', false, now() - interval '1 day', now() - interval '9 days', NULL),
  ('w1', '0xa', 'weekly', true, now() - interval '3 days', now() - interval '3 days', NULL),
  ('w2', '0xa', 'weekly', true, now() - interval '6 days', now() - interval '30 days', now() - interval '6 days 21 hours');

UPDATE mfl_club_division_changes SET seen_at = now() - interval '59 minutes';
SELECT _assert_eq((SELECT (r->>'skipped') || ':' || (r->>'enqueued') FROM dispatch_mfl_squad_alerts(50) r), 'settling:0', 'D1: waits for the batch to settle');
SELECT _assert_eq((SELECT count(*)::text FROM mfl_squad_alerts WHERE last_checked_at IS NOT NULL), '0', 'D1: and touches no alert');
UPDATE mfl_club_division_changes SET seen_at = now() - interval '2 hours';

SELECT _assert_eq((SELECT concat_ws(':', r->>'scanned', r->>'fired', r->>'enqueued', r->>'no_channel', r->>'no_squad', r->>'stale_squad', r->>'quiet') FROM dispatch_mfl_squad_alerts(50) r),
  '6:2:4:1:1:1:1', 'D2/D3/D4: who is told and who is not, each counted');
SELECT _assert_eq((SELECT string_agg(channel || '=' || (payload->>'players_changed') || '/' || (payload->>'clubs_changed') || '/' || (payload->>'players_held'), ',' ORDER BY channel) FROM alert_deliveries WHERE owner_key = 'u'), 'email=2/1/2,telegram=2/1/2', 'D2: one row a channel, with the counts');
SELECT _assert_eq((SELECT string_agg(owner_key, ',' ORDER BY owner_key) FROM mfl_squad_alerts WHERE told_through = now() - interval '2 hours'), 'u,u2,w2', 'D2/D4: the marker moves for the told and the quiet only');
SELECT _assert_eq((SELECT (payload->'players'->0->>'from') || '>' || (payload->'players'->0->>'to') FROM alert_deliveries WHERE owner_key = 'w2' LIMIT 1), '60>63', 'D5: a weekly alert tells the whole week');
SELECT _assert_eq((SELECT count(*)::text FROM alert_deliveries WHERE owner_key = 'w1'), '0', 'D5: and waits its week');
UPDATE mfl_squad_alerts SET last_checked_at = now() - interval '3 hours';
SELECT _assert_eq((SELECT (r->>'fired') || ':' || (r->>'enqueued') FROM dispatch_mfl_squad_alerts(50) r), '0:0', 'D2: a second tick queues nothing');

SELECT '✓ dispatch_mfl_squad_alerts invariants pass' AS result;
ROLLBACK;
