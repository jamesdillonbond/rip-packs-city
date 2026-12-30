-- audit_20261230_withhold_contradicted_ev_and_keep_special_serials
--
--   1. All Day: a drop with no copies-left count whose estimate is 3x off what 30+ opened packs paid shows NO rip EV
--      (v_allday_pack_ev_corrected.ev_method 'withheld'; get_wallet_pack_history v49 honours it, and values such a held pack
--      without it). Dist 1113: $25.41 estimated, $3.40 paid over 160 opens.
--   2. Special serials: Atlas's serialOne / jerseyNumber / lastMint flags are kept per edition (topshot_pack_supply_tick for Top
--      Shot, compute-allday-pack-ev v14 for All Day) and refresh_pack_special_serials() prices them hourly into
--      pack_special_serials_left. NOT part of any EV yet.
--   3. topshot_pack_supply_tick runs with a budget of 3 requests a minute, not 2, so ~2,100 listed drops can be read once more.
--
-- REVERT: both functions from 20261230154229 / 20261218180000 and the view from 20261230154229;
-- SELECT cron.unschedule('rpc-pack-special-serials-left'); cron.alter_job the tick back to (2). The new columns are nullable: leave them.
SET LOCAL lock_timeout = '3s';

ALTER TABLE public.topshot_atlas_dist_editions
  ADD COLUMN IF NOT EXISTS serial_one boolean, ADD COLUMN IF NOT EXISTS jersey_left boolean, ADD COLUMN IF NOT EXISTS last_mint boolean;
COMMENT ON COLUMN public.topshot_atlas_dist_editions.serial_one IS 'The #1 is still in this drop''s packs. NULL = never read (rows from before 2026-12-30).';
ALTER TABLE public.pack_drop_pool
  ADD COLUMN IF NOT EXISTS remaining_count integer, ADD COLUMN IF NOT EXISTS special_left smallint;
COMMENT ON COLUMN public.pack_drop_pool.special_left IS 'All Day copies-left rows: 1 = the #1, 2 = the jersey match, 4 = the last mint is still in the packs. NULL = never read.';

CREATE TABLE IF NOT EXISTS public.pack_special_serials_left (
  collection_id uuid NOT NULL,
  dist_id text NOT NULL,
  copies_priced bigint NOT NULL,
  base_value_usd numeric NOT NULL,
  specials_left integer NOT NULL,
  premium_usd numeric NOT NULL,
  read_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (collection_id, dist_id)
);
ALTER TABLE public.pack_special_serials_left ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pack_special_serials_left FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.pack_special_serials_left TO service_role;
COMMENT ON TABLE public.pack_special_serials_left IS
  'Per drop: the #1s, jersey matches and last mints still in unopened packs and what they are worth over ordinary copies. Written only by refresh_pack_special_serials(). Not part of any published EV yet.';

CREATE OR REPLACE FUNCTION public.refresh_pack_special_serials()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_ts constant uuid := '95f28a17-224a-4025-96ad-adf8a4c63bfd';
  v_ad constant uuid := 'dee28451-5d62-409e-a1ad-a83f763ac070';
  v_started timestamptz := clock_timestamp();
  v_drops int;
  v_written int;
  v_retired int;
  v_extra jsonb;
