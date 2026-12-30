-- PREPARED 2026-12-29, NOT APPLIED. Waits for Trevor (the permission check stopped the first version at 6:12 PM PT).
-- Replaces the first version of this file.
--
-- 1. sync_topshot_pools_from_atlas: 262 Top Shot drops are refused every hour ("skipped": 262 in pipeline topshot-pool-from-atlas).
--    Their pools are from August; Atlas's list is shorter because editions sold out since, and the size gate reads that as a
--    truncated list. A list whose pages add up to the drop's own remaining total is whole, so it may replace the pool.
--    222 of the listed ones have no rip EV today. The next :17 run rewrites them, the :25 run prices them, the :33 run publishes them.
-- 2. get_wallet_pack_history v47: sort sealed packs by rip EV over the floor ask (p_sort ev_ask_desc / ev_ask_asc), and an
--    All Day row's rip EV becomes the one its pack page shows (also where the model has none).
--
-- TO TURN ON: apply as audit_20261229_pack_ev_whole_lists_and_ev_over_ask (each block refuses any body but the expected one and
-- checks the md5 of the result); commit both full bodies as that migration; copy them with the fixtures below into
-- supabase/tests/; repoint the drift guard (two entries). THEN the code: add the two sorts to PACK_SORTS / packSortsFor /
-- packSortLabel and PACK_HISTORY_SORTS, sealed tab only. Never the code first: v46 reads an unknown sort as "newest".
-- Proved on a scratch Postgres: both green, the old sync body fails, ten planted defects caught.
-- anon-exec: unchanged, CREATE OR REPLACE of existing functions.
-- REVERT: CREATE OR REPLACE from 20261126013801 (sync) and 20261229181543 (history). A rewritten pool stays: it is the right one.

SET LOCAL lock_timeout = '3s';

-- 1. A whole Atlas list may replace a longer, older pool
DO $mig$
DECLARE
  f regprocedure := 'public.sync_topshot_pools_from_atlas(integer)';
  d text := pg_get_functiondef(f);
  e text[] := ARRAY[
    [$e$                  THEN greatest(lp0.f, t.summary_fetched_at) ELSE lp0.f END AS fresh
$e$, $e$                  THEN greatest(lp0.f, t.summary_fetched_at) ELSE lp0.f END AS fresh,
             -- 2026-12-29: the pages add up to the drop's own remaining total, so this list is WHOLE
             coalesce(t.editions_pass = lp0.p AND t.editions_done_at IS NOT NULL
                      AND t.edition_remaining_sum = t.remaining_total, false) AS whole
$e$],
    [$e$             CASE WHEN pool.all_gql THEN pool.n_live ELSE 0 END AS prior_n
$e$, $e$             -- 2026-12-29: the size gate guards against a TRUNCATED list. A whole one that is shorter
             -- than an August pool is a drop whose editions sold out since: 262 pools (117 of one
             -- wallet's sealed packs) were refused every hour and had no rip EV.
             CASE WHEN pool.all_gql AND NOT lp.whole THEN pool.n_live ELSE 0 END AS prior_n
$e$]
  ];
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = f) <> 'e41bfdc4d07cac262d80c90911057adb' THEN RAISE EXCEPTION '% is not the expected body', f; END IF;
  FOR i IN 1 .. array_length(e, 1) LOOP
    IF length(d) - length(replace(d, e[i][1], '')) <> length(e[i][1]) THEN RAISE EXCEPTION 'edit % does not match exactly once', i; END IF;
    d := replace(d, e[i][1], e[i][2]);
  END LOOP;
  EXECUTE d;
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = f) <> 'a44f4ef365076ad9a18aa93e285ce862' THEN RAISE EXCEPTION 'result differs from the committed body'; END IF;
END $mig$;

