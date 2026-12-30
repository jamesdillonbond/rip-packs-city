-- PREPARED 2026-12-29, NOT APPLIED. Waits for Trevor: the session's permission check stopped the apply (6:12 PM PT).
-- get_wallet_pack_history v47: sort sealed packs by rip EV over the floor ask (p_sort ev_ask_desc / ev_ask_asc), and an
-- All Day row's rip EV becomes the odds-corrected one its pack page shows. No wallet value moves.
-- The EV / ask COLUMN is live without it (lib/packs-wallet-view-format.ts packEvAsk).
--
-- TO TURN ON: (1) apply the statement below as audit_20261229_pack_history_ev_over_ask; it refuses any body but v46.
-- (2) Commit the resulting full body as that migration, copy it into supabase/tests/get_wallet_pack_history.sql with the
-- fixtures at the end of this file, repoint the drift guard. (3) Then add the two sorts to PACK_SORTS / packSortsFor /
-- packSortLabel and to PACK_HISTORY_SORTS (sealed tab only). Never the code first: v46 reads an unknown sort as "newest".
-- Proved on a scratch Postgres: green, and nine planted defects all caught.
-- anon-exec: unchanged, CREATE OR REPLACE of an existing function (service role only).
-- REVERT: CREATE OR REPLACE from 20261229181543.

-- audit_20261229_pack_history_ev_over_ask
-- In-place edits of the live v46 body, each asserted to match once; the result is checked by md5.
SET LOCAL lock_timeout = '3s';
DO $mig$
DECLARE
  d text := pg_get_functiondef('public.get_wallet_pack_history(text,text,text,integer,integer,text,text,text,text)'::regprocedure);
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
      CASE WHEN ev.gross_ev IS NOT NULL THEN COALESCE(adev.best_gross_ev, ev.gross_ev) END AS rip_ev_shown_usd,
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
           -- LIVE ask, never the capped one or a last sale; no published pool = what its opened packs averaged.
           COALESCE(dm.rip_ev_shown_usd, dm.opened_avg_usd) / NULLIF(dm.ask_usd, 0) AS ev_ask_ratio,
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
      CASE WHEN ev.gross_ev IS NOT NULL THEN COALESCE(adev.best_gross_ev, ev.gross_ev) END AS pack_gross_ev_usd,
$e$],
    [$e$     AND (ev.fmv_coverage_pct IS NULL OR ev.fmv_coverage_pct >= 25)
    LEFT JOIN public.pack_observed_values obs
      ON p.dist_id IS NOT NULL$e$, $e$     AND (ev.fmv_coverage_pct IS NULL OR ev.fmv_coverage_pct >= 25)
    LEFT JOIN public.mv_allday_pack_ev_corrected adev
      ON p.collection_id = v_ad AND adev.dist_id = p.dist_id
    LEFT JOIN public.pack_observed_values obs
      ON p.dist_id IS NOT NULL$e$]
  ];
  i int;
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.get_wallet_pack_history(text,text,text,integer,integer,text,text,text,text)'::regprocedure) <> 'c8e6568a656253b9ba3a30d9daa73b45' THEN
    RAISE EXCEPTION 'live body is not v46';
  END IF;
  FOR i IN 1 .. array_length(e, 1) LOOP
    IF (length(d) - length(replace(d, e[i][1], ''))) <> length(e[i][1]) THEN RAISE EXCEPTION 'edit % does not match exactly once', i; END IF;
    d := replace(d, e[i][1], e[i][2]);
  END LOOP;
  EXECUTE d;
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.get_wallet_pack_history(text,text,text,integer,integer,text,text,text,text)'::regprocedure) <> 'bde25f2cdc2d9b61c3189a41d50fc67a' THEN
    RAISE EXCEPTION 'result md5 differs from the committed body';
  END IF;
END $mig$;