BEGIN
  -- What the #1s, jersey matches and last mints STILL IN A DROP'S PACKS are worth over an ordinary copy, by the calibrated
  -- serial model (serial_fmv_estimate). Atlas flags each one per edition while it is unopened. A drop with any edition whose
  -- flags were never read is left out: "not read" is not "none left". Not part of any published EV yet (2026-12-30).
  CREATE TEMP TABLE _sp ON COMMIT DROP AS
  WITH src AS (
    SELECT v_ts AS cid, d.dist_id, m.rpc_edition_id AS edition_id, d.remaining_count::numeric AS r,
           d.serial_one AS s1, d.jersey_left AS sj, d.last_mint AS sl, d.fetched_at AS read_at
      FROM topshot_atlas_dists t
      JOIN topshot_atlas_dist_editions d ON d.dist_id = t.dist_id AND d.pass = t.editions_pass AND d.remaining_count > 0
      LEFT JOIN topshot_atlas_edition_map m ON m.atlas_edition_id = d.atlas_edition_id
     WHERE t.editions_done_at IS NOT NULL
    UNION ALL
    SELECT v_ad, p.dist_id, p.edition_id, p.remaining_count, (p.special_left & 1) > 0, (p.special_left & 2) > 0,
           (p.special_left & 4) > 0, p.last_refreshed_at
      FROM pack_drop_pool p
     WHERE p.collection_id = v_ad AND p.pool_source = 'atlas_remaining' AND p.remaining_count > 0
  ), read_drops AS (
    SELECT cid, dist_id FROM src GROUP BY 1, 2 HAVING bool_and(s1 IS NOT NULL)
  ), priced AS (
    SELECT s.*, e.circulation_count AS c, e.tier::text AS tier, e.jersey_number AS j, f.fmv_usd AS fmv, f.confidence::text AS cf
      FROM src s
      JOIN read_drops USING (cid, dist_id)
      JOIN editions e ON e.id = s.edition_id
      JOIN edition_fmv_current f ON f.edition_id = e.id AND f.fmv_usd > 0
  )
  SELECT p.cid AS collection_id, p.dist_id, sum(p.r)::bigint AS copies_priced, round(sum(p.r * p.fmv), 2) AS base_value_usd,
         COALESCE(sum(x.n), 0)::int AS specials_left, round(COALESCE(sum(x.premium), 0), 2) AS premium_usd, min(p.read_at) AS read_at
    FROM priced p
    LEFT JOIN LATERAL (
      -- one row per SERIAL: a #1 that is also the jersey match, or the last mint, is one Moment
      SELECT count(*) AS n, sum(GREATEST(COALESCE((public.serial_fmv_estimate(p.cid, z.sn, p.c, p.tier, p.fmv, p.cf, p.j, p.edition_id)
                                                   ->> 'estimate_usd')::numeric, p.fmv) - p.fmv, 0)) AS premium
        FROM (SELECT DISTINCT v.sn FROM (VALUES (CASE WHEN p.s1 THEN 1 END), (CASE WHEN p.sj THEN p.j END), (CASE WHEN p.sl THEN p.c END)) v(sn)
               WHERE v.sn BETWEEN 1 AND p.c) z
    ) x ON p.c > 1 AND (p.s1 OR p.sj OR p.sl)
   GROUP BY 1, 2;
  SELECT count(*) INTO v_drops FROM _sp;

  INSERT INTO pack_special_serials_left AS t
         (collection_id, dist_id, copies_priced, base_value_usd, specials_left, premium_usd, read_at, updated_at)
  SELECT collection_id, dist_id, copies_priced, base_value_usd, specials_left, premium_usd, read_at, now() FROM _sp
  ON CONFLICT (collection_id, dist_id) DO UPDATE
     SET copies_priced = EXCLUDED.copies_priced, base_value_usd = EXCLUDED.base_value_usd, specials_left = EXCLUDED.specials_left,
         premium_usd = EXCLUDED.premium_usd, read_at = EXCLUDED.read_at, updated_at = now()
   WHERE (t.copies_priced, t.base_value_usd, t.specials_left, t.premium_usd, t.read_at)
         IS DISTINCT FROM (EXCLUDED.copies_priced, EXCLUDED.base_value_usd, EXCLUDED.specials_left, EXCLUDED.premium_usd, EXCLUDED.read_at);
  GET DIAGNOSTICS v_written = ROW_COUNT;
  DELETE FROM pack_special_serials_left t
   WHERE NOT EXISTS (SELECT 1 FROM _sp s WHERE s.collection_id = t.collection_id AND s.dist_id = t.dist_id);
  GET DIAGNOSTICS v_retired = ROW_COUNT;
  DROP TABLE _sp;

  v_extra := jsonb_build_object('drops', v_drops, 'written', v_written, 'retired', v_retired,
                                'ms', round(extract(epoch FROM clock_timestamp() - v_started) * 1000));
  PERFORM public.log_pipeline_run('pack-special-serials-left', v_started, v_drops, v_written, 0, true, NULL,
                                  NULL, NULL, NULL, v_extra);
  RETURN v_extra;
