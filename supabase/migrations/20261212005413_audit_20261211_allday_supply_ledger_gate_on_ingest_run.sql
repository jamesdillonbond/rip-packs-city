-- 2026-12-11 PT (Cowork cloud; Trevor: "Keep going") — second follow-up to audit_20261211_allday_supply_ledger.
--
-- The ledger's freshness gate read badge_editions.updated_at, but that column is ALSO bumped through the day by
-- the low-ask writers (refresh_allday_badge_low_ask and friends: 1,283 All Day rows at 5:00 AM PT, more at
-- 8:00/8:30/9:00 … on 12-11). So `updated_at` is not "when the supply counts were read", and read_at
-- (max(updated_at)) recorded 4:00 PM PT for a read taken at 4:37 AM PT. The gate itself would still have held on
-- a missed ingest (~1.5k bumped rows is far below 95 %), but it measured the wrong thing.
--
-- Now the gate is the supply read itself: an ok `allday-badge-ingest` run in pipeline_runs within the last 30 h
-- whose rows_written covers >= 95 % of the rows with a positive mint count. read_at = that run's started_at. The
-- row filter keeps only completeness (non-null counts, circulation > 0); every such row was rewritten by that run.
-- The 12-11 rows written by the earlier body are re-stamped on the next run of the day (ON CONFLICT … DO UPDATE).
--
-- Revert: re-apply the function from 20261212002501_audit_20261211_allday_supply_ledger_no_duration_write.sql.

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
  v_read   timestamptz;
  v_read_n integer;
BEGIN
  -- The population the read is meant to cover: rows with a positive mint count (the placeholder rows with
  -- circulation 0 are not part of any day's read).
  SELECT count(*) FILTER (WHERE circulation_count > 0),
         count(*) FILTER (WHERE circulation_count > 0 AND burned IS NOT NULL AND locked IS NOT NULL AND hidden_in_packs IS NOT NULL)
    INTO v_total, v_fresh
    FROM badge_editions WHERE collection_id = v_coll;

  -- The supply read itself: the newest ok allday-badge-ingest run in the last 30 h.
  SELECT r.started_at, r.rows_written INTO v_read, v_read_n
    FROM pipeline_runs r
   WHERE r.pipeline = 'allday-badge-ingest' AND r.ok AND r.started_at > now() - interval '30 hours'
   ORDER BY r.started_at DESC LIMIT 1;

  IF v_total = 0 OR v_read IS NULL OR coalesce(v_read_n, 0) < ceil(v_total * 0.95) OR v_fresh < ceil(v_total * 0.95) THEN
    v_out := jsonb_build_object('day', v_day, 'rows_total', v_total, 'rows_complete', v_fresh,
                                'ingest_run_at', v_read, 'ingest_rows_written', v_read_n,
                                'written', false, 'reason', 'no ok allday-badge-ingest run covering >= 95% of editions in the last 30 h');
    INSERT INTO pipeline_runs (pipeline, collection_slug, started_at, finished_at, rows_found, rows_written, ok, error, extra)
    VALUES ('allday-supply-ledger', 'nfl_all_day', v_start, clock_timestamp(),
            v_total, 0, false,
            'stale supply read: newest ok allday-badge-ingest run ' || coalesce(v_read::text, 'none') || ' wrote ' || coalesce(v_read_n, 0) || ' of ' || v_total, v_out);
    RETURN v_out;
  END IF;

  WITH f AS (
    SELECT external_id, upper(tier) AS tier, circulation_count AS minted, burned, locked, hidden_in_packs AS in_packs
      FROM badge_editions
     WHERE collection_id = v_coll AND circulation_count > 0
       AND burned IS NOT NULL AND locked IS NOT NULL AND hidden_in_packs IS NOT NULL
  ), agg AS (
    SELECT CASE WHEN grouping(tier) = 1 THEN 'ALL' ELSE coalesce(tier, 'UNKNOWN') END AS tier, count(*)::int AS editions, sum(minted) AS minted, sum(burned) AS burned,
           sum(locked) AS locked, sum(in_packs) AS in_packs, v_read AS read_at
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
     WHERE collection_id = v_coll AND circulation_count > 0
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

  v_out := jsonb_build_object('day', v_day, 'rows_total', v_total, 'rows_complete', v_fresh, 'ingest_run_at', v_read, 'written', true,
                              'tier_rows', v_tiers, 'edition_rows_changed', v_changed);
  INSERT INTO pipeline_runs (pipeline, collection_slug, started_at, finished_at, rows_found, rows_written, ok, extra)
  VALUES ('allday-supply-ledger', 'nfl_all_day', v_start, clock_timestamp(),
          v_fresh, v_tiers + v_changed, v_tiers > 0, v_out);
  RETURN v_out;
END;
$$;

COMMENT ON FUNCTION public.record_allday_supply_daily() IS
  'Daily NFL All Day supply ledger (totals per tier + per-edition changes) from badge_editions after an ok allday-badge-ingest run in the last 30 h; writes nothing otherwise. pg_cron rpc-allday-supply-ledger. Migration audit_20261211_allday_supply_ledger.';

-- anon-exec: revoked (record_allday_supply_daily) — writer, called by pg_cron as postgres only.
REVOKE EXECUTE ON FUNCTION public.record_allday_supply_daily() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_allday_supply_daily() TO service_role;
