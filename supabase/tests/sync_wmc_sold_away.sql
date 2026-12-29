-- DB invariant (2026-12-28): binders follow recorded sales. Pins:
--   sync_wmc_sold_away(): removes a row the wallet SOLD after its last clean walk; keeps one it bought back, one a later
--     clean walk still lists, one with a later sale whose buyer is unknown, another wallet's copy, a sale outside the window
--     and an uncovered collection; a moment_id shared by two collections is matched inside its own; every removal is logged.
-- The function DDL is VERBATIM from supabase/migrations/20261229060151_audit_20261228_sold_items_leave_the_binder.sql; __tests__/db-invariants-drift-guard.test.ts fails CI on
-- drift. Runs in a rolled-back transaction.
BEGIN;
CREATE OR REPLACE FUNCTION pg_temp._eq(a text, b text, m text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF a IS DISTINCT FROM b THEN RAISE EXCEPTION 'ASSERT FAILED: % — got [%], want [%]', m, a, b; END IF; END $$;
CREATE TABLE public.collections (id uuid, slug text);
CREATE TABLE public.sales (id uuid DEFAULT gen_random_uuid(), collection_id uuid, nft_id text, seller_address text, buyer_address text, sold_at timestamptz);
CREATE TABLE public.pinnacle_sales (id text DEFAULT gen_random_uuid()::text, nft_id text, seller_address text, buyer_address text, sold_at timestamptz);
CREATE TABLE public.wallet_moments_cache (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), wallet_address text, collection_id uuid, moment_id text, last_seen_at timestamptz);
CREATE TABLE public.wmc_clean_walks (wallet_address text, collection_id uuid, last_clean_walk_at timestamptz);
CREATE TABLE public._runs (pipeline text, n_found int, n_written int, ok boolean, err text);
CREATE FUNCTION public.log_pipeline_run(p_pipeline text, p_started_at timestamptz, p_rows_found int, p_rows_written int, p_rows_skipped int, p_ok boolean, p_error text, p_collection_slug text, p_cursor_before text, p_cursor_after text, p_extra jsonb) RETURNS void LANGUAGE sql AS $$ INSERT INTO public._runs VALUES (p_pipeline, p_rows_found, p_rows_written, p_ok, p_error) $$;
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

-- >>> BEGIN verbatim sync_wmc_sold_away >>>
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
-- <<< END verbatim sync_wmc_sold_away <<<

INSERT INTO public.collections VALUES ('95f28a17-224a-4025-96ad-adf8a4c63bfd','nba_top_shot'),('dee28451-5d62-409e-a1ad-a83f763ac070','nfl_all_day'),('7dd9dd11-e8b6-45c4-ac99-71331f959714','disney_pinnacle'),('209ade70-32c5-4470-bc7c-4793d660f713','candy_mlb');
-- A = 0x..0a (walked 6 h ago), B = 0x..0b. Each moment is one case.
INSERT INTO public.wallet_moments_cache (wallet_address, collection_id, moment_id, last_seen_at)
  SELECT '0x000000000000000a', '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid, m, now() - interval '3 days' FROM unnest(ARRAY['sold','back','rewalked','unknownbuyer','old','kept','during']) m
  UNION ALL SELECT '0x000000000000000b', '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid, 'sold', now() - interval '3 days'
  UNION ALL SELECT '0x000000000000000a', 'dee28451-5d62-409e-a1ad-a83f763ac070'::uuid, 'sold', now() - interval '3 days'
  UNION ALL SELECT '0x000000000000000a', '7dd9dd11-e8b6-45c4-ac99-71331f959714'::uuid, 'pin', now() - interval '3 days'
  UNION ALL SELECT '0x000000000000000a', '209ade70-32c5-4470-bc7c-4793d660f713'::uuid, 'candy', now() - interval '3 days'
  UNION ALL SELECT '0x000000000000000c', '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid, 'neverwalked', now() - interval '3 days';
INSERT INTO public.wmc_clean_walks VALUES ('0x000000000000000a','95f28a17-224a-4025-96ad-adf8a4c63bfd', now() - interval '5 hours'), ('0x000000000000000a','7dd9dd11-e8b6-45c4-ac99-71331f959714', now() - interval '5 hours');
INSERT INTO public.sales (collection_id, nft_id, seller_address, buyer_address, sold_at) VALUES
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd','sold','0x000000000000000A','0xf', now() - interval '1 hour'),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd','back','0x000000000000000a','0xf', now() - interval '2 hours'),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd','back','0xf','0x000000000000000a', now() - interval '1 hour'),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd','rewalked','0x000000000000000a','0xf', now() - interval '5 hours 45 minutes'),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd','during','0x000000000000000a','0xf', now() - interval '5 hours 10 minutes'),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd','unknownbuyer','0x000000000000000a','0xf', now() - interval '2 hours'),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd','unknownbuyer','0xf',NULL, now() - interval '1 hour'),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd','neverwalked','0x000000000000000c','0xf', now() - interval '1 hour'),
  ('209ade70-32c5-4470-bc7c-4793d660f713','candy','0x000000000000000a','0xf', now() - interval '1 hour');
INSERT INTO public.pinnacle_sales (nft_id, seller_address, buyer_address, sold_at) VALUES ('pin','0x000000000000000a','0xf', now() - interval '1 hour');
DO $$
DECLARE r jsonb;
BEGIN
  r := public.sync_wmc_sold_away();
  PERFORM pg_temp._eq(r->>'error', NULL, 'no error');
  PERFORM pg_temp._eq((SELECT string_agg(moment_id, ',' ORDER BY moment_id) FROM public.wmc_sold_away_log), 'during,neverwalked,pin,sold', 'removed: exactly the sold ones');
  PERFORM pg_temp._eq((SELECT string_agg(moment_id, ',' ORDER BY moment_id) FROM public.wallet_moments_cache WHERE wallet_address = '0x000000000000000a' AND collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'),
    'back,kept,old,rewalked,unknownbuyer', 'bought back, re-listed by a later walk, and unknown-buyer rows stay');
  PERFORM pg_temp._eq((SELECT count(*)::text FROM public.wallet_moments_cache WHERE moment_id = 'sold'), '2', 'another wallet''s copy and the same id in another collection stay');
  PERFORM pg_temp._eq((SELECT count(*)::text FROM public.wallet_moments_cache WHERE moment_id = 'candy'), '1', 'an uncovered collection is untouched');
  PERFORM pg_temp._eq((SELECT row->>'moment_id' FROM public.wmc_sold_away_log WHERE moment_id = 'pin'), 'pin', 'the removed row is kept whole');
  PERFORM pg_temp._eq((SELECT n_found || '|' || n_written || '|' || ok FROM public._runs), '4|4|true', 'the run says what it removed');
  PERFORM pg_temp._eq(public.sync_wmc_sold_away()->>'found', '0', 'a second run finds nothing');
  INSERT INTO public.sales (collection_id, nft_id, seller_address, buyer_address, sold_at) VALUES ('95f28a17-224a-4025-96ad-adf8a4c63bfd','old','0x000000000000000a','0xf', now() - interval '4 hours');
  PERFORM pg_temp._eq(public.sync_wmc_sold_away(interval '1 hour')->>'found', '0', 'a sale outside the window is not read');
END $$;

ROLLBACK;