END;
$function$;

-- anon-exec: revoked (refresh_pack_special_serials) — a writer, called only by pg_cron.
REVOKE ALL ON FUNCTION public.refresh_pack_special_serials() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_pack_special_serials() TO service_role;

-- Same columns, order and types. ev_method: 'copies_left' where the source counts them; 'withheld' (EV NULL) where it does not
-- and 30+ opened packs paid 3x more or less than the estimate; else the estimate. Copies left are never tested this way: they
-- describe unopened packs.
CREATE OR REPLACE VIEW public.v_allday_pack_ev_corrected WITH (security_invoker = on) AS
SELECT c.dist_id,
    c.title,
    c.drop_size,
    c.slots,
    c.eff_slots,
    c.pack_price,
    c.pool_editions,
    c.priced_editions,
    c.fmv_coverage_pct,
    c.circ_per_slot_value,
    c.circ_gross_ev,
    c.odds_gross_ev,
    c.has_published_odds,
    x.ev AS best_gross_ev,
    CASE WHEN l.gross_ev IS NULL AND NOT x.withheld THEN c.best_net_ev
         ELSE round(x.ev - COALESCE(c.pack_price, 0::numeric), 2) END AS best_net_ev,
    CASE WHEN l.gross_ev IS NULL AND NOT x.withheld THEN c.best_value_ratio
         WHEN c.pack_price > 0::numeric THEN round(x.ev / c.pack_price, 2)
         ELSE NULL::numeric END AS best_value_ratio,
    CASE WHEN l.gross_ev IS NULL AND NOT x.withheld THEN c.is_positive_ev
         ELSE x.ev > COALESCE(c.pack_price, 0::numeric) END AS is_positive_ev,
    CASE WHEN x.withheld THEN 'withheld'::text
         WHEN l.gross_ev IS NULL THEN c.ev_method ELSE 'copies_left'::text END AS ev_method,
    c.modeled_gross_ev,
    CASE WHEN l.gross_ev IS NULL AND NOT x.withheld THEN c.corrected_to_modeled_ratio
         WHEN c.modeled_gross_ev > 0::numeric THEN round(x.ev / c.modeled_gross_ev, 3)
         ELSE NULL::numeric END AS corrected_to_modeled_ratio,
    c.odds_unpriced_share_pct,
    CASE WHEN l.gross_ev IS NULL THEN c.stale_value_share_pct ELSE l.stale_value_share_pct END AS stale_value_share_pct,
    CASE WHEN l.gross_ev IS NULL THEN c.low_confidence_ev
         ELSE COALESCE(l.stale_value_share_pct, 0::numeric) >= 50::numeric OR l.priced_share_pct < 70::numeric END AS low_confidence_ev
   FROM mv_allday_pack_ev_corrected c
   LEFT JOIN allday_pack_copies_left_ev l ON l.dist_id = c.dist_id
   LEFT JOIN pack_observed_values o ON o.collection_id = 'dee28451-5d62-409e-a1ad-a83f763ac070'::uuid AND o.dist_id = c.dist_id
   CROSS JOIN LATERAL (SELECT COALESCE(l.gross_ev IS NULL AND o.n_valued >= 30 AND c.best_gross_ev > 0 AND o.avg_value_usd > 0
                                       AND (c.best_gross_ev >= 3 * o.avg_value_usd OR o.avg_value_usd >= 3 * c.best_gross_ev), false) AS withheld) w
   CROSS JOIN LATERAL (SELECT w.withheld, CASE WHEN w.withheld THEN NULL::numeric ELSE COALESCE(l.gross_ev, c.best_gross_ev) END AS ev) x;

