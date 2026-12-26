-- 2026-12-25: the 2332 pack model's ONE ROW gets a STORED COPY, refreshed every 15 minutes by pg_cron,
-- so a visitor's read of the Panini pack board no longer prices 5,245 cards one by one.
--
-- APPLIED 2026-12-26 7:51 AM PT (Claude Code cloud, evening-audit thread) on Trevor's "Fix it all" of ~7:43 AM PT;
-- production recorded it as version 20261226155126. The "Written" and "When applied" lines below are as queued.
-- A first try at 7:50 AM PT hit this file's own 3 s lock timeout (55P03) and rolled back whole; the second applied.
--
-- WHAT WAS MEASURED (2026-12-25, all times PT)
--   /api/panini-pack-market answered "panini-pack-market/ev read exceeded 8000ms" three times in 23
--   hours (7:25 PM 12-24, 2:42 AM and 10:15 AM 12-25; Vercel runtime log, error level).
--   panini_pack_ev_board since the 08-11 stats reset, as service_role: 24,455 calls, mean 317 ms, worst
--   22.7 s, 23,212 blocks a call (pg_stat_statements, read 12:10 PM).
--   EXPLAIN (ANALYZE, BUFFERS) of the one-row view it cross-joins, panini_pack_ev_model, 12:13 and
--   12:16 PM: 25,533 blocks. 4,542 are a full read of panini_editions (77,403 rows read to keep
--   5,245) and 20,980 are 5,245 single probes for each card's newest price in panini_fmv_snapshots.
--   With every block in memory that is 148 ms. With 3,378 of them not in memory it took 7.27 s, which
--   is the route's 8 s bound. panini_pack_ev_model_wnba_2026_sales, the other model, costs 1 block.
--   Nothing but the board reads panini_pack_ev_model (pg_depend, pg_proc, pg_stat_statements).
--   Its inputs move about hourly: new price snapshots for these cards landed in 41 of the last 48
--   hours, and the answer is rounded to whole dollars.
--
-- WHAT THIS CHANGES
--   panini_pack_ev_model_live            NEW view: today's panini_pack_ev_model body, word for word
--                                        (lines 5 to 51 of 20261122162712).
--   panini_pack_ev_model_store           NEW table, one row: the live view's ten columns and when
--                                        they were read.
--   refresh_panini_pack_ev_model_store() NEW: reads the live view once and stores the row. A failed
--                                        or killed read leaves the stored row as it was and says so.
--   panini_pack_ev_model                 REPLACED, same ten columns in the same order and types: the
--                                        stored row when it is at most 35 minutes old, otherwise the
--                                        live view, as today. Never both, never neither: the two
--                                        arms test the same condition in one statement. The live
--                                        read is not started when the stored row is young, and runs
--                                        at most once a statement when it is not (the queued test
--                                        counts its runs under a forced worst join order).
--   rpc-panini-pack-ev-model-store       pg_cron, minutes 5,20,35,50 (89, 77, 82 and 83 job starts in
--                                        three hours against a 97 average; read 12:11 PM). The pack
--                                        summary's refresher is on 10,25,40,55.
--   pipeline_cadence_watchlist row       so a refresher that stops is reported, not hidden by the
--                                        view's fall back to the live read.
--   panini_pack_ev_board                 NOT TOUCHED. It reads panini_pack_ev_model by name as before.
--
-- WHAT A READER SEES: the same ten values, at most 35 minutes behind the live read. The board already
-- accepts its other models at up to 6 hours old (the guaranteed, pool and tier models) and its
-- simulation at up to 3.
--
-- NOT SEEDED HERE ON PURPOSE: until the first tick (at most 15 minutes) the view answers by the live
-- read, which is today's behaviour.
--
-- anon-exec: refresh_panini_pack_ev_model_store is revoked FROM PUBLIC, anon, authenticated below (one statement). pg_cron calls it as postgres.
-- Only service_role and postgres can read the model or the board today (has_table_privilege, read
-- 12:11 PM: anon false, authenticated false), and both views are security_invoker, so the store is
-- granted to service_role and to nobody else.
-- The store has row level security on and no policy. service_role has BYPASSRLS (read 12:20 PM),
-- and pg_cron writes as postgres, the owner. A reader WITHOUT it would see no stored row and be
-- answered by the live read: the right answer, none of the saving (the queued test shows it).
--
-- Revert (one transaction):
--   SELECT cron.unschedule('rpc-panini-pack-ev-model-store');
--   DELETE FROM public.pipeline_cadence_watchlist WHERE pipeline = 'panini-pack-ev-model-store';
--   then re-run lines 4 to 52 of 20261122162712 (CREATE OR REPLACE VIEW public.panini_pack_ev_model
--   with its own body, and the ALTER VIEW that follows it), then:
--   DROP VIEW public.panini_pack_ev_model_live;
--   DROP FUNCTION public.refresh_panini_pack_ev_model_store();
--   DROP TABLE public.panini_pack_ev_model_store;