-- 2. get_wallet_pack_history v47: rip EV over the floor ask as a sort; All Day's own rip EV
DO $mig$
DECLARE
  f regprocedure := 'public.get_wallet_pack_history(text,text,text,integer,integer,text,text,text,text)';
  d text := pg_get_functiondef(f);
  e text[] := ARRAY[
    [$e$  -- wallet at their wallet FMV (held_fmv_usd's rule). An unknown value is recent. Unknown values sort last.
$e$, $e$  -- wallet at their wallet FMV (held_fmv_usd's rule). An unknown value is recent. Unknown values sort last.
  -- (v47) ev_ask_desc | ev_ask_asc -- a sealed pack's rip EV over its floor ask (held_valued.ev_ask_ratio).
$e$],
    [$e$'pl_desc', 'pl_asc', 'name', 'held_desc', 'held_asc')$e$, $e$'pl_desc', 'pl_asc', 'name', 'held_desc', 'held_asc',
                                            'ev_ask_desc', 'ev_ask_asc')$e$],
    [$e$      ev.gross_ev         AS rip_ev_usd,
$e$, $e$      ev.gross_ev         AS rip_ev_usd,
      -- v47 (2026-12-29): the rip EV the row SHOWS. All Day's is the odds-corrected one its pack page and
      -- the packs board show, where there is one; the value rule below keeps rip_ev_usd.
      COALESCE(adev.best_gross_ev, ev.gross_ev) AS rip_ev_shown_usd,
$e$],
    [$e$     AND (ev.fmv_coverage_pct IS NULL OR ev.fmv_coverage_pct >= 25)
    LEFT JOIN public.pack_observed_values obs
      ON obs.dist_id = hd.dist_id$e$, $e$     AND (ev.fmv_coverage_pct IS NULL OR ev.fmv_coverage_pct >= 25)
    LEFT JOIN public.mv_allday_pack_ev_corrected adev
      ON hd.collection_id = v_ad AND adev.dist_id = hd.dist_id
    LEFT JOIN public.pack_observed_values obs
      ON obs.dist_id = hd.dist_id$e$],
    [$e$           dm.ask_usd, dm.last_sale_usd, dm.rip_ev_usd, dm.opened_avg_usd,
$e$, $e$           dm.ask_usd, dm.last_sale_usd, dm.rip_ev_usd, dm.opened_avg_usd,
           -- v47 (2026-12-29, Trevor: "a metric that should show on the table in sealed packs"): what is
           -- inside over what the pack costs right now. Above 1 = worth more ripped than its floor ask. The
           -- LIVE ask, never the capped one or a last sale; no EV = NULL, never what opened packs averaged.
           dm.rip_ev_shown_usd / NULLIF(dm.ask_usd, 0) AS ev_ask_ratio,
$e$],
    [$e$           THEN COALESCE(hp.held_fmv_sum, 0) END AS n_sort_held
$e$, $e$           THEN COALESCE(hp.held_fmv_sum, 0) END AS n_sort_held,
      hv.ev_ask_ratio AS n_sort_ev_ask
$e$],
    [$e$        CASE WHEN v_sort = 'name'       THEN lower(n.pack_name) END ASC NULLS LAST,
$e$, $e$        CASE WHEN v_sort = 'ev_ask_desc' THEN n.n_sort_ev_ask END DESC NULLS LAST,
        CASE WHEN v_sort = 'ev_ask_asc'  THEN n.n_sort_ev_ask END ASC  NULLS LAST,
        CASE WHEN v_sort = 'name'       THEN lower(n.pack_name) END ASC NULLS LAST,
$e$],
    [$e$      ev.gross_ev                                     AS pack_gross_ev_usd,
$e$, $e$      -- v47: All Day's odds-corrected EV where there is one, as its pack page shows (see dist_market)
      COALESCE(adev.best_gross_ev, ev.gross_ev) AS pack_gross_ev_usd,
$e$],
    [$e$     AND (ev.fmv_coverage_pct IS NULL OR ev.fmv_coverage_pct >= 25)
    LEFT JOIN public.pack_observed_values obs
      ON p.dist_id IS NOT NULL$e$, $e$     AND (ev.fmv_coverage_pct IS NULL OR ev.fmv_coverage_pct >= 25)
    LEFT JOIN public.mv_allday_pack_ev_corrected adev
      ON p.collection_id = v_ad AND adev.dist_id = p.dist_id
    LEFT JOIN public.pack_observed_values obs
      ON p.dist_id IS NOT NULL$e$]
  ];
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = f) <> 'c8e6568a656253b9ba3a30d9daa73b45' THEN RAISE EXCEPTION '% is not the expected body', f; END IF;
  FOR i IN 1 .. array_length(e, 1) LOOP
    IF length(d) - length(replace(d, e[i][1], '')) <> length(e[i][1]) THEN RAISE EXCEPTION 'edit % does not match exactly once', i; END IF;
    d := replace(d, e[i][1], e[i][2]);
  END LOOP;
  EXECUTE d;
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = f) <> 'eb4ae2d69a4a4c45aa3002df30b513f2' THEN RAISE EXCEPTION 'result differs from the committed body'; END IF;
END $mig$;

