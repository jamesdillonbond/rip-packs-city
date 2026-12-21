-- audit_20261220_wallet_move_alerts — 2026-12-20 (Claude Code cloud; Trevor: "Alerts on a whole wallet").
--
-- WHY: every alert today is per edition (fmv_alerts), per search (alert_subscriptions)
-- or per pack (pack_chase_watches). A collector with 400 editions in a wallet has to
-- set 400 watches to hear when one of them moves. This adds ONE alert per saved
-- wallet: "tell me when anything I hold moves by N% or more".
--
-- HOW IT FIRES (dispatch_wallet_move_alerts, called by the alerts-dispatch cron):
--   * Each wallet alert is checked at most once every 20 hours (rotating, oldest
--     checked first), so a reader gets at most one wallet message a day per wallet.
--   * The comparison is against wallet_move_baselines: the FMV each held edition had
--     when the reader was LAST TOLD about it (or when the alert first saw it). Only
--     the editions that were reported roll forward, so a slow drift that never moves
--     N% in one day still adds up and fires once it crosses N%.
--   * The first check only records baselines and sends nothing — there is nothing
--     to compare to yet. An edition that shows up later is baselined silently too.
--   * A move counts when |now/then - 1| >= move_pct AND |now - then| >= min_usd per
--     Moment, so a $0.40 Moment going to $0.60 is not news.
--   * Prices: edition_fmv_current for Top Shot / All Day / Golazos / UFC / Candy,
--     pinnacle_catalog for Disney Pinnacle. STALE, NO_DATA and ASK_ONLY FMVs are
--     left out (an ask-only "FMV" moves whenever someone lists; that is not a move
--     in value). A missing price is skipped, never read as $0.
--   * A wallet whose cache reads EMPTY this tick is skipped without touching its
--     baselines (a cache refresh gap must not wipe them and re-seed silently).
--   * Deliveries ride the alert_deliveries outbox as alert_kind 'wallet_move' (one
--     row per verified channel, dedup on the UTC hour), sent by alerts-send like
--     every other kind. With no verified channel nothing rolls forward, so linking a
--     channel later still gets the reader the move.
--
-- Tables: RLS on, no policies; read and written only by the session-authed
-- /api/alerts/wallet route and the dispatcher (service role).
--
-- anon-exec: dispatch_wallet_move_alerts is revoked from PUBLIC, anon and authenticated below; service_role only (cron dispatcher)
--
-- REVERT:
--   DROP FUNCTION public.dispatch_wallet_move_alerts(integer);
--   DROP TABLE public.wallet_move_baselines; DROP TABLE public.wallet_move_alerts;
--   then re-add the seven-value alert_kind CHECK from
--   20261213034915_audit_20261212_alert_deliveries_allow_challenge_launch.sql
--   (only after deleting any 'wallet_move' rows).

SET LOCAL lock_timeout = '3s';

CREATE TABLE public.wallet_move_alerts (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_key        text NOT NULL,
  wallet_addr      text NOT NULL,
  label            text,
  move_pct         numeric NOT NULL DEFAULT 20 CHECK (move_pct >= 5 AND move_pct <= 90),
  min_usd          numeric NOT NULL DEFAULT 2 CHECK (min_usd >= 0 AND min_usd <= 10000),
  active           boolean NOT NULL DEFAULT true,
  baseline_at      timestamptz,
  last_checked_at  timestamptz,
  last_fired_at    timestamptz,
  last_fired_count integer,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_key, wallet_addr)
);
CREATE INDEX wallet_move_alerts_due_idx ON public.wallet_move_alerts (last_checked_at NULLS FIRST, id) WHERE active;

CREATE TABLE public.wallet_move_baselines (
  alert_id      uuid NOT NULL REFERENCES public.wallet_move_alerts(id) ON DELETE CASCADE,
  collection_id uuid NOT NULL,
  edition_key   text NOT NULL,
  fmv_usd       numeric NOT NULL CHECK (fmv_usd > 0),
  set_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (alert_id, collection_id, edition_key)
);

ALTER TABLE public.wallet_move_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wallet_move_baselines ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wallet_move_alerts FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.wallet_move_baselines FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.wallet_move_alerts TO service_role;
GRANT ALL ON public.wallet_move_baselines TO service_role;

ALTER TABLE public.alert_deliveries DROP CONSTRAINT alert_deliveries_alert_kind_check;
ALTER TABLE public.alert_deliveries ADD CONSTRAINT alert_deliveries_alert_kind_check
  CHECK (alert_kind = ANY (ARRAY['deal'::text, 'fmv'::text, 'pack_digest'::text, 'weekly_digest'::text, 'day1_onboarding'::text, 'signup_reminder'::text, 'challenge_launch'::text, 'wallet_move'::text]));