SET LOCAL lock_timeout = '3s';

-- Guard: refuses to run unless the live model view is the one this file copies (read 12:17 PM PT
-- 12-25 on PostgreSQL 17.6), and unless none of the new objects exist.
DO $guard$
BEGIN
  IF md5(pg_get_viewdef('public.panini_pack_ev_model'::regclass, true)) <> '7d0732386fa98d0bd517eae7623dc42e' THEN
    RAISE EXCEPTION 'panini_pack_ev_model changed since 20261122162712; copy the live body into panini_pack_ev_model_live before applying';
  END IF;
  IF to_regclass('public.panini_pack_ev_model_store') IS NOT NULL
     OR to_regclass('public.panini_pack_ev_model_live') IS NOT NULL THEN
    RAISE EXCEPTION 'panini_pack_ev_model_store or panini_pack_ev_model_live already exists';
  END IF;
END
$guard$;

CREATE VIEW public.panini_pack_ev_model_live WITH (security_invoker = on) AS
 WITH ed AS (
         SELECT
                CASE
                    WHEN e.set_name ~~* 'Base Prizms Silver' THEN 'silver'
                    WHEN e.parallel_family = 'fotl_exclusive' THEN 'fotl'
                    WHEN e.parallel_family = 'base' THEN 'base'
                    ELSE 'insert'
                END AS cls,
            COALESCE(e.still_in_packs, 0) AS remain,
            ( SELECT CASE WHEN fs.fmv_usd IS NOT NULL AND e.serial_low_ask_usd > 0 THEN LEAST(fs.fmv_usd, e.serial_low_ask_usd) ELSE fs.fmv_usd END
                   FROM panini_fmv_snapshots fs
                  WHERE fs.edition_id = e.id
                  ORDER BY fs.computed_at DESC
                 LIMIT 1) AS fmv
           FROM panini_editions e
          WHERE e.external_id ~~ 'packcard-2332\_%'
            AND e.set_name !~* '(white sparkle|floral|animal print|giraffe|elephant)'
        ), agg AS (
         SELECT ed.cls,
            sum(ed.fmv * ed.remain::numeric) / NULLIF(sum(ed.remain), 0)::numeric AS sw,
            percentile_cont(0.5) WITHIN GROUP (ORDER BY (CASE WHEN ed.remain > 0 THEN ed.fmv ELSE NULL::numeric END)::double precision) AS med
           FROM ed
          WHERE ed.fmv IS NOT NULL
          GROUP BY ed.cls
        ), p AS (
         SELECT max(agg.sw) FILTER (WHERE agg.cls = 'silver') AS silver_sw,
            max(agg.med) FILTER (WHERE agg.cls = 'silver') AS silver_med,
            max(agg.sw) FILTER (WHERE agg.cls = 'base') AS base_sw,
            max(agg.med) FILTER (WHERE agg.cls = 'base') AS base_med,
            max(agg.sw) FILTER (WHERE agg.cls = 'insert') AS insert_sw,
            max(agg.med) FILTER (WHERE agg.cls = 'insert') AS insert_med,
            max(agg.sw) FILTER (WHERE agg.cls = 'fotl') AS fotl_sw,
            max(agg.med) FILTER (WHERE agg.cls = 'fotl') AS fotl_med,
            ( SELECT sum(ed.remain) FROM ed WHERE ed.cls = 'fotl') AS fotl_remain
           FROM agg
        )
 SELECT round(silver_sw) AS silver_ev,
    round(base_sw) AS base_parallel_ev,
    round(insert_sw) AS insert_ev,
    round(fotl_sw) AS fotl_exclusive_ev,
    round(2::numeric * silver_sw + 1.65 * base_sw + 0.35 * insert_sw) AS hobby_actual_ev,
    round(2::double precision * silver_med + 1.65::double precision * base_med + 0.35::double precision * insert_med) AS hobby_typical_ev,
    round(2::numeric * silver_sw + 1.65 * base_sw + 0.35 * insert_sw + fotl_sw) AS fotl_actual_ev,
    round(2::double precision * silver_med + 1.65::double precision * base_med + 0.35::double precision * insert_med + fotl_med) AS fotl_typical_ev,
    'panini-pack-ev-0.6 · REMAINING-BASIS (families weighted by still_in_packs, typical over pullable editions) · each card at its current price capped at its lowest live ask · White Sparkle and Animal Print cards excluded (they ship in their own packs) · Hobby 4 cards = 2 Silver + 1 base parallel + (base parallel or insert 7/20) · FOTL = Hobby + 1 guaranteed exclusive · card counts per Panini pack_label/description, 2026-09-29'::text AS model_note,
    fotl_remain AS fotl_remain_indexed
   FROM p;;
