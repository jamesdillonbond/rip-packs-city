-- audit_20261229_allday_pack_ev_counts_copies_left
--
-- NFL All Day rip EV was tier-median price x minted circulation: an estimate that counts copies which never went into the pack
-- and copies already pulled (dist 7168: shown $16.70, 665 opens paid $2.17, copies left at the time of those opens say $2.50).
-- compute-allday-pack-ev v13 now stores Atlas's remaining count per edition (pack_drop_pool.pool_source 'atlas_remaining').
--   1. allday_pack_copies_left_ev + refresh_allday_pack_copies_left_ev(), every 30 min: prices those pools.
--   2. v_allday_pack_ev_corrected prefers it (same columns); drops without it are unchanged.
--   3. v_allday_pack_realized_ev (opened packs vs the estimate) reads the matview directly: its figures do not move.
--   4. get_wallet_pack_history (v48) reads the view instead of the matview behind it: the only change to its body.
--
-- REVERT: SELECT cron.unschedule('rpc-allday-pack-copies-left-ev'); view back to a plain select of mv_allday_pack_ev_corrected
-- (WITH security_invoker=on); get_wallet_pack_history from 20261230030727; then drop the function and the table.
SET LOCAL lock_timeout = '3s';

CREATE TABLE IF NOT EXISTS public.allday_pack_copies_left_ev (
  dist_id text PRIMARY KEY,
  gross_ev numeric NOT NULL,
  pool_editions integer NOT NULL,
  priced_editions integer NOT NULL,
  priced_share_pct numeric NOT NULL,
  stale_value_share_pct numeric,
  pool_read_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.allday_pack_copies_left_ev ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.allday_pack_copies_left_ev FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.allday_pack_copies_left_ev TO service_role;
COMMENT ON TABLE public.allday_pack_copies_left_ev IS
  'NFL All Day pack EV from the copies still in unopened packs (pack_drop_pool rows with pool_source atlas_remaining). Written only by refresh_allday_pack_copies_left_ev(); read through v_allday_pack_ev_corrected.';

CREATE OR REPLACE FUNCTION public.refresh_allday_pack_copies_left_ev()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_cid constant uuid := 'dee28451-5d62-409e-a1ad-a83f763ac070';
  v_started timestamptz := clock_timestamp();
  v_pools int;
  v_priced int;
  v_written int;
  v_retired int;
  v_extra jsonb;
BEGIN
  -- Mean value of a copy still in an unopened pack x Moments per pack. An edition with no price is left out of the mean
  -- (as in compute_pack_ev_per_edition_weighted) and shows up in priced_share_pct instead. A pool the walk has not
  -- re-read for 7 days is not "what is left" any more, so its row is retired and the circulation estimate returns.
  CREATE TEMP TABLE _cl ON COMMIT DROP AS
  SELECT p.dist_id,
         round(sum(p.drop_weight * f.fmv_usd) / NULLIF(sum(p.drop_weight) FILTER (WHERE f.fmv_usd IS NOT NULL), 0)
               * max(s.slots), 2) AS gross_ev,
         count(*)::int AS pool_editions,
         count(f.fmv_usd)::int AS priced_editions,
         round(100 * COALESCE(sum(p.drop_weight) FILTER (WHERE f.fmv_usd IS NOT NULL), 0) / sum(p.drop_weight), 1) AS priced_share_pct,
         round(100 * COALESCE(sum(p.drop_weight * f.fmv_usd) FILTER (WHERE f.confidence::text IN ('STALE', 'NO_DATA')), 0)
               / NULLIF(sum(p.drop_weight * f.fmv_usd), 0), 1) AS stale_value_share_pct,
         max(p.last_refreshed_at) AS pool_read_at
    FROM pack_drop_pool p
    JOIN allday_pack_supply s ON s.dist_id = p.dist_id AND s.slots > 0
    LEFT JOIN edition_fmv_current f ON f.edition_id = p.edition_id AND f.collection_id = p.collection_id
   WHERE p.collection_id = v_cid AND p.pool_source = 'atlas_remaining' AND p.drop_weight > 0
     AND p.last_refreshed_at > now() - interval '7 days'
   GROUP BY p.dist_id;
  SELECT count(*), count(gross_ev) INTO v_pools, v_priced FROM _cl;

  INSERT INTO allday_pack_copies_left_ev AS t
         (dist_id, gross_ev, pool_editions, priced_editions, priced_share_pct, stale_value_share_pct, pool_read_at, updated_at)
  SELECT dist_id, gross_ev, pool_editions, priced_editions, priced_share_pct, stale_value_share_pct, pool_read_at, now()
    FROM _cl WHERE gross_ev IS NOT NULL
  ON CONFLICT (dist_id) DO UPDATE
     SET gross_ev = EXCLUDED.gross_ev, pool_editions = EXCLUDED.pool_editions, priced_editions = EXCLUDED.priced_editions,
         priced_share_pct = EXCLUDED.priced_share_pct, stale_value_share_pct = EXCLUDED.stale_value_share_pct,
         pool_read_at = EXCLUDED.pool_read_at, updated_at = now()
   WHERE (t.gross_ev, t.pool_editions, t.priced_editions, t.priced_share_pct, t.stale_value_share_pct, t.pool_read_at)
         IS DISTINCT FROM
         (EXCLUDED.gross_ev, EXCLUDED.pool_editions, EXCLUDED.priced_editions, EXCLUDED.priced_share_pct,
          EXCLUDED.stale_value_share_pct, EXCLUDED.pool_read_at);
  GET DIAGNOSTICS v_written = ROW_COUNT;

  DELETE FROM allday_pack_copies_left_ev t
   WHERE NOT EXISTS (SELECT 1 FROM _cl c WHERE c.dist_id = t.dist_id AND c.gross_ev IS NOT NULL);
  GET DIAGNOSTICS v_retired = ROW_COUNT;
  DROP TABLE _cl;

  v_extra := jsonb_build_object('pools', v_pools, 'priced', v_priced, 'written', v_written, 'retired', v_retired,
                                'ms', round(extract(epoch FROM clock_timestamp() - v_started) * 1000));
  PERFORM public.log_pipeline_run('allday-pack-copies-left-ev', v_started, v_pools, v_written, v_pools - v_priced, true, NULL,
                                  'nfl-all-day', NULL, NULL, v_extra);
  RETURN v_extra;
END;
$function$;

-- anon-exec: revoked (refresh_allday_pack_copies_left_ev) — a writer, called only by pg_cron.
REVOKE ALL ON FUNCTION public.refresh_allday_pack_copies_left_ev() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_allday_pack_copies_left_ev() TO service_role;

-- Same columns, order and types. A drop with a copies-left EV uses it; every other drop keeps the published-odds / circulation figure.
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
    COALESCE(l.gross_ev, c.best_gross_ev) AS best_gross_ev,
    CASE WHEN l.gross_ev IS NULL THEN c.best_net_ev
         ELSE round(l.gross_ev - COALESCE(c.pack_price, 0::numeric), 2) END AS best_net_ev,
    CASE WHEN l.gross_ev IS NULL THEN c.best_value_ratio
         WHEN c.pack_price > 0::numeric THEN round(l.gross_ev / c.pack_price, 2)
         ELSE NULL::numeric END AS best_value_ratio,
    CASE WHEN l.gross_ev IS NULL THEN c.is_positive_ev
         ELSE l.gross_ev > COALESCE(c.pack_price, 0::numeric) END AS is_positive_ev,
    CASE WHEN l.gross_ev IS NULL THEN c.ev_method ELSE 'copies_left'::text END AS ev_method,
    c.modeled_gross_ev,
    CASE WHEN l.gross_ev IS NULL THEN c.corrected_to_modeled_ratio
         WHEN c.modeled_gross_ev > 0::numeric THEN round(l.gross_ev / c.modeled_gross_ev, 3)
         ELSE NULL::numeric END AS corrected_to_modeled_ratio,
    c.odds_unpriced_share_pct,
    CASE WHEN l.gross_ev IS NULL THEN c.stale_value_share_pct ELSE l.stale_value_share_pct END AS stale_value_share_pct,
    CASE WHEN l.gross_ev IS NULL THEN c.low_confidence_ev
         ELSE COALESCE(l.stale_value_share_pct, 0::numeric) >= 50::numeric OR l.priced_share_pct < 70::numeric END AS low_confidence_ev
   FROM mv_allday_pack_ev_corrected c
   LEFT JOIN allday_pack_copies_left_ev l ON l.dist_id = c.dist_id;

-- The Pack Reality board compares what OPENED packs paid with the estimate; copies left describes the packs nobody has opened,
-- so this view reads the matview directly and its figures do not move.
CREATE OR REPLACE VIEW public.v_allday_pack_realized_ev WITH (security_invoker = on) AS
SELECT c.dist_id,
    c.title,
    c.pack_price,
    c.best_gross_ev AS modeled_gross_ev,
    c.ev_method,
    c.low_confidence_ev,
    r.n_opens,
    r.n_valued,
    r.realized_mean,
    r.realized_median,
    r.realized_total,
        CASE
            WHEN c.best_gross_ev > 0::numeric AND r.realized_mean IS NOT NULL THEN round(r.realized_mean / c.best_gross_ev, 3)
            ELSE NULL::numeric
        END AS realized_to_modeled_ratio
   FROM mv_allday_pack_ev_corrected c
     JOIN mv_allday_pack_realized r ON r.dist_id = c.dist_id;

DO $mig$
DECLARE v text; n text; a text := 'LEFT JOIN public.mv_allday_pack_ev_corrected adev'; b text := 'LEFT JOIN public.v_allday_pack_ev_corrected adev';
BEGIN
  SELECT pg_get_functiondef(p.oid), p.prosrc INTO v, n FROM pg_proc p WHERE p.proname = 'get_wallet_pack_history' AND p.pronamespace = 'public'::regnamespace;
  IF md5(n) <> 'eb4ae2d69a4a4c45aa3002df30b513f2' THEN RAISE EXCEPTION 'get_wallet_pack_history is not v47: %', md5(n); END IF;
  IF (length(v) - length(replace(v, a, ''))) / length(a) <> 2 THEN RAISE EXCEPTION 'edit does not match twice'; END IF;
  EXECUTE replace(v, a, b);
  SELECT p.prosrc INTO n FROM pg_proc p WHERE p.proname = 'get_wallet_pack_history' AND p.pronamespace = 'public'::regnamespace;
  IF md5(n) <> '8049a0d3ad83eec226e82142ffb1bfd2' THEN RAISE EXCEPTION 'unexpected result: %', md5(n); END IF;
END $mig$;

SELECT cron.schedule('rpc-allday-pack-copies-left-ev', '10,40 * * * *', 'SELECT public.refresh_allday_pack_copies_left_ev()');