DO $mig$
DECLARE v text; n text;
BEGIN
  SELECT pg_get_functiondef(p.oid), p.prosrc INTO v, n FROM pg_proc p WHERE p.proname = 'topshot_pack_supply_tick' AND p.pronamespace = 'public'::regnamespace;
  IF md5(n) <> '6ac8b92ff5e9e2094df74be613836a94' THEN RAISE EXCEPTION 'topshot_pack_supply_tick is not the expected base: %', md5(n); END IF;
  v := replace(v, $e$      v_same := coalesce(v_same, false) AND coalesce(v_n, 0) > 0;$e$, $e$      v_same := coalesce(v_same, false) AND coalesce(v_n, 0) > 0
                -- 2026-12-30: a LISTED drop whose editions were read before the special-serial flags were kept is read once more.
                AND NOT (EXISTS (SELECT 1 FROM public.pack_ask_state a
                                  WHERE a.collection_slug = 'nba-top-shot' AND a.dist_id = r.dist_id AND a.is_listed)
                         AND EXISTS (SELECT 1 FROM public.topshot_atlas_dists t
                                       JOIN public.topshot_atlas_dist_editions e ON e.dist_id = t.dist_id AND e.pass = t.editions_pass
                                      WHERE t.dist_id = r.dist_id AND e.serial_one IS NULL));$e$);
  v := replace(v, $e$         original_count, remaining_count, hidden_at_fetch, fetched_at)$e$, $e$         original_count, remaining_count, hidden_at_fetch, fetched_at, serial_one, jersey_left, last_mint)$e$);
  v := replace(v, $e$             nullif(x->'edition'->>'numHiddenInPacks', '')::bigint, clock_timestamp()
$e$, $e$             nullif(x->'edition'->>'numHiddenInPacks', '')::bigint, clock_timestamp(),
             -- that special serial is still in this drop's packs; Atlas omits a false
             coalesce((x->>'serialOne')::boolean, false), coalesce((x->>'jerseyNumber')::boolean, false),
             coalesce((x->>'lastMint')::boolean, false)
$e$);
  v := replace(v, $e$            hidden_at_fetch = EXCLUDED.hidden_at_fetch, fetched_at = EXCLUDED.fetched_at;$e$, $e$            hidden_at_fetch = EXCLUDED.hidden_at_fetch, fetched_at = EXCLUDED.fetched_at,
            serial_one = EXCLUDED.serial_one, jersey_left = EXCLUDED.jersey_left, last_mint = EXCLUDED.last_mint;$e$);
  EXECUTE v;
  SELECT p.prosrc INTO n FROM pg_proc p WHERE p.proname = 'topshot_pack_supply_tick' AND p.pronamespace = 'public'::regnamespace;
  IF md5(n) <> '60bf02de1849387699e4608a5dd83819' THEN RAISE EXCEPTION 'topshot_pack_supply_tick: unexpected result %', md5(n); END IF;
END $mig$;

DO $mig$
DECLARE v text; n text;
BEGIN
  SELECT pg_get_functiondef(p.oid), p.prosrc INTO v, n FROM pg_proc p WHERE p.proname = 'get_wallet_pack_history' AND p.pronamespace = 'public'::regnamespace;
  IF md5(n) <> '8049a0d3ad83eec226e82142ffb1bfd2' THEN RAISE EXCEPTION 'get_wallet_pack_history is not the expected base: %', md5(n); END IF;
  v := replace(v, $e$COALESCE(adev.best_gross_ev, ev.gross_ev)$e$, $e$CASE WHEN adev.ev_method IS DISTINCT FROM 'withheld' THEN COALESCE(adev.best_gross_ev, ev.gross_ev) END$e$);
  v := replace(v, $e$      ev.gross_ev         AS rip_ev_usd,$e$, $e$      CASE WHEN adev.ev_method IS DISTINCT FROM 'withheld' THEN ev.gross_ev END AS rip_ev_usd,$e$);
  EXECUTE v;
  SELECT p.prosrc INTO n FROM pg_proc p WHERE p.proname = 'get_wallet_pack_history' AND p.pronamespace = 'public'::regnamespace;
  IF md5(n) <> '84b063a334589364090ee26dc87d412e' THEN RAISE EXCEPTION 'get_wallet_pack_history: unexpected result %', md5(n); END IF;
END $mig$;

SELECT cron.schedule('rpc-pack-special-serials-left', '22 * * * *', 'SELECT public.refresh_pack_special_serials()');
SELECT cron.alter_job(jobid, command := 'SELECT public.topshot_pack_supply_tick(3)') FROM cron.job WHERE jobname = 'rpc-topshot-pack-supply-atlas';