COMMENT ON VIEW public.panini_pack_ev_model_live IS
  'The 2332 pack model computed from the cards now (about 25,500 blocks). Read by refresh_panini_pack_ev_model_store() every 15 minutes, and by panini_pack_ev_model only when the stored row is older than 35 minutes. Change the MODEL here, never in panini_pack_ev_model.';
REVOKE ALL ON TABLE public.panini_pack_ev_model_live FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.panini_pack_ev_model_live TO service_role;

CREATE TABLE public.panini_pack_ev_model_store (
  id                  boolean          PRIMARY KEY DEFAULT true CHECK (id),
  silver_ev           numeric,
  base_parallel_ev    numeric,
  insert_ev           numeric,
  fotl_exclusive_ev   numeric,
  hobby_actual_ev     numeric,
  hobby_typical_ev    double precision,
  fotl_actual_ev      numeric,
  fotl_typical_ev     double precision,
  model_note          text,
  fotl_remain_indexed bigint,
  computed_at         timestamptz      NOT NULL,
  compute_ms          integer          NOT NULL
);
COMMENT ON TABLE public.panini_pack_ev_model_store IS
  'One row: the newest answer of panini_pack_ev_model_live and when it was read. Written only by refresh_panini_pack_ev_model_store() (pg_cron rpc-panini-pack-ev-model-store). The ten model columns may be NULL: the live view answers NULL when no card of a family is priced, and the copy says what the live view said.';
ALTER TABLE public.panini_pack_ev_model_store ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.panini_pack_ev_model_store FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.panini_pack_ev_model_store TO service_role;

CREATE FUNCTION public.refresh_panini_pack_ev_model_store()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_t0 timestamptz := clock_timestamp();
  v_ms integer;
  r    record;
