-- 2026-12-11 PT (Cowork cloud; Trevor: "continue to further our progress on our NFL All Day roadmap … Keep going").
--
-- WHY: NFL All Day is a closed catalogue — Dapper ended issuance 2026-05-13, and RPC has created 0 All Day
-- editions since (6,190, read 12-11). Its supply can now only move three ways: burns (shrink it), locks, and
-- sealed packs being opened (Moments already minted, reaching collectors). badge_editions holds those counts
-- per edition from the daily Atlas read (allday-badge-ingest, ~4:37 AM PT, 5,600 rows) but OVERWRITES them, so
-- RPC cannot say how many All Day Moments were burned or unsealed last week, last month or since the halt.
-- 12-11 totals: minted 9,397,518 · burned 1,516,146 · sealed in packs 2,115,638 · locked 518,547.
--
-- WHAT: a daily ledger, starting today.
--   allday_supply_daily          — one row per PT day per tier ('ALL' = the collection), totals only.
--   allday_supply_edition_changes — one row per edition per day ONLY when its counts changed since its last
--                                   stored row (the first run stores every edition as the baseline), so a
--                                   quiet edition costs nothing.
--   record_allday_supply_daily() — run by pg_cron at 14:13 UTC (6:13 AM PST / 7:13 AM PDT), after the
--                                   ingest. It counts ONLY badge rows the ingest wrote in the last 30 hours;
--                                   if fewer than 95 % of the rows that read is meant to cover are fresh it
--                                   writes NOTHING and logs ok=false — a stale day is not a day with no
--                                   burns. Pipeline: allday-supply-ledger.
--
-- Nothing reads these yet: a trend needs history. The roadmap (docs/strategy/collections/nfl-all-day.md)
-- names the reader to build once ~14 days exist (burns and pack opens since the ledger started, per tier
-- and per edition).
--
-- Revert:
--   SELECT cron.unschedule('rpc-allday-supply-ledger');
--   DROP FUNCTION public.record_allday_supply_daily();
--   DROP TABLE public.allday_supply_edition_changes, public.allday_supply_daily;

SET lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.allday_supply_daily (
  day            date        NOT NULL,
  tier           text        NOT NULL,           -- 'ALL' = whole collection
  editions       integer     NOT NULL,
  minted         bigint      NOT NULL,
  burned         bigint      NOT NULL,
  locked         bigint      NOT NULL,
  in_packs       bigint      NOT NULL,
  read_at        timestamptz NOT NULL,           -- newest badge_editions.updated_at counted
  recorded_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (day, tier)
);
COMMENT ON TABLE public.allday_supply_daily IS
  'NFL All Day supply per PT day and tier (ALL = collection), from the fresh badge_editions rows of that morning''s Atlas read. Written by record_allday_supply_daily(). Migration audit_20261211_allday_supply_ledger.';

CREATE TABLE IF NOT EXISTS public.allday_supply_edition_changes (
  external_id    text        NOT NULL,
  day            date        NOT NULL,
  minted         integer     NOT NULL,
  burned         integer     NOT NULL,
  locked         integer     NOT NULL,
  in_packs       integer     NOT NULL,
  recorded_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (external_id, day)
);
COMMENT ON TABLE public.allday_supply_edition_changes IS
  'NFL All Day per-edition supply, one row only when an edition''s counts changed since its last row (first run = baseline). Written by record_allday_supply_daily(). Migration audit_20261211_allday_supply_ledger.';

ALTER TABLE public.allday_supply_daily ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.allday_supply_edition_changes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.allday_supply_daily, public.allday_supply_edition_changes FROM anon, authenticated;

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
    INSERT INTO pipeline_runs (pipeline, collection_slug, started_at, finished_at, duration_ms, rows_found, rows_written, ok, error, extra)
    VALUES ('allday-supply-ledger', 'nfl_all_day', v_start, clock_timestamp(),
            (extract(epoch FROM clock_timestamp() - v_start) * 1000)::int, v_total, 0, false,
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
  INSERT INTO pipeline_runs (pipeline, collection_slug, started_at, finished_at, duration_ms, rows_found, rows_written, ok, extra)
  VALUES ('allday-supply-ledger', 'nfl_all_day', v_start, clock_timestamp(),
          (extract(epoch FROM clock_timestamp() - v_start) * 1000)::int, v_fresh, v_tiers + v_changed, v_tiers > 0, v_out);
  RETURN v_out;
END;
$$;

COMMENT ON FUNCTION public.record_allday_supply_daily() IS
  'Daily NFL All Day supply ledger (totals per tier + per-edition changes) from fresh badge_editions rows; writes nothing on a stale read. pg_cron rpc-allday-supply-ledger. Migration audit_20261211_allday_supply_ledger.';

-- anon-exec: revoked (record_allday_supply_daily) — writer, called by pg_cron as postgres only.
REVOKE EXECUTE ON FUNCTION public.record_allday_supply_daily() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_allday_supply_daily() TO service_role;

SELECT cron.schedule('rpc-allday-supply-ledger', '13 14 * * *', $cron$SELECT public.record_allday_supply_daily()$cron$);
