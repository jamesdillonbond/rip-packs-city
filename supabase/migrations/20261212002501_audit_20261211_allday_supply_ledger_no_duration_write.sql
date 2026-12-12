-- 2026-12-11 PT (Cowork cloud) — follow-up to audit_20261211_allday_supply_ledger, applied minutes before.
--
-- The positive control (one call by hand right after apply) failed before writing anything:
-- pipeline_runs.duration_ms is a GENERATED column (428C9), and record_allday_supply_daily() wrote it on both
-- of its pipeline_runs inserts. This replaces the function with the same body minus that column. The tables,
-- grants and the pg_cron job from the first migration are unchanged.
--
-- Revert: re-apply the function from audit_20261211_allday_supply_ledger (it fails on every call), or the
-- whole revert in that file.

CREATE OR REPLACE FUNCTION public.record_allday_supply_daily()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_coll   constant uuid := 'dee28451-5d62-409e-a1ad-a83f763ac070';
  v_start  timestamptz := clock_timestamp();
  v_day    date := (now() AT TIME ZONE 'America/Los_Angeles')::date;
  v_total  integer;
  v_fresh  integer;
  v_tiers  integer := 0;
  v_changed integer := 0;
  v_out    jsonb;
BEGIN
  -- The population the read is meant to cover: rows with a positive mint count (the 7 placeholder rows with
  -- circulation 0 have not been rewritten since April and are not part of any day's read).
  SELECT count(*) FILTER (WHERE circulation_count > 0),
         count(*) FILTER (WHERE circulation_count > 0 AND updated_at > now() - interval '30 hours'
                          AND burned IS NOT NULL AND locked IS NOT NULL AND hidden_in_packs IS NOT NULL)
    INTO v_total, v_fresh
    FROM badge_editions WHERE collection_id = v_coll;

  IF v_total = 0 OR v_fresh < ceil(v_total * 0.95) THEN
    v_out := jsonb_build_object('day', v_day, 'rows_total', v_total, 'rows_fresh', v_fresh,
                                'written', false, 'reason', 'badge read not fresh (needs >= 95% of rows within 30 h)');
    INSERT INTO pipeline_runs (pipeline, collection_slug, started_at, finished_at, rows_found, rows_written, ok, error, extra)
    VALUES ('allday-supply-ledger', 'nfl_all_day', v_start, clock_timestamp(),
            v_total, 0, false,
            'stale badge read: ' || v_fresh || ' of ' || v_total || ' rows fresh', v_out);
    RETURN v_out;
  END IF;

  WITH f AS (
    SELECT external_id, upper(tier) AS tier, circulation_count AS minted, burned, locked, hidden_in_packs AS in_packs, updated_at
      FROM badge_editions
     WHERE collection_id = v_coll AND circulation_count > 0 AND updated_at > now() - interval '30 hours'
       AND burned IS NOT NULL AND locked IS NOT NULL AND hidden_in_packs IS NOT NULL
  ), agg AS (
    SELECT CASE WHEN grouping(tier) = 1 THEN 'ALL' ELSE coalesce(tier, 'UNKNOWN') END AS tier, count(*)::int AS editions, sum(minted) AS minted, sum(burned) AS burned,
           sum(locked) AS locked, sum(in_packs) AS in_packs, max(updated_at) AS read_at
      FROM f GROUP BY ROLLUP (tier)
  ), ins AS (
    INSERT INTO allday_supply_daily (day, tier, editions, minted, burned, locked, in_packs, read_at)
    SELECT v_day, tier, editions, minted, burned, locked, in_packs, read_at FROM agg
    ON CONFLICT (day, tier) DO UPDATE
      SET editions = EXCLUDED.editions, minted = EXCLUDED.minted, burned = EXCLUDED.burned, locked = EXCLUDED.locked,
          in_packs = EXCLUDED.in_packs, read_at = EXCLUDED.read_at, recorded_at = now()
    RETURNING 1
  )
  SELECT count(*) INTO v_tiers FROM ins;

  WITH f AS (
    SELECT external_id, circulation_count AS minted, burned, locked, hidden_in_packs AS in_packs
      FROM badge_editions
     WHERE collection_id = v_coll AND circulation_count > 0 AND updated_at > now() - interval '30 hours'
       AND burned IS NOT NULL AND locked IS NOT NULL AND hidden_in_packs IS NOT NULL
  ), last AS (
    SELECT DISTINCT ON (external_id) external_id, minted, burned, locked, in_packs
      FROM allday_supply_edition_changes WHERE day < v_day
     ORDER BY external_id, day DESC
  ), ins AS (
    INSERT INTO allday_supply_edition_changes (external_id, day, minted, burned, locked, in_packs)
    SELECT f.external_id, v_day, f.minted, f.burned, f.locked, f.in_packs
      FROM f LEFT JOIN last l USING (external_id)
     WHERE l.external_id IS NULL
        OR (f.minted, f.burned, f.locked, f.in_packs) IS DISTINCT FROM (l.minted, l.burned, l.locked, l.in_packs)
    ON CONFLICT (external_id, day) DO UPDATE
      SET minted = EXCLUDED.minted, burned = EXCLUDED.burned, locked = EXCLUDED.locked, in_packs = EXCLUDED.in_packs,
          recorded_at = now()
    RETURNING 1
  )
  SELECT count(*) INTO v_changed FROM ins;

  v_out := jsonb_build_object('day', v_day, 'rows_total', v_total, 'rows_fresh', v_fresh, 'written', true,
                              'tier_rows', v_tiers, 'edition_rows_changed', v_changed);
  INSERT INTO pipeline_runs (pipeline, collection_slug, started_at, finished_at, rows_found, rows_written, ok, extra)
  VALUES ('allday-supply-ledger', 'nfl_all_day', v_start, clock_timestamp(),
          v_fresh, v_tiers + v_changed, v_tiers > 0, v_out);
  RETURN v_out;
END;
$$;

COMMENT ON FUNCTION public.record_allday_supply_daily() IS
  'Daily NFL All Day supply ledger (totals per tier + per-edition changes) from fresh badge_editions rows; writes nothing on a stale read. pg_cron rpc-allday-supply-ledger. Migration audit_20261211_allday_supply_ledger.';

-- anon-exec: revoked (record_allday_supply_daily) — writer, called by pg_cron as postgres only.
REVOKE EXECUTE ON FUNCTION public.record_allday_supply_daily() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_allday_supply_daily() TO service_role;