BEGIN
  -- The live view is one aggregate over the cards, so it answers exactly one row. STRICT raises on
  -- none or on two (the view was changed); the handler below reports it and the stored row stays.
  -- One read, not a count and then a read: each costs about 25,500 blocks.
  SELECT * INTO STRICT r FROM public.panini_pack_ev_model_live;

  v_ms := (extract(epoch FROM clock_timestamp() - v_t0) * 1000)::integer;
  -- computed_at is now(): the moment this read STARTED. The values are stored as read, NULLs included.
  INSERT INTO public.panini_pack_ev_model_store
    (id, silver_ev, base_parallel_ev, insert_ev, fotl_exclusive_ev, hobby_actual_ev, hobby_typical_ev,
     fotl_actual_ev, fotl_typical_ev, model_note, fotl_remain_indexed, computed_at, compute_ms)
  VALUES
    (true, r.silver_ev, r.base_parallel_ev, r.insert_ev, r.fotl_exclusive_ev, r.hobby_actual_ev, r.hobby_typical_ev,
     r.fotl_actual_ev, r.fotl_typical_ev, r.model_note, r.fotl_remain_indexed, now(), v_ms)
  ON CONFLICT (id) DO UPDATE SET
    silver_ev = EXCLUDED.silver_ev, base_parallel_ev = EXCLUDED.base_parallel_ev, insert_ev = EXCLUDED.insert_ev,
    fotl_exclusive_ev = EXCLUDED.fotl_exclusive_ev, hobby_actual_ev = EXCLUDED.hobby_actual_ev,
    hobby_typical_ev = EXCLUDED.hobby_typical_ev, fotl_actual_ev = EXCLUDED.fotl_actual_ev,
    fotl_typical_ev = EXCLUDED.fotl_typical_ev, model_note = EXCLUDED.model_note,
    fotl_remain_indexed = EXCLUDED.fotl_remain_indexed, computed_at = EXCLUDED.computed_at,
    compute_ms = EXCLUDED.compute_ms;

  RETURN jsonb_build_object('ok', true, 'written', 1, 'compute_ms', v_ms,
    'hobby_actual_ev', r.hobby_actual_ev, 'fotl_actual_ev', r.fotl_actual_ev);
EXCEPTION WHEN query_canceled OR OTHERS THEN
  -- query_canceled is named: OTHERS alone does not catch a statement-timeout kill (57014).
  -- Nothing follows but the RETURN.
  RETURN jsonb_build_object('ok', false, 'written', 0, 'error', SQLERRM, 'sqlstate', SQLSTATE);
END
$fn$;

REVOKE EXECUTE ON FUNCTION public.refresh_panini_pack_ev_model_store() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_panini_pack_ev_model_store() TO postgres;

SELECT cron.schedule('rpc-panini-pack-ev-model-store', '5,20,35,50 * * * *',
  $c$SELECT public.log_pipeline_run('panini-pack-ev-model-store', now(), 1, (x.r->>'written')::int, 0, (x.r->>'ok')::boolean, x.r->>'error', NULL, NULL, NULL, x.r || jsonb_build_object('via', 'pg_cron')) FROM (SELECT public.refresh_panini_pack_ev_model_store() AS r) x$c$);

INSERT INTO public.pipeline_cadence_watchlist (pipeline, max_silent_minutes, severity, notes, is_active, max_minutes_without_success)
SELECT 'panini-pack-ev-model-store', 45, 'info',
       'pg_cron rpc-panini-pack-ev-model-store (minutes 5,20,35,50) since 2026-12-25. Stores the 2332 pack model''s one row so panini_pack_ev_board does not price 5,245 cards on every read. If it stops, the board still answers (panini_pack_ev_model falls back to panini_pack_ev_model_live after 35 minutes), at about 25,500 blocks a read.',
       true, 60
 WHERE NOT EXISTS (SELECT 1 FROM public.pipeline_cadence_watchlist k WHERE k.pipeline = 'panini-pack-ev-model-store');