-- ── Fixtures: sync_topshot_pools_from_atlas.sql, after claim 8 ──
-- -- claim 9 (2026-12-29): editions sold out since an August pool was written. The Atlas list is shorter, but its pages add up
-- -- to the drop's remaining total, so it is whole and replaces the pool; the sold-out edition keeps its row at weight 0.
-- INSERT INTO public.pack_distributions SELECT '95f28a17-224a-4025-96ad-adf8a4c63bfd', d FROM unnest(ARRAY['D_SOLDOUT','D_PARTIAL']) d;
-- INSERT INTO public.topshot_atlas_dist_editions VALUES
--   ('D_SOLDOUT','m1',3,20,2,'Standard','COMMON',40,4,0, now() - interval '1 hour'),
--   ('D_PARTIAL','m2',3,20,2,'Standard','COMMON',40,4,0, now() - interval '1 hour');
-- INSERT INTO public.topshot_atlas_dists VALUES
--   ('D_SOLDOUT', 3, now() - interval '1 hour', 4, 4, now() - interval '1 hour'),
--   ('D_PARTIAL', 3, now() - interval '1 hour', 4, 9, now() - interval '1 hour');
-- INSERT INTO public.pack_drop_pool
--   SELECT '95f28a17-224a-4025-96ad-adf8a4c63bfd', d, e, x, 0.5, 'default', 'gql_historical', '2026-08-27', 50
--     FROM unnest(ARRAY['D_SOLDOUT','D_PARTIAL']) d,
--          (VALUES ('00000000-0000-0000-0000-0000000000e4'::uuid,'20:1'), ('00000000-0000-0000-0000-0000000000e5'::uuid,'20:2')) q(e, x);
-- SELECT _assert_eq((public.sync_topshot_pools_from_atlas(400)->>'ok'), 'true', 'c9 run ok');
-- SELECT _assert_eq((SELECT string_agg(edition_flow_id || '=' || pool_source || ':' || round(drop_weight, 2)::text, ',' ORDER BY edition_flow_id) FROM pack_drop_pool WHERE dist_id = 'D_SOLDOUT'),
--   '20:1=atlas:0.00,20:2=atlas:1.00', 'c9 a whole, shorter list replaces the pool');
-- SELECT _assert_eq((SELECT string_agg(pool_source || ':' || round(drop_weight, 2)::text, ',') FROM pack_drop_pool WHERE dist_id = 'D_PARTIAL'),
--   'gql_historical:0.50,gql_historical:0.50', 'c9 CONTROL: a list that does not add up to the remaining total still loses');