-- ── Test fixtures (before the final ROLLBACK), with this table beside mv_pack_ev_latest's: ──
-- CREATE TABLE public.mv_allday_pack_ev_corrected (dist_id text PRIMARY KEY, best_gross_ev numeric);
-- -- v47 (2026-12-29, Trevor: rip EV over the pack's low ask, as a Sealed column and sort).
-- INSERT INTO public.pack_purchases (collection_id, pack_nft_id, buyer_address, seller_address, sale_price, sealed_at, is_primary_drop, event_kind, pack_dist_id) VALUES
--   ('95f28a17-224a-4025-96ad-adf8a4c63bfd', 'R1', '0xv47w', '0xs', 5, '2026-12-01', false, 'secondary_sale', 'RD1'),
--   ('95f28a17-224a-4025-96ad-adf8a4c63bfd', 'R2', '0xv47w', '0xs', 5, '2026-12-02', false, 'secondary_sale', 'RD2'),
--   ('95f28a17-224a-4025-96ad-adf8a4c63bfd', 'R3', '0xv47w', '0xs', 5, '2026-12-03', false, 'secondary_sale', 'RD3'),
--   ('95f28a17-224a-4025-96ad-adf8a4c63bfd', 'R4', '0xv47w', '0xs', 5, '2026-12-04', false, 'secondary_sale', 'RD4'),
--   ('95f28a17-224a-4025-96ad-adf8a4c63bfd', 'R5', '0xv47w', '0xs', 5, '2026-12-05', false, 'secondary_sale', 'RD5'),
--   ('dee28451-5d62-409e-a1ad-a83f763ac070', 'R6', '0xv47w', '0xs', 5, '2026-12-06', false, 'secondary_sale', 'RD6');
-- INSERT INTO public.pack_ask_state VALUES
--   ('nba-top-shot', 'RD1', 10, true, '2026-12-29'),    -- 12 / 10 = 1.2
--   ('nba-top-shot', 'RD2', 200, true, '2026-12-29'),   -- 40 / 200 = 0.2 (its value is capped at 3 x 40; the ratio uses the ask)
--   ('nba-top-shot', 'RD3', 8, true, '2026-12-29'),     -- no EV, opened average 6 / 8 = 0.75
--   ('nba-top-shot', 'RD4', 1, false, '2026-12-29'),    -- not listed: no ratio, though EV / its old ask would be 50
--   ('nba-top-shot', 'RD5', 9, true, '2026-12-29'),     -- neither an EV nor opened packs: no ratio
--   ('nfl-all-day', 'RD6', 10, true, '2026-12-29');     -- model 20, corrected 9 -> 0.9
-- INSERT INTO public.mv_pack_ev_latest (collection_id, dist_id, pack_ev, snapshotted_at, gross_ev) VALUES
--   ('95f28a17-224a-4025-96ad-adf8a4c63bfd', 'RD1', 1, '2026-12-29', 12),
--   ('95f28a17-224a-4025-96ad-adf8a4c63bfd', 'RD2', 1, '2026-12-29', 40),
--   ('95f28a17-224a-4025-96ad-adf8a4c63bfd', 'RD4', 1, '2026-12-29', 50),
--   ('dee28451-5d62-409e-a1ad-a83f763ac070', 'RD6', 1, '2026-12-29', 20);
-- INSERT INTO public.mv_allday_pack_ev_corrected VALUES ('RD6', 9), ('RD1', 999), ('RD2', 9999);  -- a Top Shot drop never reads All Day's table
-- INSERT INTO public.pack_observed_values VALUES ('95f28a17-224a-4025-96ad-adf8a4c63bfd', 'RD3', 20, 20, 6, now());
--
-- DO $$
-- DECLARE r jsonb; ids text;
-- BEGIN
--   r := public.get_wallet_pack_history('0xv47w', NULL, 'held', 50, 0, p_sort => 'ev_ask_desc');
--   SELECT string_agg(p->>'pack_nft_id', ',' ORDER BY o) INTO ids FROM jsonb_array_elements(r->'packs') WITH ORDINALITY x(p, o);
--   PERFORM _assert_eq(ids, 'R1,R6,R3,R2,R5,R4', 'V47-1 highest first over the LIVE ask; no ratio (unlisted, or nothing to compare) sorts last');
--   PERFORM _assert_eq(r->'filters'->>'sort', 'ev_ask_desc', 'V47-2 ev_ask_desc is a known sort, not recent');
--   r := public.get_wallet_pack_history('0xv47w', NULL, 'held', 50, 0, p_sort => 'ev_ask_asc');
--   SELECT string_agg(p->>'pack_nft_id', ',' ORDER BY o) INTO ids FROM jsonb_array_elements(r->'packs') WITH ORDINALITY x(p, o);
--   PERFORM _assert_eq(ids, 'R2,R3,R6,R1,R5,R4', 'V47-3 lowest first, unknowns still last');
--   PERFORM _assert_eq((SELECT p->>'pack_gross_ev_usd' FROM jsonb_array_elements(r->'packs') p WHERE p->>'pack_nft_id' = 'R6'), '9.00',
--     'V47-4 an All Day row shows the corrected EV its pack page shows');
--   PERFORM _assert_eq((SELECT p->>'pack_gross_ev_usd' FROM jsonb_array_elements(r->'packs') p WHERE p->>'pack_nft_id' = 'R1'), '12.00',
--     'V47-5 a Top Shot row keeps its own EV');
--   PERFORM _assert_eq((SELECT (p->>'value_usd') || ' ' || (p->>'value_basis') FROM jsonb_array_elements(r->'packs') p WHERE p->>'pack_nft_id' = 'R2'), '120.00 ask_capped',
--     'V47-6 the wallet value keeps its own rule');
--   RAISE NOTICE '✓ V47 rip EV over the floor ask';
-- END $$;