-- LAST, because it is the one statement that takes a lock the board's readers wait on (a board
-- read holds the view for about 0.3 s). Same column names, order and types as today.
CREATE OR REPLACE VIEW public.panini_pack_ev_model WITH (security_invoker = on) AS
 WITH live AS MATERIALIZED (
   -- MATERIALIZED on purpose: the board cross-joins this view to every pack, and a materialized
   -- CTE is computed at most once a statement whatever join order the planner picks. The live read
   -- is not started at all when the stored row is young (the NOT EXISTS is tested once, first).
   SELECT l.silver_ev, l.base_parallel_ev, l.insert_ev, l.fotl_exclusive_ev, l.hobby_actual_ev,
          l.hobby_typical_ev, l.fotl_actual_ev, l.fotl_typical_ev, l.model_note, l.fotl_remain_indexed
     FROM public.panini_pack_ev_model_live l
    WHERE NOT EXISTS (SELECT 1
                        FROM public.panini_pack_ev_model_store s2
                       WHERE s2.id
                         AND s2.computed_at >= now() - interval '35 minutes')
 )
 SELECT s.silver_ev, s.base_parallel_ev, s.insert_ev, s.fotl_exclusive_ev, s.hobby_actual_ev,
        s.hobby_typical_ev, s.fotl_actual_ev, s.fotl_typical_ev, s.model_note, s.fotl_remain_indexed
   FROM public.panini_pack_ev_model_store s
  WHERE s.id
    AND s.computed_at >= now() - interval '35 minutes'
 UNION ALL
 SELECT live.silver_ev, live.base_parallel_ev, live.insert_ev, live.fotl_exclusive_ev, live.hobby_actual_ev,
        live.hobby_typical_ev, live.fotl_actual_ev, live.fotl_typical_ev, live.model_note, live.fotl_remain_indexed
   FROM live;
ALTER VIEW public.panini_pack_ev_model SET (security_invoker = on);
COMMENT ON VIEW public.panini_pack_ev_model IS
  'The 2332 pack model''s one row: the stored copy when it is at most 35 minutes old (panini_pack_ev_model_store), otherwise the live read (panini_pack_ev_model_live). Exactly one row either way. The model itself lives in panini_pack_ev_model_live.';

-- Post-conditions.
DO $post$
DECLARE
  v_cols text;
BEGIN
  IF (SELECT count(*) FROM public.panini_pack_ev_model) <> 1 THEN
    RAISE EXCEPTION 'panini_pack_ev_model does not answer exactly one row';
  END IF;
  SELECT string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod), ', ' ORDER BY a.attnum) INTO v_cols
    FROM pg_attribute a
   WHERE a.attrelid = 'public.panini_pack_ev_model'::regclass AND a.attnum > 0 AND NOT a.attisdropped;
  IF v_cols <> 'silver_ev numeric, base_parallel_ev numeric, insert_ev numeric, fotl_exclusive_ev numeric, hobby_actual_ev numeric, hobby_typical_ev double precision, fotl_actual_ev numeric, fotl_typical_ev double precision, model_note text, fotl_remain_indexed bigint' THEN
    RAISE EXCEPTION 'panini_pack_ev_model columns changed: %', v_cols;
  END IF;
  IF NOT ('security_invoker=on' = ANY (SELECT unnest(reloptions) FROM pg_class WHERE oid = 'public.panini_pack_ev_model'::regclass))
     OR NOT ('security_invoker=on' = ANY (SELECT unnest(reloptions) FROM pg_class WHERE oid = 'public.panini_pack_ev_model_live'::regclass)) THEN
    RAISE EXCEPTION 'a model view lost security_invoker';
  END IF;
  IF has_function_privilege('anon', 'public.refresh_panini_pack_ev_model_store()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.refresh_panini_pack_ev_model_store()', 'EXECUTE')
     OR has_table_privilege('anon', 'public.panini_pack_ev_model_store', 'SELECT')
     OR has_table_privilege('authenticated', 'public.panini_pack_ev_model_store', 'SELECT') THEN
    RAISE EXCEPTION 'anon or authenticated can reach the model store';
  END IF;
END
$post$;