-- ── Fixtures: get_wallet_pack_history.sql, before the final ROLLBACK, with this table beside mv_pack_ev_latest's ──
-- CREATE TABLE public.mv_allday_pack_ev_corrected (dist_id text PRIMARY KEY, best_gross_ev numeric);
-- -- v47 (2026-12-29, Trevor: rip EV over the pack's low ask, as a Sealed column and sort).
-- INSERT INTO public.pack_purchases (collection_id, pack_nft_id, buyer_address, seller_address, sale_price, sealed_at, is_primary_drop, event_kind, pack_dist_id) VALUES
--   ('95f28a17-224a-4025-96ad-adf8a4c63bfd', 'R1', '0xv47w', '0xs', 5, '2026-12-01', false, 'secondary_sale', 'RD1'),
--   ('95f28a17-224a-4025-96ad-adf8a4c63bfd', 'R2', '0xv47w', '0xs', 5, '2026-12-02', false, 'secondary_sale', 'RD2'),
--   ('95f28a17-224a-4025-96ad-adf8a4c63bfd', 'R3', '0xv47w', '0xs', 5, '2026-12-03', false, 'secondary_sale', 'RD3'),
--   ('95f28a17-224a-4025-96ad-adf8a4c63bfd', 'R4', '0xv47w', '0xs', 5, '2026-12-04', false, 'secondary_sale', 'RD4'),
--   ('95f28a17-224a-4025-96ad-adf8a4c63bfd', 'R5', '0xv47w', '0xs', 5, '2026-12-05', false, 'secondary_sale', 'RD5'),
--   ('dee28451-5d62-409e-a1ad-a83f763ac070', 'R6', '0xv47w', '0xs', 5, '2026-12-06', false, 'secondary_sale', 'RD6'),
--   ('dee28451-5d62-409e-a1ad-a83f763ac070', 'R7', '0xv47w', '0xs', 5, '2026-12-07', false, 'secondary_sale', 'RD7');
-- INSERT INTO public.pack_ask_state VALUES
--   ('nba-top-shot', 'RD1', 10, true, '2026-12-29'),    -- 12 / 10 = 1.2
--   ('nba-top-shot', 'RD2', 200, true, '2026-12-29'),   -- 40 / 200 = 0.2 (its value is capped at 3 x 40; the ratio uses the ask)
--   ('nba-top-shot', 'RD3', 8, true, '2026-12-29'),     -- no EV: no ratio, though opened packs averaged 6 / 8
--   ('nba-top-shot', 'RD4', 1, false, '2026-12-29'),    -- not listed: no ratio, though EV / its old ask would be 50
--   ('nba-top-shot', 'RD5', 9, true, '2026-12-29'),     -- neither an EV nor opened packs: no ratio
--   ('nfl-all-day', 'RD6', 10, true, '2026-12-29'),     -- model 20, corrected 9 -> 0.9
--   ('nfl-all-day', 'RD7', 10, true, '2026-12-29');     -- no model row, corrected 3 -> 0.3
-- INSERT INTO public.mv_pack_ev_latest (collection_id, dist_id, pack_ev, snapshotted_at, gross_ev) VALUES
--   ('95f28a17-224a-4025-96ad-adf8a4c63bfd', 'RD1', 1, '2026-12-29', 12),
--   ('95f28a17-224a-4025-96ad-adf8a4c63bfd', 'RD2', 1, '2026-12-29', 40),
--   ('95f28a17-224a-4025-96ad-adf8a4c63bfd', 'RD4', 1, '2026-12-29', 50),
--   ('dee28451-5d62-409e-a1ad-a83f763ac070', 'RD6', 1, '2026-12-29', 20);
-- INSERT INTO public.mv_allday_pack_ev_corrected VALUES ('RD6', 9), ('RD7', 3), ('RD1', 999), ('RD2', 9999);  -- a Top Shot drop never reads All Day's table
-- INSERT INTO public.pack_observed_values VALUES ('95f28a17-224a-4025-96ad-adf8a4c63bfd', 'RD3', 20, 20, 6, now());
--
-- DO $$
-- DECLARE r jsonb; ids text;
-- BEGIN
--   r := public.get_wallet_pack_history('0xv47w', NULL, 'held', 50, 0, p_sort => 'ev_ask_desc');
--   SELECT string_agg(p->>'pack_nft_id', ',' ORDER BY o) INTO ids FROM jsonb_array_elements(r->'packs') WITH ORDINALITY x(p, o);
--   PERFORM _assert_eq(ids, 'R1,R6,R7,R2,R5,R4,R3', 'V47-1 highest first over the LIVE ask; no ratio (unlisted, or nothing to compare) sorts last');
--   PERFORM _assert_eq(r->'filters'->>'sort', 'ev_ask_desc', 'V47-2 ev_ask_desc is a known sort, not recent');
--   r := public.get_wallet_pack_history('0xv47w', NULL, 'held', 50, 0, p_sort => 'ev_ask_asc');
--   SELECT string_agg(p->>'pack_nft_id', ',' ORDER BY o) INTO ids FROM jsonb_array_elements(r->'packs') WITH ORDINALITY x(p, o);
--   PERFORM _assert_eq(ids, 'R2,R7,R6,R1,R5,R4,R3', 'V47-3 lowest first, unknowns still last');
--   PERFORM _assert_eq((SELECT p->>'pack_gross_ev_usd' FROM jsonb_array_elements(r->'packs') p WHERE p->>'pack_nft_id' = 'R6'), '9.00',
--     'V47-4 an All Day row shows the corrected EV its pack page shows');
--   PERFORM _assert_eq((SELECT p->>'pack_gross_ev_usd' FROM jsonb_array_elements(r->'packs') p WHERE p->>'pack_nft_id' = 'R1'), '12.00',
--     'V47-5 a Top Shot row keeps its own EV');
--   PERFORM _assert_eq((SELECT (p->>'value_usd') || ' ' || (p->>'value_basis') FROM jsonb_array_elements(r->'packs') p WHERE p->>'pack_nft_id' = 'R2'), '120.00 ask_capped',
--     'V47-6 the wallet value keeps its own rule');
--   RAISE NOTICE '✓ V47 rip EV over the floor ask';
-- END $$;