CREATE OR REPLACE FUNCTION public.dispatch_wallet_move_alerts(p_max integer DEFAULT 10)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  c_pin constant uuid := '7dd9dd11-e8b6-45c4-ac99-71331f959714';
  v_a record;
  v_t jsonb;
  v_targets jsonb;
  v_payload jsonb;
  v_held int;
  v_movers int;
  v_any_new boolean;
  v_bucket text := to_char(date_trunc('hour', now() AT TIME ZONE 'UTC'), 'YYYYMMDDHH24');
  v_eligible int := 0;
  v_scanned int := 0;
  v_seeded int := 0;
  v_quiet int := 0;
  v_fired int := 0;
  v_enqueued int := 0;
  v_no_channel int := 0;
  v_empty int := 0;
BEGIN
  SELECT count(*) INTO v_eligible
  FROM public.wallet_move_alerts a
  WHERE a.active AND (a.last_checked_at IS NULL OR a.last_checked_at < now() - interval '20 hours');

  FOR v_a IN
    SELECT a.id, a.owner_key, a.wallet_addr, a.label, a.move_pct, a.min_usd, a.baseline_at
    FROM public.wallet_move_alerts a
    WHERE a.active AND (a.last_checked_at IS NULL OR a.last_checked_at < now() - interval '20 hours')
    ORDER BY a.last_checked_at ASC NULLS FIRST, a.id
    LIMIT GREATEST(p_max, 1)
    FOR UPDATE SKIP LOCKED
  LOOP
    v_scanned := v_scanned + 1;

    DROP TABLE IF EXISTS tmp_wallet_move_priced;
    CREATE TEMP TABLE tmp_wallet_move_priced ON COMMIT DROP AS
    WITH held AS (
      SELECT w.collection_id, w.edition_key, count(*)::int AS qty,
             max(w.render_id) AS render_id,
             max(COALESCE(w.player_name, w.character_name)) AS player_name,
             max(w.set_name) AS set_name, max(w.tier) AS tier
      FROM public.wallet_moments_cache w
      WHERE w.wallet_address = v_a.wallet_addr AND w.edition_key IS NOT NULL AND w.collection_id IS NOT NULL
      GROUP BY w.collection_id, w.edition_key
    )
    SELECT h.collection_id, h.edition_key, h.qty, h.player_name, h.set_name, h.tier,
           CASE WHEN h.collection_id = c_pin THEN pc.fmv_usd ELSE f.fmv_usd END AS cur,
           b.fmv_usd AS base, b.set_at AS base_at
    FROM held h
    LEFT JOIN public.editions e
      ON h.collection_id <> c_pin AND e.external_id = h.edition_key AND e.collection_id = h.collection_id
    LEFT JOIN public.edition_fmv_current f
      ON f.edition_id = e.id AND f.fmv_usd > 0
     AND f.confidence::text NOT IN ('STALE', 'NO_DATA', 'ASK_ONLY')
    LEFT JOIN public.pinnacle_catalog pc
      ON h.collection_id = c_pin AND pc.render_id = COALESCE(h.render_id, h.edition_key) AND pc.fmv_usd > 0
     AND pc.fmv_confidence::text NOT IN ('STALE', 'NO_DATA', 'ASK_ONLY')
    LEFT JOIN public.wallet_move_baselines b
      ON b.alert_id = v_a.id AND b.collection_id = h.collection_id AND b.edition_key = h.edition_key;

    SELECT count(*) INTO v_held FROM tmp_wallet_move_priced;
    IF v_held = 0 THEN
      v_empty := v_empty + 1;
      UPDATE public.wallet_move_alerts SET last_checked_at = now() WHERE id = v_a.id;
      CONTINUE;
    END IF;

    -- Editions no longer held stop being tracked; new priced ones start silently.
    DELETE FROM public.wallet_move_baselines b
    WHERE b.alert_id = v_a.id
      AND NOT EXISTS (SELECT 1 FROM tmp_wallet_move_priced t
                      WHERE t.collection_id = b.collection_id AND t.edition_key = b.edition_key);
    INSERT INTO public.wallet_move_baselines (alert_id, collection_id, edition_key, fmv_usd, set_at)
    SELECT v_a.id, t.collection_id, t.edition_key, t.cur, now()
    FROM tmp_wallet_move_priced t
    WHERE t.cur > 0 AND t.base IS NULL
    ON CONFLICT DO NOTHING;

    IF v_a.baseline_at IS NULL THEN
      UPDATE public.wallet_move_alerts SET baseline_at = now(), last_checked_at = now() WHERE id = v_a.id;
      v_seeded := v_seeded + 1;
      CONTINUE;
    END IF;

    SELECT count(*) INTO v_movers
    FROM tmp_wallet_move_priced t
    WHERE t.cur > 0 AND t.base > 0
      AND abs(t.cur - t.base) >= v_a.min_usd
      AND abs(t.cur / t.base - 1) * 100 >= v_a.move_pct;

    IF v_movers = 0 THEN
      v_quiet := v_quiet + 1;
      UPDATE public.wallet_move_alerts SET last_checked_at = now() WHERE id = v_a.id;
      CONTINUE;
    END IF;

    v_targets := public.get_owner_channel_targets(v_a.owner_key, NULL);
    IF v_targets IS NULL OR jsonb_array_length(v_targets) = 0 THEN
      -- Nothing rolls forward: linking a channel later still gets the reader this move.
      v_no_channel := v_no_channel + 1;
      UPDATE public.wallet_move_alerts SET last_checked_at = now() WHERE id = v_a.id;
      CONTINUE;
    END IF;

    SELECT jsonb_build_object(
      'alert_id', v_a.id,
      'wallet_addr', v_a.wallet_addr,
      'label', v_a.label,
      'move_pct', v_a.move_pct,
      'movers_count', v_movers,
      'up_count', (SELECT count(*) FROM tmp_wallet_move_priced t WHERE t.cur > 0 AND t.base > 0
                     AND t.cur > t.base AND abs(t.cur - t.base) >= v_a.min_usd
                     AND abs(t.cur / t.base - 1) * 100 >= v_a.move_pct),
      'net_usd', (SELECT round(sum((t.cur - t.base) * t.qty), 2) FROM tmp_wallet_move_priced t
                    WHERE t.cur > 0 AND t.base > 0 AND abs(t.cur - t.base) >= v_a.min_usd
                      AND abs(t.cur / t.base - 1) * 100 >= v_a.move_pct),
      'value_usd', (SELECT round(sum(t.cur * t.qty), 2) FROM tmp_wallet_move_priced t WHERE t.cur > 0),
      'collections_held', (SELECT COALESCE(jsonb_agg(jsonb_build_object('slug', c.slug, 'moments', x.n) ORDER BY x.n DESC), '[]'::jsonb)
                             FROM (SELECT t.collection_id, sum(t.qty)::int AS n FROM tmp_wallet_move_priced t GROUP BY 1) x
                             JOIN public.collections c ON c.id = x.collection_id),
      'movers', (SELECT COALESCE(jsonb_agg(m.j ORDER BY m.ord DESC), '[]'::jsonb) FROM (
                   SELECT jsonb_build_object(
                            'collection_id', t.collection_id, 'edition_key', t.edition_key,
                            'player_name', t.player_name, 'set_name', t.set_name, 'tier', t.tier,
                            'qty', t.qty, 'from_usd', round(t.base, 2), 'to_usd', round(t.cur, 2),
                            'pct', round((t.cur / t.base - 1) * 100, 1), 'since', t.base_at) AS j,
                          abs((t.cur - t.base) * t.qty) AS ord
                   FROM tmp_wallet_move_priced t
                   WHERE t.cur > 0 AND t.base > 0 AND abs(t.cur - t.base) >= v_a.min_usd
                     AND abs(t.cur / t.base - 1) * 100 >= v_a.move_pct
                   ORDER BY abs((t.cur - t.base) * t.qty) DESC
                   LIMIT 10) m)
    ) INTO v_payload;

    v_any_new := false;
    FOR v_t IN SELECT * FROM jsonb_array_elements(v_targets) LOOP
      INSERT INTO public.alert_deliveries
        (owner_key, channel, channel_user_id, alert_kind, subject_key, dedup_bucket, payload)
      VALUES (v_a.owner_key, v_t->>'channel', v_t->>'channel_user_id', 'wallet_move',
              v_a.id::text, v_bucket, v_payload)
      ON CONFLICT (owner_key, channel, alert_kind, subject_key, dedup_bucket) DO NOTHING;
      IF FOUND THEN
        v_enqueued := v_enqueued + 1;
        v_any_new := true;
      END IF;
    END LOOP;

    IF v_any_new THEN
      -- Only what was reported rolls forward; everything else keeps its older baseline.
      UPDATE public.wallet_move_baselines b
      SET fmv_usd = t.cur, set_at = now()
      FROM tmp_wallet_move_priced t
      WHERE b.alert_id = v_a.id AND b.collection_id = t.collection_id AND b.edition_key = t.edition_key
        AND t.cur > 0 AND t.base > 0 AND abs(t.cur - t.base) >= v_a.min_usd
        AND abs(t.cur / t.base - 1) * 100 >= v_a.move_pct;
      UPDATE public.wallet_move_alerts
      SET last_checked_at = now(), last_fired_at = now(), last_fired_count = v_movers
      WHERE id = v_a.id;
      v_fired := v_fired + 1;
    ELSE
      UPDATE public.wallet_move_alerts SET last_checked_at = now() WHERE id = v_a.id;
    END IF;
  END LOOP;

  DROP TABLE IF EXISTS tmp_wallet_move_priced;

  RETURN jsonb_build_object('scanned', v_scanned, 'eligible', v_eligible, 'seeded', v_seeded,
    'quiet', v_quiet, 'fired', v_fired, 'enqueued', v_enqueued, 'no_channel', v_no_channel,
    'empty_wallet', v_empty, 'bucket', v_bucket, 'ran_at', now());
END;
$function$;

REVOKE ALL ON FUNCTION public.dispatch_wallet_move_alerts(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dispatch_wallet_move_alerts(integer) TO service_role;
