-- 2026-12-28 — a sold item leaves the seller's binder within minutes, for every wallet.
--
-- Why (Trevor, 10:00 PM PT, to turning this on in production: "Yes keep going and do it all. We want the best user
-- experience"): 20261229050950 re-reads SAVED wallets after a trade; a wallet nobody saved still listed what it had sold
-- until its next 12-24 h walk. 838 such rows over 185 wallets stood at 9:03 PM PT.
--
-- sync_wmc_sold_away(), every 5 minutes, removes a row when the wallet's OWN recorded sale is newer than its last clean
-- chain walk. ⛔ This is not the DB-only prune database.md forbids (that one read last_seen_at as "not seen"): the evidence
-- is a sale. Measured before building, on sales older than a later clean walk (wallets walked in the last 30 h, 5 days of
-- sales): 0 of 4,484 Top Shot, 0 of 78 All Day and 0 of 573 Pinnacle items were still held at that walk. Golazos has the
-- same shape and about 11 sales a week. Candy, UFC, MFL, Ballerz and Panini are not covered. Nothing is ever ADDED here: a
-- buy is not evidence of holding (453 of 506).
--
-- It sets rpc.allow_bulk_delete for its own statement: zzz_guard_del_wmc refuses a many-wallet delete, and this one is one
-- row per recorded sale, as prune_allday_wmc_sold_away() already is. Every removed row is kept whole for 14 days.
-- Revert: SELECT cron.unschedule('rpc-wmc-sold-away-sync'); a wrong row returns at the wallet's next walk, or at once with
--   INSERT INTO wallet_moments_cache SELECT (jsonb_populate_record(NULL::wallet_moments_cache, l.row)).* FROM wmc_sold_away_log l
--   ON CONFLICT DO NOTHING;

CREATE TABLE public.wmc_sold_away_log (
  wmc_id uuid PRIMARY KEY,
  wallet_address text NOT NULL,
  collection_id uuid NOT NULL,
  moment_id text NOT NULL,
  sold_at timestamptz NOT NULL,
  removed_at timestamptz NOT NULL DEFAULT now(),
  row jsonb NOT NULL
);
CREATE INDEX wmc_sold_away_log_removed_at_idx ON public.wmc_sold_away_log (removed_at);
ALTER TABLE public.wmc_sold_away_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wmc_sold_away_log FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.wmc_sold_away_log TO service_role;
COMMENT ON TABLE public.wmc_sold_away_log IS 'Every wallet_moments_cache row sync_wmc_sold_away() removed (14 days). Service role only.';

CREATE OR REPLACE FUNCTION public.sync_wmc_sold_away(p_window interval DEFAULT '6 hours')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $f$
DECLARE
  c_pin constant uuid := '7dd9dd11-e8b6-45c4-ac99-71331f959714';
  c_sales constant uuid[] := ARRAY['95f28a17-224a-4025-96ad-adf8a4c63bfd', 'dee28451-5d62-409e-a1ad-a83f763ac070',
                                   '06248cc4-b85f-47cd-af67-1855d14acd75']::uuid[];
  v_started timestamptz := clock_timestamp();
  v_found int := 0; v_deleted int := 0; v_wallets int := 0; v_err text;
BEGIN
  BEGIN
    DROP TABLE IF EXISTS _sold;
    CREATE TEMP TABLE _sold ON COMMIT DROP AS
      -- the binder probe comes first: after the first run almost every recent sale has no row left, so the buy-back
      -- lookup below runs for a handful of rows instead of every sale in the window.
      WITH cand AS MATERIALIZED (
        SELECT w.id, w.wallet_address, w.collection_id, w.moment_id, x.sold_at
        FROM (
          SELECT s.collection_id, s.nft_id, lower(s.seller_address) AS seller, s.sold_at
            FROM public.sales s
           WHERE s.collection_id = ANY (c_sales) AND s.sold_at > now() - p_window
             AND s.nft_id IS NOT NULL AND s.seller_address IS NOT NULL
          UNION ALL
          SELECT c_pin, p.nft_id, lower(p.seller_address), p.sold_at
            FROM public.pinnacle_sales p
           WHERE p.sold_at > now() - p_window AND p.nft_id IS NOT NULL AND p.seller_address IS NOT NULL
        ) x
        JOIN public.wallet_moments_cache w
          ON w.wallet_address = x.seller AND w.collection_id = x.collection_id AND w.moment_id = x.nft_id
        LEFT JOIN public.wmc_clean_walks k ON k.wallet_address = w.wallet_address AND k.collection_id = w.collection_id
        -- a clean chain walk AFTER the sale that still lists it outranks the sale (it came back some other way). The
        -- 30 minutes cover a sale that landed while the walk was running: the stamp is written at the walk's end.
        WHERE x.sold_at > coalesce(k.last_clean_walk_at - interval '30 minutes', w.last_seen_at)
      )
      SELECT DISTINCT ON (c.id) c.id, c.wallet_address, c.sold_at
        FROM cand c
       -- bought back since (or a later sale whose buyer is not known yet): not evidence it is gone
       WHERE NOT EXISTS (SELECT 1 FROM public.sales b
                          WHERE c.collection_id <> c_pin AND b.nft_id = c.moment_id AND b.collection_id = c.collection_id
                            AND b.sold_at > c.sold_at AND (b.buyer_address IS NULL OR lower(b.buyer_address) = c.wallet_address))
         AND NOT EXISTS (SELECT 1 FROM public.pinnacle_sales b
                          WHERE c.collection_id = c_pin AND b.nft_id = c.moment_id
                            AND b.sold_at > c.sold_at AND (b.buyer_address IS NULL OR lower(b.buyer_address) = c.wallet_address))
       ORDER BY c.id, c.sold_at DESC;
    SELECT count(*), count(DISTINCT wallet_address) INTO v_found, v_wallets FROM _sold;

    IF v_found > 0 THEN
      -- zzz_guard_del_wmc blocks a many-wallet delete unless opted in; this one is one row per recorded sale, and logged.
      PERFORM set_config('rpc.allow_bulk_delete', 'on', true);
      WITH gone AS (
        DELETE FROM public.wallet_moments_cache w USING _sold a WHERE w.id = a.id RETURNING w, a.sold_at
      ), logged AS (
        INSERT INTO public.wmc_sold_away_log (wmc_id, wallet_address, collection_id, moment_id, sold_at, row)
        SELECT (g.w).id, (g.w).wallet_address, (g.w).collection_id, (g.w).moment_id, g.sold_at, to_jsonb(g.w) FROM gone g
        ON CONFLICT (wmc_id) DO NOTHING RETURNING 1
      )
      SELECT count(*)::int INTO v_deleted FROM logged;
      PERFORM set_config('rpc.allow_bulk_delete', 'off', true);
    END IF;
    DELETE FROM public.wmc_sold_away_log WHERE removed_at < now() - interval '14 days';
  EXCEPTION WHEN query_canceled OR OTHERS THEN
    v_err := left(SQLERRM, 300); v_deleted := 0;
  END;
  PERFORM public.log_pipeline_run('wmc-sold-away-sync', v_started, v_found, v_deleted, greatest(v_found - v_deleted, 0),
    v_err IS NULL, v_err, NULL, NULL, NULL,
    jsonb_build_object('found', v_found, 'deleted', v_deleted, 'wallets', v_wallets, 'window', p_window::text, 'via', 'pg_cron'));
  RETURN jsonb_build_object('found', v_found, 'deleted', v_deleted, 'wallets', v_wallets, 'error', v_err);
END $f$;
REVOKE EXECUTE ON FUNCTION public.sync_wmc_sold_away(interval) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_wmc_sold_away(interval) TO service_role;

INSERT INTO public.pipeline_cadence_watchlist (pipeline, max_silent_minutes, severity, notes, is_active, max_minutes_without_success)
VALUES ('wmc-sold-away-sync', 60, 'medium', '2026-12-28: every 5 min (pg_cron rpc-wmc-sold-away-sync) removes binder rows the wallet has a newer recorded sale for.', true, 120)
ON CONFLICT (pipeline) DO NOTHING;

SELECT cron.schedule('rpc-wmc-sold-away-sync', '*/5 * * * *', $$SELECT public.sync_wmc_sold_away()$$);
