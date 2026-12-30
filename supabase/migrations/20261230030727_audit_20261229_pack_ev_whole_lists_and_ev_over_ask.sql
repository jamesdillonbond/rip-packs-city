-- audit_20261229_pack_ev_whole_lists_and_ev_over_ask. Applied 2026-12-29 7:07 PM PT, on Trevor's yes.
-- Applied as in-place edits of the two live bodies, each checked by md5 before and after; this file is the resulting full
-- text, and prosrc equals it byte for byte.
--
-- 1. sync_topshot_pools_from_atlas: a list whose pages add up to the drop's own remaining total is WHOLE, so it may replace a
--    longer August pool. 262 drops whose editions had sold out since were refused every hour; 222 listed ones had no rip EV.
-- 2. get_wallet_pack_history v47: sort sealed packs by rip EV over the floor ask (ev_ask_desc / ev_ask_asc); an All Day row's
--    rip EV is the one its pack page shows. The wallet value rule is unchanged.
--
-- REVERT: CREATE OR REPLACE from 20261126013801 (sync) and 20261229181543 (history). Rewritten pools stay: they are the right ones.
SET LOCAL lock_timeout = '3s';

-- anon-exec: unchanged (sync_topshot_pools_from_atlas) — CREATE OR REPLACE of an existing fn; ACL preserved, read after applying: anon=false.
CREATE OR REPLACE FUNCTION public.sync_topshot_pools_from_atlas(p_limit integer DEFAULT 400)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET statement_timeout TO '110s'
AS $function$
DECLARE
  v_started  timestamptz := clock_timestamp();
  v_cid      constant uuid := '95f28a17-224a-4025-96ad-adf8a4c63bfd';
  v_cands    int := 0;
  v_filled   int := 0;
  v_upgraded int := 0;
  v_skipped  int := 0;
  v_rows     int := 0;
  v_zeroed   int := 0;
  v_err      text;
BEGIN
  BEGIN
    -- ONE statement (no temp tables): the write and the zeroing touch disjoint rows by construction
    WITH sub AS (
      -- parallel name -> subedition id (Rippled -> 4, Vortex -> 3, ...)
      SELECT lower(subedition_name) AS nm, min(subedition_id) AS sid
        FROM public.v_topshot_parallel_premiums
       WHERE subedition_name IS NOT NULL AND subedition_id IS NOT NULL
       GROUP BY 1
    ), pool AS (
      SELECT dist_id, count(*) FILTER (WHERE drop_weight > 0) AS n_live, bool_and(pool_source IN ('gql', 'gql_historical')) AS all_gql,
             bool_and(pool_source = 'atlas') AS all_atlas, max(last_refreshed_at) AS refreshed
        FROM public.pack_drop_pool WHERE collection_id = v_cid GROUP BY dist_id
    ), lp0 AS (
      SELECT dist_id, max(pass) AS p, max(fetched_at) AS f FROM public.topshot_atlas_dist_editions GROUP BY dist_id
    ), lp AS (
      -- 2026-11-16: an edition list is CURRENT, not only recently fetched, when a later summary
      -- carried that same reconciled pass forward (topshot_pack_supply_tick re-reads an unchanged
      -- drop's summary every 40 h without re-fetching its pages). 11 listed packs (WNBA Base Set
      -- R1/R5, Run It Back: Origins, Two Moment Common Pack, ...) had no pool because their pages
      -- were fetched > 7 days ago. The 7-day gate reads `fresh`; the 'refresh' test keeps `f`, so
      -- an unchanged Atlas pool is not rewritten every 40 h.
      SELECT lp0.dist_id, lp0.p, lp0.f,
             CASE WHEN t.editions_pass = lp0.p AND t.editions_done_at IS NOT NULL
                       AND t.edition_remaining_sum IS NOT DISTINCT FROM t.remaining_total
                  THEN greatest(lp0.f, t.summary_fetched_at) ELSE lp0.f END AS fresh,
             -- 2026-12-29: the pages add up to the drop's own remaining total, so this list is WHOLE
             coalesce(t.editions_pass = lp0.p AND t.editions_done_at IS NOT NULL
                      AND t.edition_remaining_sum = t.remaining_total, false) AS whole
        FROM lp0 LEFT JOIN public.topshot_atlas_dists t ON t.dist_id = lp0.dist_id
    ), cand AS (
      -- a catalogued dist with a fresh Atlas edition list and EITHER no pool at all and a live
      -- secondary ask or a first sighting in the last 7 days ('fill'), OR a pool written only by the GraphQL lane, dormant since
      -- 2026-08-28 and truncated at its 40-row page cap on 433 of 767 dists ('upgrade'), OR an
      -- Atlas pool whose edition list has been re-fetched since it was written ('refresh')
      SELECT lp.dist_id, lp.p,
             CASE WHEN pool.dist_id IS NULL THEN 'fill' WHEN pool.all_gql THEN 'upgrade' ELSE 'refresh' END AS kind,
             -- 2026-12-29: the size gate guards against a TRUNCATED list. A whole one that is shorter
             -- than an August pool is a drop whose editions sold out since: 262 pools (117 of one
             -- wallet's sealed packs) were refused every hour and had no rip EV.
             CASE WHEN pool.all_gql AND NOT lp.whole THEN pool.n_live ELSE 0 END AS prior_n
        FROM lp
        JOIN public.pack_distributions pd ON pd.collection_id = v_cid AND pd.dist_id = lp.dist_id
        LEFT JOIN pool ON pool.dist_id = lp.dist_id
       WHERE lp.fresh > now() - interval '7 days'
         AND ((pool.dist_id IS NULL
               AND (EXISTS (SELECT 1 FROM public.pack_ask_state pas
                             WHERE pas.collection_slug = 'nba-top-shot' AND pas.dist_id = lp.dist_id
                               AND pas.is_listed IS TRUE AND pas.lowest_ask > 0)
                    -- 2026-11-13: a NEW dist (on primary sale, nothing listed yet) fills too, so its
                    -- EV exists while it is on sale; topshot_atlas_seed_new_dists feeds its editions
                    OR pd.first_seen_at > now() - interval '7 days'))
              OR pool.all_gql
              OR (pool.all_atlas AND lp.f > pool.refreshed))
       ORDER BY (pool.dist_id IS NULL) DESC, coalesce(pool.all_atlas AND lp.f > pool.refreshed, false) DESC, coalesce(pool.all_gql, false) DESC, lp.f DESC, lp.dist_id
       LIMIT greatest(coalesce(p_limit, 400), 1)
    ), arows AS (
      -- the latest Atlas pass of each candidate, mapped to our editions (base, or base::<subedition>)
      SELECT c.dist_id, c.kind, c.prior_n, e.id AS edition_id, e.external_id AS ext,
             greatest(coalesce(a.remaining_count, 0), 0)::numeric AS rem,
             greatest(coalesce(a.original_count, 0), 0)::numeric AS orig
        FROM cand c
        JOIN public.topshot_atlas_dist_editions a ON a.dist_id = c.dist_id AND a.pass = c.p
        LEFT JOIN sub s ON s.nm = lower(a.parallel)
        LEFT JOIN public.editions e ON e.collection_id = v_cid
             AND e.external_id = CASE WHEN a.parallel = 'Standard' THEN a.set_id || ':' || a.play_id
                                      WHEN s.sid IS NOT NULL THEN a.set_id || ':' || a.play_id || '::' || s.sid END
    ), ok AS (
      -- gates: <= 5 % of the ORIGINAL pool unmapped, something left to draw, and at least as many
      -- editions as the pool it replaces still had DRAWABLE (weight > 0; Atlas lists only editions
      -- with remaining > 0, so a pool's drawn-out rows are not a shortfall). Anything else keeps
      -- what it has.
      SELECT dist_id, kind, sum(rem) FILTER (WHERE edition_id IS NOT NULL) AS rem_mapped
        FROM arows
       GROUP BY dist_id, kind, prior_n
      HAVING coalesce(sum(orig) FILTER (WHERE edition_id IS NULL), 0) <= 0.05 * nullif(sum(orig), 0)
         AND coalesce(sum(rem) FILTER (WHERE edition_id IS NOT NULL), 0) > 0
         AND count(DISTINCT edition_id) >= prior_n
    ), w AS (
      -- drop_weight = this edition's share of what is LEFT to draw (what a sealed pack holds
      -- today); orig_drop_weight = the original count, as the 07-17 Atlas writer stored it
      SELECT r.dist_id, r.edition_id, min(r.ext) AS ext, sum(r.rem) / o.rem_mapped AS wt, sum(r.orig) AS orig
        FROM arows r
        JOIN ok o ON o.dist_id = r.dist_id
       WHERE r.edition_id IS NOT NULL
       GROUP BY r.dist_id, r.edition_id, o.rem_mapped
    ), ins AS (
      INSERT INTO public.pack_drop_pool
             (collection_id, dist_id, edition_id, edition_flow_id, drop_weight, orig_drop_weight, slot_name, pool_source, last_refreshed_at)
      SELECT v_cid, w.dist_id, w.edition_id, w.ext, w.wt, w.orig, 'default', 'atlas', now() FROM w
      ON CONFLICT (collection_id, dist_id, edition_id, slot_name) DO UPDATE
         SET drop_weight = EXCLUDED.drop_weight,
             orig_drop_weight = EXCLUDED.orig_drop_weight,
             edition_flow_id = EXCLUDED.edition_flow_id,
             pool_source = 'atlas',
             last_refreshed_at = EXCLUDED.last_refreshed_at
      RETURNING 1
    ), upd AS (
      -- a re-written dist's rows that this pass of Atlas does not list are editions with nothing
      -- left to draw (Atlas lists only remaining > 0): they keep their row and their original
      -- count but carry no weight (never deleted; the dist is uniformly 'atlas' afterwards)
      UPDATE public.pack_drop_pool p
         SET drop_weight = 0, pool_source = 'atlas', last_refreshed_at = now()
        FROM ok o
       WHERE p.collection_id = v_cid AND p.dist_id = o.dist_id
         AND NOT EXISTS (SELECT 1 FROM w WHERE w.dist_id = p.dist_id AND w.edition_id = p.edition_id)
         AND (p.drop_weight <> 0 OR p.pool_source <> 'atlas')
      RETURNING 1
    )
    SELECT (SELECT count(*) FROM cand),
           (SELECT count(*) FROM ok WHERE kind = 'fill'),
           (SELECT count(*) FROM ok WHERE kind <> 'fill'),
           (SELECT count(*) FROM ins),
           (SELECT count(*) FROM upd)
      INTO v_cands, v_filled, v_upgraded, v_rows, v_zeroed;
    v_skipped := v_cands - v_filled - v_upgraded;
  EXCEPTION WHEN query_canceled OR OTHERS THEN
    v_err := left(SQLERRM, 300);
    v_filled := 0; v_upgraded := 0; v_rows := 0; v_zeroed := 0;
  END;

  PERFORM public.log_pipeline_run(
    'topshot-pool-from-atlas', v_started, v_cands, v_rows, v_skipped,
    v_err IS NULL, v_err, 'nba_top_shot', NULL, NULL,
    jsonb_build_object('candidates', v_cands, 'filled', v_filled, 'rewritten', v_upgraded, 'skipped', v_skipped,
                       'rows_written', v_rows, 'rows_zeroed', v_zeroed, 'via', 'pg_cron',
                       'duration_ms', (extract(epoch FROM clock_timestamp() - v_started) * 1000)::int));

  RETURN jsonb_build_object('ok', v_err IS NULL, 'candidates', v_cands, 'filled', v_filled, 'rewritten', v_upgraded,
                            'skipped', v_skipped, 'rows_written', v_rows, 'rows_zeroed', v_zeroed, 'error', v_err);
END
$function$;

-- anon-exec: unchanged (get_wallet_pack_history) — CREATE OR REPLACE of an existing fn; ACL preserved, read after applying: anon=false.
CREATE OR REPLACE FUNCTION public.get_wallet_pack_history(p_wallet text, p_collection_slug text DEFAULT NULL::text, p_status text DEFAULT NULL::text, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0, p_search text DEFAULT NULL::text, p_tier text DEFAULT NULL::text, p_outcome text DEFAULT NULL::text, p_sort text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '20s'
AS $function$
DECLARE
  v_wallet text := lower(coalesce(p_wallet, ''));
  v_safe_limit  int := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 200);
  v_safe_offset int := GREATEST(COALESCE(p_offset, 0), 0);
  -- v38 (2026-11-26, Trevor: "add more filters within the packs section within my binder" --
  -- search, sort, pack tier, winners / losers). All NULL = the v37 read, row for row.
  -- p_search: a substring of the pack name, LIKE wildcards escaped (a typed % or _ is literal).
  v_search text := NULLIF(replace(replace(replace(btrim(COALESCE(p_search, '')), '\', '\\'), '%', '\%'), '_', '\_'), '');
  -- p_tier: the pack's tier, case-folded (Top Shot writes rare, All Day writes PREMIUM).
  v_tier text := NULLIF(lower(btrim(COALESCE(p_tier, ''))), '');
  -- p_outcome: 'up' / 'down' against cost -- a sealed pack's value minus its cost, an
  -- opened or sold pack's realized P/L. A row with neither known is in neither, and (v39)
  -- neither is a pack that cost $0 (reward, out of a box).
  v_outcome text := CASE WHEN lower(p_outcome) IN ('up', 'down') THEN lower(p_outcome) END;
  -- p_sort: recent (default) | oldest | value_desc | value_asc | cost_desc | cost_asc |
  -- pl_desc | pl_asc | name | (v40) held_desc | held_asc -- an opened pack's pulls still in this
  -- wallet at their wallet FMV (held_fmv_usd's rule). An unknown value is recent. Unknown values sort last.
  -- (v47) ev_ask_desc | ev_ask_asc -- a sealed pack's rip EV over its floor ask (held_valued.ev_ask_ratio).
  v_sort text := CASE WHEN lower(p_sort) IN ('oldest', 'value_desc', 'value_asc', 'cost_desc', 'cost_asc',
                                            'pl_desc', 'pl_asc', 'name', 'held_desc', 'held_asc',
                                            'ev_ask_desc', 'ev_ask_asc')
                      THEN lower(p_sort) ELSE 'recent' END;
  v_ts uuid;
  v_ad uuid;
  v_gz uuid;
  v_pin uuid;
  v_total int;
  v_packs jsonb;
  -- v27 (2026-11-13): totals over EVERY row of the requested tab, not just the page
  v_tab jsonb;
  -- v27: which tab parts this read needs. Constants to the planner (one-time
  -- filters), so a Sold read never probes a pull list and an Opened read never
  -- prices a sealed pack.
  v_want_pulls boolean := p_status IS NULL OR p_status IN ('all', 'ripped');
  v_want_held  boolean := p_status IS NULL OR p_status IN ('all', 'held');
  -- v45: no search, tier or winners / losers filter: every row of the tab matches
  v_unfiltered boolean := v_search IS NULL AND v_tier IS NULL AND v_outcome IS NULL;
  v_sync jsonb;
  -- Start of this wallet's most recent CLEAN full walk
  -- (pack_wallet_sync.last_clean_sync_at). Every pack that walk returned was
  -- stamped checked_at = now() as it was collected, i.e. at or after this
  -- instant -- so a row still naming this wallet with an OLDER checked_at is a
  -- pack the walk no longer found here: one the wallet has parted with.
  -- NULL when no clean walk has ever finished (never synced, one in flight,
  -- errored, or the 60-page cap hit). The guards below then trust the index
  -- as-is, because suppressing on a PARTIAL walk would read every page it
  -- never reached as a mass departure -- the same defect pointing the other way.
  v_sync_floor timestamptz;
BEGIN
  IF v_wallet = '' THEN
    RETURN jsonb_build_object('error', 'wallet required');
  END IF;

  SELECT id INTO v_ts FROM public.collections WHERE slug = 'nba_top_shot';
  SELECT id INTO v_ad FROM public.collections WHERE slug = 'nfl_all_day';
  SELECT id INTO v_gz FROM public.collections WHERE slug = 'laliga_golazos';
  SELECT id INTO v_pin FROM public.collections WHERE slug = 'disney_pinnacle';

  SELECT jsonb_build_object('requested_at', s.requested_at, 'completed_at', s.completed_at,
                            'pages', s.pages, 'packs', s.packs, 'last_error', s.last_error,
                            'last_clean_sync_at', s.last_clean_sync_at),
         s.last_clean_sync_at
    INTO v_sync, v_sync_floor
    FROM public.pack_wallet_sync s WHERE s.wallet = v_wallet;

  WITH
  -- v44: the lowest listed Top Shot Moment, read once and only when a Trade Ticket pack is reached (it was five scans)
  ticket_min AS MATERIALIZED (
    SELECT min(l.price_usd) AS usd FROM public.ts_listings l WHERE l.price_usd > 0
  ),
  -- v44: the wallet's own pull lists, each read once by wallet (they sit together on disk) instead of once per pack
  own_values AS MATERIALIZED (
    SELECT v.* FROM public.pack_open_pull_values v WHERE v.opener_address = v_wallet
  ),
  own_boxes AS MATERIALIZED (
    SELECT DISTINCT ON (bx.collection_id, bx.pack_nft_id) bx.collection_id, bx.pack_nft_id, bx.box_pack_nft_id
    FROM public.pack_box_contents bx WHERE bx.opener_address = v_wallet
    ORDER BY bx.collection_id, bx.pack_nft_id, bx.box_pack_nft_id
  ),
  own_pulls AS MATERIALIZED (
    SELECT pp.collection_id, pp.pack_nft_id, pp.nft_id
    FROM public.pack_open_pulls pp WHERE v_want_pulls AND pp.opener_address = v_wallet
  ),
  own_bursts AS MATERIALIZED (
    SELECT rr.collection_id, rr.burst_id, rr.nft_ids
    FROM public.wallet_reconstructed_rips rr WHERE v_want_pulls AND rr.wallet = v_wallet
  ),
  buy_src AS (
    -- (1) on-chain, via pack-events-ingest: secondary ListingCompleted rows AND
    --     primary Withdraw/Mint rows (sale_price NULL on chain -> priced at retail below)
    SELECT pack_nft_id, collection_id, sale_price AS price, sale_currency AS currency,
           sealed_at AS at, seller_address AS counterparty, is_primary_drop, event_kind,
           pack_dist_id AS dist_id, 'onchain'::text AS src, 1 AS pri
    FROM public.pack_purchases WHERE buyer_address = v_wallet
    UNION ALL
    -- (2) Dapper marketplace history (Atlas walker). Buyer-side rows. USD.
    SELECT pack_nft_id, v_ts, sale_price_usd, 'USD', COALESCE(sold_at, block_time), storefront_address, false,
           'secondary_sale', dist_id, 'marketplace', 2
    FROM public.topshot_pack_sales_history WHERE buyer_address = v_wallet AND purchased
    UNION ALL
    SELECT pack_nft_id, v_ad, sale_price_usd, 'USD', COALESCE(sold_at, block_time), storefront_address, false,
           'secondary_sale', dist_id, 'marketplace', 2
    FROM public.allday_pack_sales_history WHERE buyer_address = v_wallet AND purchased
    UNION ALL
    -- 2026-09-26: Golazos marketplace history (same walker shape, same meaning).
    SELECT pack_nft_id, v_gz, sale_price_usd, 'USD', block_time, storefront_address, false,
           'secondary_sale', dist_id, 'marketplace', 2
    FROM public.golazos_pack_sales_history WHERE buyer_address = v_wallet AND purchased
  ),
  -- One buy per pack. The same purchase is often in BOTH sources with DIFFERENT
  -- timestamps: the marketplace row carries the sale moment, the on-chain row
  -- the settlement, which lands later by a median 4 h and a p90 of 9 DAYS
  -- (31,995 matched Top Shot pairs, Jun-Aug 2026). So rows within 30 days of
  -- the pack's latest buy row are ONE purchase: price/counterparty come from
  -- its latest row (on-chain on a tie), bought_at is the EARLIEST of them --
  -- otherwise a quick flip whose on-chain settlement post-dates the resale
  -- reads as "bought back" and renders HELD.
  buy_ranked AS (
    SELECT b.*, MAX(at) OVER (PARTITION BY collection_id, pack_nft_id) AS max_at
    FROM buy_src b
  ),
  latest_buys AS (
    SELECT DISTINCT ON (collection_id, pack_nft_id)
           pack_nft_id, collection_id, price AS buy_price, currency AS buy_currency,
           MIN(at) FILTER (WHERE at >= max_at - interval '30 days')
             OVER (PARTITION BY collection_id, pack_nft_id) AS bought_at,
           counterparty AS bought_from, is_primary_drop AS bought_primary,
           event_kind AS bought_event_kind, src AS buy_src
    FROM buy_ranked
    -- v43 (2026-12-21): a marketplace row's block_time is the LISTING's; sold_at (Atlas completedAt) is the sale's.
    -- Atlas stamps completion 2-10 s after the chain seals the same sale, so a marketplace row must be over a
    -- minute newer to outrank the on-chain one.
    ORDER BY collection_id, pack_nft_id, at - CASE WHEN pri = 2 THEN interval '1 minute' ELSE interval '0' END DESC, pri
  ),
  buy_dist AS (
    SELECT collection_id, pack_nft_id, MAX(dist_id) AS dist_id
    FROM buy_src WHERE dist_id IS NOT NULL GROUP BY 1, 2
  ),
  sell_src AS (
    -- (1) on-chain rows whose seller IS this wallet: rows the worker ingests
    --     after its Withdraw.from fix, plus the 68,889 historical rows the
    --     2026-09-18 backfill re-attributed from the marketplace tables.
    SELECT pack_nft_id, collection_id, sale_price AS price, sale_currency AS currency,
           sealed_at AS at, buyer_address AS counterparty, pack_dist_id AS dist_id,
           'onchain'::text AS src, 1 AS pri
    FROM public.pack_purchases WHERE seller_address = v_wallet
    UNION ALL
    -- (2) marketplace history: storefront_address is the SELLING wallet.
    SELECT pack_nft_id, v_ts, sale_price_usd, 'USD', COALESCE(sold_at, block_time), buyer_address, dist_id, 'marketplace', 2
    FROM public.topshot_pack_sales_history WHERE storefront_address = v_wallet AND purchased
    UNION ALL
    SELECT pack_nft_id, v_ad, sale_price_usd, 'USD', COALESCE(sold_at, block_time), buyer_address, dist_id, 'marketplace', 2
    FROM public.allday_pack_sales_history WHERE storefront_address = v_wallet AND purchased
    UNION ALL
    SELECT pack_nft_id, v_gz, sale_price_usd, 'USD', block_time, buyer_address, dist_id, 'marketplace', 2
    FROM public.golazos_pack_sales_history WHERE storefront_address = v_wallet AND purchased
  ),
  latest_sells AS (
    SELECT DISTINCT ON (collection_id, pack_nft_id)
           pack_nft_id, collection_id, price AS sell_price, currency AS sell_currency,
           at AS sold_at, counterparty AS sold_to, src AS sell_src
    FROM sell_src
    -- v43: same rule as latest_buys
    ORDER BY collection_id, pack_nft_id, at - CASE WHEN pri = 2 THEN interval '1 minute' ELSE interval '0' END DESC, pri
  ),
  sell_dist AS (
    SELECT collection_id, pack_nft_id, MAX(dist_id) AS dist_id
    FROM sell_src WHERE dist_id IS NOT NULL GROUP BY 1, 2
  ),
  wallet_rips AS (
    SELECT id, pack_nft_id, collection_id, sealed_at, moments_pulled, dist_id, pull_value_usd,
           'rip'::text AS rip_source, NULL::int AS rc_pulls, NULL::int AS rc_resolved, NULL::int AS rc_priced
    FROM public.pack_rips WHERE opener_address = v_wallet
    UNION ALL
    -- 2026-09-26: Golazos and Pinnacle opens live in their own tables (pack_rips
    -- holds neither -- 0 rows each), so the Opened tab never listed them.
    SELECT NULL::uuid, pack_nft_id, v_gz, opened_at, moments_pulled, dist_id, pull_value_usd,
           'rip', NULL, NULL, NULL
    FROM public.golazos_pack_opens WHERE opener_address = v_wallet
    UNION ALL
    SELECT NULL::uuid, pack_nft_id, v_pin, opened_at, moments_pulled, dist_id, pull_value_usd,
           'rip', NULL, NULL, NULL
    FROM public.pinnacle_pack_opens WHERE opener_address = v_wallet
    UNION ALL
    -- 2026-09-26 (v9): packs opened with NO pack NFT (custodial Top Shot packs),
    -- reconstructed from the wallet's pack-pull delivery bursts
    -- (wallet_reconstructed_rips). No pack NFT, no price paid on record; rip_source says so.
    -- v41 (2026-12-14, Trevor "Research online for the pack price ... full coverage"): the drop it most
    -- likely came from (wallet_reconstructed_rip_dists, match_wallet_reconstructed_rips), only when the
    -- drops that cost the same hold >= 70 % of the likelihood (backtest: 91.9 % priced right). Its title,
    -- retail / Trade Tickets / reward rules then apply as for any drop; dist_source = 'estimated' and
    -- buy_price_source = 'retail_estimated' say it is an estimate.
    SELECT NULL::uuid, rr.burst_id, rr.collection_id, rr.opened_at, rr.moments_pulled,
           CASE WHEN md.price_prob >= 0.7 THEN md.dist_id END, rr.pull_value_usd,
           'reconstructed', rr.moments_pulled, rr.n_resolved, rr.n_priced
    FROM public.wallet_reconstructed_rips rr
    LEFT JOIN public.wallet_reconstructed_rip_dists md
      ON md.wallet = rr.wallet AND md.collection_id = rr.collection_id AND md.burst_id = rr.burst_id
    WHERE rr.wallet = v_wallet
  ),
  -- (3) Dapper's index of what the wallet HOLDS or OPENED (pack_nft_identity,
  --     filled by the pack-nft-identity lane's wallet sync): the packs our
  --     buy/rip tables never saw -- reward packs, boxes and drops from before
  --     on-chain coverage. Ranked below every sale and rip we hold.
  index_holds AS (
    SELECT pack_nft_id, collection_id, acquired_at AS at,  -- 2026-09-24: never the CHECK time (see header)
           CASE WHEN status = 'Opened'
                     -- 2026-10-19: a Top Shot 'Revealed' pack WAS opened -- its contents were delivered (see header)
                     OR (status = 'Revealed' AND collection_id = v_ts) THEN 'idx_open' ELSE 'idx_hold' END AS role
    FROM public.pack_nft_identity
    WHERE owner_address = v_wallet
      AND (status IN ('Sealed', 'Opened') OR (status = 'Revealed' AND collection_id = v_ts))
      -- ... and this wallet's own last clean walk still found it here. Without
      -- this arm a pack that LEFT keeps owner_address = this wallet for ever --
      -- pack_nft_identity_queue only ever enqueues a pack carrying a purchase or
      -- a rip row, so an OPENED pack that leaves is re-checked through its new
      -- owner's purchase while a SEALED one that leaves by transfer has no
      -- re-check path at all -- and the reader publishes it to the user as an
      -- unopened pack they still own. Measured 2026-09-20 across the 27 saved
      -- wallets: 23 such rows on 5 wallets, and 23 of 23 were Sealed.
      AND (v_sync_floor IS NULL OR checked_at >= v_sync_floor)
  ),
  events AS (
    SELECT collection_id, pack_nft_id, bought_at AS event_at, 'buy'::text AS role FROM latest_buys
    UNION ALL
    SELECT collection_id, pack_nft_id, sold_at, 'sell' FROM latest_sells
    UNION ALL
    SELECT collection_id, pack_nft_id, sealed_at, 'rip' FROM wallet_rips
    UNION ALL
    SELECT collection_id, pack_nft_id, at, role FROM index_holds
  ),
  dedup AS (
    SELECT collection_id, pack_nft_id,
      MAX(event_at)              AS latest_event_at,
      MIN(event_at)              AS first_event_at,
      bool_or(role = 'buy')      AS has_buy,
      bool_or(role = 'sell')     AS has_sell,
      bool_or(role = 'rip')      AS has_rip,
      bool_or(role = 'idx_hold') AS has_idx_hold,
      bool_or(role = 'idx_open') AS has_idx_open
    FROM events GROUP BY 1, 2
  ),
  resolved AS (
    SELECT
      d.*,
      c.slug AS collection_slug, c.name AS collection_name,
      lb.buy_price, lb.buy_currency, lb.bought_at, lb.bought_from, lb.bought_primary,
      lb.bought_event_kind, lb.buy_src,
      ls.sell_price, ls.sell_currency, ls.sold_at, ls.sold_to, ls.sell_src,
      wr.id AS rip_id, wr.sealed_at AS ripped_at,
      -- 2026-09-26: what the pack yielded, from Dapper's own list of its moments
      -- (pack_open_pull_values, the wallet-pack-pulls lane) first; the rip
      -- record's value only where that list has not been priced. Both are
      -- current FMV, whole-pack, NULL -- never 0 -- when any pull is unpriced.
      COALESCE(wr.moments_pulled, pov.n_pulls) AS moments_pulled,
      COALESCE(pov.pull_value_usd, wr.pull_value_usd) AS pull_value_usd,
      CASE WHEN pov.pull_value_usd IS NOT NULL THEN 'dapper_pulls'
           WHEN wr.pull_value_usd IS NOT NULL AND wr.rip_source = 'reconstructed' THEN 'delivery_burst'
           WHEN wr.pull_value_usd IS NOT NULL THEN 'rip_record'
      END AS pull_value_source,
      COALESCE(pov.n_pulls,    wr.rc_pulls)    AS pulls_total,
      COALESCE(pov.n_resolved, wr.rc_resolved) AS pulls_identified,
      COALESCE(pov.n_priced,   wr.rc_priced)   AS pulls_priced,
      -- v18: how many of the pack's pulls are named by inference (id neighbours)
      pov.n_inferred                           AS pulls_inferred,
      wr.rip_source,
      -- Dapper's own index of the pack (pack_nft_identity, filled by the
      -- pack-nft-identity lane): current owner + Sealed/Opened, as of checked_at.
      -- TRUE when the index still names this wallet but the wallet's last clean
      -- walk did not return the pack: it has left. NULL when we cannot tell --
      -- no identity row, or no clean walk to measure against -- so every arm
      -- below reads it through coalesce(..., false) and never lets "unknown"
      -- decide anything.
      CASE WHEN pi.pack_nft_id IS NULL OR v_sync_floor IS NULL THEN NULL
           ELSE (pi.owner_address = v_wallet AND pi.checked_at < v_sync_floor)
      END AS index_departed,
      -- Once it has left, the index's owner_address is a name we KNOW to be
      -- wrong, so this says unknown rather than repeating it back.
      CASE WHEN v_sync_floor IS NOT NULL AND pi.owner_address = v_wallet
                AND pi.checked_at < v_sync_floor THEN NULL
           -- 2026-11-06: the index naming the pack's OWN primary distributor
           -- after that distributor delivered it here is a stale read (#218,
           -- frozen sealed-pack index), not a holder: 13 of 13 such packs on
           -- one wallet were on chain in the wallet. Unknown, never "left".
           WHEN lb.bought_primary IS TRUE AND lb.bought_from IS NOT NULL
                AND pi.owner_address = lb.bought_from THEN NULL
           ELSE pi.owner_address
      END AS current_owner,
      pi.status        AS identity_status,
      pi.checked_at    AS identity_checked_at,
      pi.acquired_at   AS identity_acquired_at,
      -- distribution: rip > the wallet's own rows > any marketplace row > the index
      COALESCE(wr.dist_id, bd.dist_id, sd.dist_id, hx.dist_id, NULLIF(pi.dist_id, '0')) AS dist_id,
      CASE
        WHEN wr.dist_id IS NOT NULL AND wr.rip_source = 'reconstructed' THEN 'estimated'
        WHEN wr.dist_id IS NOT NULL THEN 'rip'
        WHEN bd.dist_id IS NOT NULL OR sd.dist_id IS NOT NULL THEN 'own_row'
        WHEN hx.dist_id IS NOT NULL THEN 'peer_sale'
        WHEN NULLIF(pi.dist_id, '0') IS NOT NULL THEN 'dapper_index'
        ELSE NULL
      END AS dist_source,
      -- 2026-10-10 (v21, #187): the BOX this wallet opened that yielded this pack, or NULL.
      -- Such a pack was never bought: its cost is part of the box's price.
      bxp.box_pack_nft_id AS from_box
    FROM dedup d
    JOIN public.collections c ON c.id = d.collection_id
    LEFT JOIN latest_buys  lb ON lb.collection_id = d.collection_id AND lb.pack_nft_id = d.pack_nft_id
    LEFT JOIN latest_sells ls ON ls.collection_id = d.collection_id AND ls.pack_nft_id = d.pack_nft_id
    LEFT JOIN wallet_rips  wr ON wr.collection_id = d.collection_id AND wr.pack_nft_id = d.pack_nft_id
    LEFT JOIN buy_dist     bd ON bd.collection_id = d.collection_id AND bd.pack_nft_id = d.pack_nft_id
    LEFT JOIN sell_dist    sd ON sd.collection_id = d.collection_id AND sd.pack_nft_id = d.pack_nft_id
    -- v44 (2026-12-22): a reconstructed open has no pack NFT ('burst:…'), so no per-pack table can hold it: a NULL key
    -- ends each of these index probes before it reads a block (2,776 of 4,337 rows on Trevor's wallet).
    LEFT JOIN own_boxes bxp ON bxp.collection_id = d.collection_id AND bxp.pack_nft_id = d.pack_nft_id
    -- v46: a 'held' read drops every pack whose status the wallet's own rows already settle (opened, sold, flipped)
    -- unless it came out of a box, so those packs are not looked up in the index or in the marketplace history.
    CROSS JOIN LATERAL (SELECT NOT (p_status IS NOT DISTINCT FROM 'held' AND bxp.pack_nft_id IS NULL
      AND (d.has_rip OR (d.has_sell AND (NOT d.has_buy OR COALESCE(ls.sold_at >= lb.bought_at, false))))) AS look) nd
    LEFT JOIN public.pack_nft_identity pi ON pi.collection_id = d.collection_id AND pi.pack_nft_id = CASE WHEN nd.look AND wr.rip_source IS DISTINCT FROM 'reconstructed' THEN d.pack_nft_id END
    LEFT JOIN own_values pov ON pov.collection_id = d.collection_id AND pov.pack_nft_id = d.pack_nft_id
    LEFT JOIN LATERAL (
      SELECT h.dist_id FROM public.topshot_pack_sales_history h
      WHERE nd.look AND d.collection_id = v_ts AND wr.rip_source IS DISTINCT FROM 'reconstructed'
        AND wr.dist_id IS NULL AND bd.dist_id IS NULL AND sd.dist_id IS NULL
        AND h.pack_nft_id = d.pack_nft_id AND h.dist_id IS NOT NULL
      UNION ALL
      SELECT h.dist_id FROM public.allday_pack_sales_history h
      WHERE nd.look AND d.collection_id = v_ad
        AND wr.dist_id IS NULL AND bd.dist_id IS NULL AND sd.dist_id IS NULL
        AND h.pack_nft_id = d.pack_nft_id AND h.dist_id IS NOT NULL
      UNION ALL
      SELECT h.dist_id FROM public.golazos_pack_sales_history h
      WHERE nd.look AND d.collection_id = v_gz
        AND wr.dist_id IS NULL AND bd.dist_id IS NULL AND sd.dist_id IS NULL
        AND h.pack_nft_id = d.pack_nft_id AND h.dist_id IS NOT NULL
      LIMIT 1
    ) hx ON true
  ),
  -- 2026-10-11: status is decided by resolved's columns alone, so it is computed
  -- HERE and the rows a status filter will drop never reach enriched's per-row
  -- pricing / inference laterals (a 'held' read of a 38k-row wallet holding 0
  -- packs cost ~3.6 s, all of it enrichment). A pack out of a box is always kept:
  -- box_realized sums its sale / pull value into the box's row.
  pre_status AS (
    SELECT *,
      CASE
        WHEN has_rip                                            THEN 'ripped'
        WHEN has_sell AND has_buy AND sold_at >= bought_at      THEN 'flipped'
        WHEN has_sell AND NOT has_buy                           THEN 'sold'
        -- bought, never sold or opened by this wallet, and Dapper's index says a
        -- DIFFERENT wallet holds it now: it left by transfer, or by a sale the
        -- marketplace walker has not reached. Never HELD.
        -- ... or the index no longer places it here at all. Same outcome, we
        -- just cannot name who holds it now -- and this arm is the only one that
        -- can catch it, because a stale row still says the owner IS us, which
        -- made the test above pass it straight through to HELD.
        WHEN has_buy AND ((current_owner IS NOT NULL AND current_owner <> v_wallet)
                          OR coalesce(index_departed, false))
                                                                THEN 'transferred'
        -- bought, and Dapper's index -- confirmed by this wallet's own clean walk
        -- (has_idx_open carries that floor) -- says THIS wallet opened it, with no
        -- rip row of ours: a box opening, or an open the rip lanes never saw.
        -- Opened, never HELD (2026-10-10: 22 WNBA boxes on one wallet, ~90 packs
        -- across 8 of 33 saved wallets, read held while the index said Opened).
        WHEN has_buy AND has_idx_open                           THEN 'ripped'
        WHEN has_buy                                            THEN 'held'
        -- the index alone: opened by this wallet (no rip row of ours) or held
        WHEN has_idx_open                                       THEN 'ripped'
        WHEN has_idx_hold                                       THEN 'held'
        ELSE 'other'
      END AS status
    FROM resolved
  ),
  tab_rows AS MATERIALIZED (
    SELECT r.* FROM pre_status r
    WHERE r.from_box IS NOT NULL
       OR p_status IS NULL
       OR p_status = 'all'
       OR (p_status = 'sold_any' AND r.status IN ('flipped', 'sold'))
       OR r.status = p_status
  ),
  -- v44 (2026-12-22): everything that is a fact about the DROP (title, tier, retail, ticket price, reward type,
  -- start) is worked out once per drop, not once per pack: the metadata is stored out of line, so every pack
  -- re-read it several times. `reconstructed` is part of the key because v42's researched price is for those only.
  -- A pack with no drop finds no row here: no price, not a reward.
  dist_info AS MATERIALIZED (
    SELECT r.collection_id, r.dist_id, (r.rip_source IS NOT DISTINCT FROM 'reconstructed') AS reconstructed,
           pd.title, pd.image_url, pd.metadata->>'tier' AS tier, pd.total_sealed, pd.total_opened,
           rt.retail_usd, rt.ticket_usd, rt.is_reward, rt.is_box_extra, ds.drop_start
    FROM (SELECT DISTINCT t.collection_id, t.dist_id,
                 CASE WHEN t.rip_source = 'reconstructed' THEN t.rip_source END AS rip_source
          FROM tab_rows t WHERE t.dist_id IS NOT NULL) r
    LEFT JOIN public.pack_distributions pd
      ON pd.dist_id = r.dist_id AND pd.collection_id = r.collection_id
    -- 2026-09-26: retail in DOLLARS. Top Shot's pack_distributions.metadata
    -- carries some prices in UFix64 units (x1e8: 109 dists, 371 primary buys
    -- read as tens of millions of dollars); pack_retail_usd() normalises by the
    -- estate's rule (>= 1,000,000 -> /1e8). All Day keeps its drop price in
    -- allday_pack_supply.pack_price, where 0 is "not known", never "free".
    LEFT JOIN public.allday_pack_supply aps
      ON aps.dist_id = CASE WHEN r.collection_id = v_ad THEN r.dist_id END
    -- v34 (2026-11-24, Trevor "make sure there are no gaps anywhere in this pack information"):
    -- Dapper's own drop record (atlas_pack_market: retail, start, REWARD type) for the drops
    -- pack_distributions / allday_pack_supply carry no price or type for (1,055 Top Shot dists
    -- had no retail, e.g. every Nov-2026 Rookie Debut / Overtime / Tip-Off drop).
    LEFT JOIN public.atlas_pack_market apm
      ON apm.dist_id = r.dist_id
     AND apm.product = CASE r.collection_id WHEN v_ts THEN 'nba' WHEN v_ad THEN 'nfl'
                            WHEN v_gz THEN 'laliga' WHEN v_pin THEN 'disney' END
    -- v42 (2026-12-14): a price RPC researched for a Top Shot drop Dapper's records carry none for
    -- (topshot_dist_retail_research: online sources, or every priced sibling of the same series agreeing).
    -- Read ONLY for a reconstructed open's estimated drop, whose cost is already labelled an estimate.
    LEFT JOIN public.topshot_dist_retail_research rr
      ON r.rip_source = 'reconstructed' AND r.collection_id = v_ts AND rr.dist_id = r.dist_id
    -- 2026-09-26 (v12): an All Day distribution Dapper types REWARD cost the
    -- wallet nothing -- $0, a known price. A price of 0 on any other type stays
    -- unknown (internal holds like "Jan 29 hold" carry 0 too).
    CROSS JOIN LATERAL (
      SELECT CASE WHEN r.collection_id = v_ad AND pd.metadata->>'type' = 'REWARD' THEN 0::numeric
                  WHEN r.collection_id = v_ad THEN COALESCE(NULLIF(aps.pack_price, 0), NULLIF(apm.retail_usd, 0))
                  -- v34: Atlas's retail where the distribution record has none (never for a Trade Ticket pack)
                  ELSE COALESCE(public.pack_retail_usd(pd.metadata->>'retail_price_usd', pd.title),
                                CASE WHEN coalesce(pd.title, apm.title, '') !~* 'trade ticket'
                                     THEN NULLIF(apm.retail_usd, 0) END,
                                -- v42: the researched price, last
                                rr.retail_usd) END AS retail_usd,
             -- v30: a Top Shot Trade Ticket pack's price is its ticket count (retail_price_usd,
             -- UFix64-normalised) x the lowest listed Top Shot moment -- Trevor's ticket value.
             -- The min is uncorrelated (one InitPlan, run only when a ticket pack is reached).
             CASE WHEN r.collection_id = v_ts AND pd.title ILIKE '%trade ticket%'
                  THEN round(public.pack_retail_usd(pd.metadata->>'retail_price_usd')
                             * (SELECT tm.usd FROM ticket_min tm), 2)
             END AS ticket_usd,
             coalesce((r.collection_id = v_ts
                      AND pd.title !~* 'trade ticket'
                      -- v32: any title naming a Reward (Crafting / Trade-In / Set / Challenge / My Top Fan /
                      -- Rookie Revelation / Squad Goals ... Reward: 643 dists the v30 list missed), a
                      -- Chaser pack or an Earnable pack, besides the v30 names. A Fast Break Booster /
                      -- Roster Booster is SOLD (Top Shot store, $5-$10), so it is never a reward.
                      -- v32: no retail guard -- a reward pack with a non-zero drop retail is still $0 unless
                      -- bought on the secondary market (Trevor 6:56 PM PT; withdraws 20261115032000's guard).
                      AND pd.title ~* '(fast break|\mreward|chaser|earnable|leaderboard|snapshot|favorite team snap)'
                      AND pd.title !~* 'booster')
                      -- v34: Top Shot airdrops / redemptions / giveaways, and any drop Dapper types REWARD
                      OR (r.collection_id = v_ts
                          AND coalesce(pd.title, apm.title, '') !~* '(trade ticket|booster)'
                          AND (coalesce(pd.title, apm.title, '') ~* '(airdrop|redemption|giveaway|weighted draw|player''s choice|quest prize|daily prizing)'
                               OR apm.dist_type = 'REWARD'
                               -- v42: a drop the research found to be a reward ($0)
                               OR rr.is_reward))
                      -- v34: All Day -- a drop with no price that Dapper types REWARD (either record), whose
                      -- title names a reward / bonus / challenge / airdrop / Playbook / free / makeup / claim /
                      -- promo / gift pack, or that Atlas lists at $0 retail from 2024 on (Atlas's $0 is wrong
                      -- for 14 paid 2022 drops, never after). A drop with a known price is never a reward.
                      OR (r.collection_id = v_ad
                          AND coalesce(aps.pack_price, 0) = 0
                          AND coalesce(pd.title, apm.title, '') !~* 'trade-in'
                          AND (pd.metadata->>'type' = 'REWARD' OR apm.dist_type = 'REWARD'
                               OR coalesce(pd.title, apm.title, '') ~* '(reward|bonus|challenge|airdrop|playbook|\mfree\M|makeup|giveaway|claim|promo|gift)'
                               OR (apm.retail_usd = 0 AND apm.start_time >= timestamptz '2024-01-01')))
                      -- v34: Golazos / Pinnacle -- no price anywhere and a reward / giveaway / fandom title or REWARD type
                      OR (r.collection_id IN (v_gz, v_pin)
                          AND coalesce(public.pack_retail_usd(pd.metadata->>'retail_price_usd'), 0) = 0
                          AND coalesce(apm.retail_usd, 0) = 0
                          AND (apm.dist_type = 'REWARD'
                               OR coalesce(pd.title, apm.title, '') ~* '(reward|bonus|challenge|airdrop|\mfree\M|giveaway|fandom|farewell|anniversary|promo|gift)')),
                      false) AS is_reward,
             -- v34: a box topper came with a box -- no price of its own, whether or not we hold the box's opening
             coalesce(pd.title, apm.title, '') ~* 'box topper' AS is_box_extra
    ) rt
    -- 2026-09-26 (v12): an All Day drop's start from Dapper's own distribution
    -- record (allday_drop_windows) where pack_distributions carries none -- 151
    -- of 3,228 All Day distributions had start_time.
    LEFT JOIN public.allday_drop_windows adw
      ON adw.dist_id = CASE WHEN r.collection_id = v_ad THEN r.dist_id END
    CROSS JOIN LATERAL (
      SELECT COALESCE(
               CASE WHEN pg_input_is_valid(pd.metadata->>'start_time', 'timestamptz')
                    THEN (pd.metadata->>'start_time')::timestamptz END,
               adw.start_time,
               -- v34: Atlas's start (it carries placeholder 2122 dates on some Golazos drops)
               CASE WHEN apm.start_time < now() + interval '1 year' THEN apm.start_time END) AS drop_start
    ) ds
  ),
  enriched AS (
    SELECT
      r.*,
      COALESCE(di.title, CASE WHEN r.rip_source = 'reconstructed'
                              THEN r.collection_name || ' pack (no pack NFT, reconstructed)' END) AS pack_name,
      di.image_url          AS pack_image,
      di.tier               AS pack_tier,
      di.total_sealed       AS dist_total_sealed,
      di.total_opened       AS dist_total_opened,
      rt.retail_usd,
      mt.minted_at AS minted_to_wallet_at,
      am.minted_at AS primary_minted_at,
      -- what the wallet PAID: on-chain/marketplace price for a secondary buy,
      -- the distribution's retail price for a primary drop, NULL when unknown.
      -- 2026-09-26 (v10): ... and, for a pack with NO buy row that can only have
      -- come from Dapper, the drop's retail price, labelled 'retail_inferred'.
      -- v30 (2026-11-14, Trevor): a pack's cost lives HERE, never on the moments it yields
      -- (pack_pull moment rows carry $0). A Trade Ticket pack with no buy row is priced at
      -- tickets x the lowest listed Top Shot moment (rt.ticket_usd); a reward pack (Fast Break,
      -- challenge / quest / leaderboard / set-completion / chaser rewards) with no buy row is $0.
      -- v32 (2026-11-14, Trevor 6:56 PM PT): "Reward packs should count as $0 cost unless they were
      -- purchased off secondary market" -- a reward pack Dapper DELIVERED (a primary drop row, no
      -- price on chain) is $0 too, never its retail; only a secondary buy keeps the price paid.
      CASE WHEN r.bought_primary AND rt.is_reward THEN 0::numeric
           WHEN r.bought_primary THEN COALESCE(rt.retail_usd, rt.ticket_usd)
           -- v34: a pack out of a box carries $0 of its own -- its cost is the box's (pulls rule, 2026-11-14)
           WHEN NOT r.has_buy AND (r.from_box IS NOT NULL OR rt.is_box_extra) THEN 0::numeric
           WHEN NOT r.has_buy AND r.from_box IS NULL AND rt.ticket_usd IS NOT NULL THEN rt.ticket_usd
           WHEN NOT r.has_buy AND r.from_box IS NULL AND rt.is_reward THEN 0::numeric
           -- v41: a reconstructed open with an estimated drop is priced at that drop's retail
           WHEN NOT r.has_buy AND r.rip_source = 'reconstructed' AND r.dist_id IS NOT NULL THEN rt.retail_usd
           WHEN NOT r.has_buy AND inf.inferable THEN rt.retail_usd
           ELSE r.buy_price END AS buy_usd,
      CASE
        -- v21 (#187): out of a box this wallet opened -- no price of its own (the box carries it)
        WHEN NOT r.has_buy AND (r.from_box IS NOT NULL OR rt.is_box_extra) THEN 'box'
        WHEN NOT r.has_buy AND rt.ticket_usd IS NOT NULL THEN 'trade_tickets'
        WHEN NOT r.has_buy AND rt.is_reward THEN 'reward'
        WHEN NOT r.has_buy AND r.rip_source = 'reconstructed' AND r.dist_id IS NOT NULL
             AND rt.retail_usd IS NOT NULL THEN 'retail_estimated'
        WHEN NOT r.has_buy AND inf.inferable AND rt.retail_usd IS NOT NULL THEN 'retail_inferred'
        WHEN NOT r.has_buy THEN NULL
        WHEN r.bought_primary AND rt.is_reward THEN 'reward'
        WHEN r.bought_primary AND rt.retail_usd IS NOT NULL THEN 'retail'
        WHEN r.bought_primary AND rt.ticket_usd IS NOT NULL THEN 'trade_tickets'
        WHEN r.bought_primary THEN NULL
        WHEN r.buy_price IS NULL THEN NULL
        ELSE r.buy_src
      END AS buy_price_source
    FROM tab_rows r
    LEFT JOIN dist_info di
      ON di.collection_id = r.collection_id AND di.dist_id = r.dist_id
     AND di.reconstructed = (r.rip_source IS NOT DISTINCT FROM 'reconstructed')
    CROSS JOIN LATERAL (
      SELECT di.retail_usd, di.ticket_usd,
             coalesce(di.is_reward, false) AS is_reward, coalesce(di.is_box_extra, false) AS is_box_extra
    ) rt
    CROSS JOIN LATERAL (SELECT di.drop_start) ds
    -- A pack with no buy row we hold is priced at its drop's retail ONLY when it
    -- was acquired inside that drop's sale window -- from 1 day before the
    -- drop's start_time to 30 days after (the acquisition is Dapper's index
    -- date, else bounded by when the wallet sold or opened it) -- and our
    -- marketplace history covers that window (every Top Shot PackNFT; an All
    -- Day drop that started on/after 2022-12-16). An old drop acquired long
    -- after its sale (All Day Series 1 packs received in 2023-25 with no sale
    -- on record: rewards, not retail) stays NULL, as does any drop with no
    -- start_time. A transfer inside the window would read the same. Never a
    -- reconstructed rip (no distribution).
    -- 2026-09-26 (v11): ... OR Dapper MINTED the pack into this wallet at the
    -- instant its index says the wallet acquired it (pack_nft_mints, read from
    -- Flow's PackNFT.Minted). A pack minted in never passed through a
    -- marketplace, so it came from Dapper however long after its drop: a
    -- custodial pack turned into an NFT (215 of 0xbd94...'s, one PDS mint on
    -- 2026-04-24) or a drop bought and minted in. Top Shot only -- its reward
    -- packs carry a retail of 0, so a reward reads "$0 (reward)"; All Day's
    -- supply price does not mark a reward, and a reward priced as a purchase is
    -- the Series 1 defect this window exists to prevent.
    -- 2026-09-28 (v15): the index's acquisition date is THIS wallet's only
    -- while the index names this wallet (current owner, or the owner it named
    -- before the pack departed). A pack the wallet SOLD carries its buyer's
    -- date -- never a fact about this wallet's acquisition.
    CROSS JOIN LATERAL (
      SELECT CASE WHEN r.current_owner = v_wallet OR coalesce(r.index_departed, false)
                  THEN r.identity_acquired_at END AS at
    ) wa
    LEFT JOIN LATERAL (
      SELECT m.minted_at FROM public.pack_nft_mints m
       WHERE m.collection_id = r.collection_id
         AND m.pack_nft_id = CASE WHEN r.collection_id = v_ts AND wa.at IS NOT NULL THEN r.pack_nft_id END
         AND abs(extract(epoch FROM m.minted_at - wa.at)) <= 2
    ) mt ON true
    -- 2026-09-28 (v15): an All Day pack's mint in Dapper's index
    -- (pack_index_mints) dates a pack the wallet has SOLD, which otherwise had
    -- only "no later than the sale" -- when no one else sold it on the
    -- marketplace between the mint and this wallet's sale / open
    -- (allday_pack_primary_minted_at). Mint-on-demand drops mint AT the
    -- purchase (100/100 = the on-chain primary sale), but some drops are
    -- PRE-MINTED days before they open, so the wallet's own index date wins
    -- where we have one (v16): minted inside the window -> acquired inside it
    -- on 4,868 of 4,913 saved-wallet packs (99.1%); 830 pre-minted packs were
    -- acquired inside a window their mint precedes.
    LEFT JOIN LATERAL (
      SELECT public.allday_pack_primary_minted_at(r.pack_nft_id, v_wallet, LEAST(r.sold_at, r.ripped_at)) AS minted_at
       WHERE r.collection_id = v_ad AND NOT r.has_buy AND r.rip_source IS DISTINCT FROM 'reconstructed'
    ) am ON true
    CROSS JOIN LATERAL (
      SELECT coalesce(r.dist_id IS NOT NULL
              AND r.rip_source IS DISTINCT FROM 'reconstructed'
              -- v21 (#187): a pack a box yielded was not bought at its own retail. A topper or
              -- premium pack (retail 0, never sold alone) read "buy $0" and its whole sale as P/L.
              AND r.from_box IS NULL
              AND ((ds.drop_start IS NOT NULL
                    AND (r.collection_id = v_ts
                         OR (r.collection_id = v_ad AND ds.drop_start >= timestamptz '2022-12-16')
                         -- v36 (2026-11-25): Disney Pinnacle packs have no secondary market at all (0 of 164
                         -- drops ever listed or bought on Atlas), so one acquired inside its drop window came
                         -- from Dapper at retail; Golazos once our marketplace history covers the drop (2022-10-26).
                         -- Before v36 neither collection was ever inferable: every Pinnacle pack read no cost.
                         OR r.collection_id = v_pin
                         OR (r.collection_id = v_gz AND ds.drop_start >= timestamptz '2022-10-26'))
                    -- v17: the mint only when it lies INSIDE the window. A mint
                    -- before the window (a pre-minted drop) says nothing about
                    -- when the wallet got it, so the sale / open bound decides,
                    -- as it did before v15.
                    AND COALESCE(wa.at,
                                 CASE WHEN am.minted_at BETWEEN ds.drop_start - interval '1 day'
                                                            AND ds.drop_start + interval '30 days'
                                      THEN am.minted_at END,
                                 LEAST(r.sold_at, r.ripped_at))
                          BETWEEN ds.drop_start - interval '1 day' AND ds.drop_start + interval '30 days')
                   OR mt.minted_at IS NOT NULL), false) AS inferable
    ) inf
  ),
  classified AS (
    SELECT * FROM enriched
  ),
  -- v22 (2026-10-10, #187 residue): a BOX this wallet opened yields packs, not moments, so its
  -- own pull value is NULL and it had no P/L. Its realized value is what its packs became:
  -- each sold (its sale) or opened (its pull value). Only when EVERY pack it yielded is one of
  -- those -- counted against pack_box_contents, so a pack with no row here (a sale not yet
  -- ingested, a transfer) or one still sealed leaves the box's P/L NULL, never a partial sum.
  box_realized AS (
    SELECT c.collection_id, c.from_box,
           count(*) FILTER (WHERE (c.status = 'sold' AND c.sell_price IS NOT NULL)
                               OR (c.status = 'ripped' AND c.pull_value_usd IS NOT NULL)) AS n_realized,
           sum(CASE WHEN c.status = 'sold' THEN c.sell_price
                    WHEN c.status = 'ripped' THEN c.pull_value_usd END) AS realized_usd
    FROM classified c
    WHERE c.from_box IS NOT NULL
    GROUP BY 1, 2
  ),
  box_yield AS (
    SELECT bx.collection_id, bx.box_pack_nft_id, count(*) AS n_inner
    FROM public.pack_box_contents bx
    WHERE bx.opener_address = v_wallet
    GROUP BY 1, 2
  ),
  with_pl AS (
    SELECT cl.*,
      CASE
        WHEN status = 'ripped' AND by_.n_inner > 0 AND br.n_realized = by_.n_inner AND buy_usd IS NOT NULL
                                                                                 THEN br.realized_usd - buy_usd
        WHEN status = 'ripped'  AND pull_value_usd IS NOT NULL AND buy_usd IS NOT NULL
                                AND buy_price_source IS DISTINCT FROM 'box'        THEN pull_value_usd - buy_usd
        WHEN status = 'flipped' AND sell_price     IS NOT NULL AND buy_usd IS NOT NULL THEN sell_price     - buy_usd
        -- 2026-09-26: a pack sold with no buy row, priced at its drop's retail
        WHEN status = 'sold'    AND sell_price     IS NOT NULL AND buy_usd IS NOT NULL
                                AND buy_price_source IN ('retail_inferred', 'trade_tickets', 'reward')
                                                                                   THEN sell_price     - buy_usd
        ELSE NULL
      END AS realized_pl_usd,
      -- v22: what the packs this box yielded became (sold + opened), and how many of them
      -- have, beside how many it yielded -- the box's P/L stands only when they are equal
      br.realized_usd AS box_realized_usd,
      COALESCE(br.n_realized, 0)::int AS box_packs_realized
    FROM classified cl
    LEFT JOIN box_realized br ON br.collection_id = cl.collection_id AND br.from_box = cl.pack_nft_id
    LEFT JOIN box_yield by_ ON by_.collection_id = cl.collection_id AND by_.box_pack_nft_id = cl.pack_nft_id
  ),
  filtered AS (
    SELECT * FROM with_pl
    WHERE (p_collection_slug IS NULL OR collection_slug = p_collection_slug)
      AND (
        p_status IS NULL
        OR p_status = 'all'
        -- virtual status: every "no longer sealed in this wallet, sold on"
        -- outcome, regardless of whether a matching buy was attributable
        OR (p_status = 'sold_any' AND status IN ('flipped', 'sold'))
        OR status = p_status
      )
  ),
  -- v27 (2026-11-13, Trevor: "packs under my binder should show their own wallet FMV
  -- for what's still held"): every moment an OPENED pack yielded, from every pull list
  -- we keep -- Dapper's per-pack list (this opener only), All Day's open record,
  -- Golazos', Top Shot's rip-linked acquisitions, the reconstructed delivery bursts --
  -- joined from this tab's own ripped rows only, so a held / sold read pays nothing.
  pull_list AS (
    SELECT f.collection_id, f.pack_nft_id, pp.nft_id
    FROM filtered f
    JOIN own_pulls pp ON pp.collection_id = f.collection_id AND pp.pack_nft_id = f.pack_nft_id
    WHERE v_want_pulls AND f.status = 'ripped'
    UNION
    SELECT f.collection_id, f.pack_nft_id, a.moment_nft_id
    FROM filtered f
    JOIN public.allday_pack_pull a ON a.pack_nft_id = f.pack_nft_id
    WHERE v_want_pulls AND f.status = 'ripped' AND f.collection_id = v_ad
    UNION
    SELECT f.collection_id, f.pack_nft_id, g.nft_id
    FROM filtered f
    JOIN public.golazos_pack_open_pulls g ON g.pack_nft_id = f.pack_nft_id
    WHERE v_want_pulls AND f.status = 'ripped' AND f.collection_id = v_gz
    UNION
    SELECT f.collection_id, f.pack_nft_id, ma.nft_id
    FROM filtered f
    JOIN public.moment_acquisitions ma ON ma.source_pack_rip_id = f.rip_id AND ma.wallet = v_wallet
    WHERE v_want_pulls AND f.status = 'ripped' AND f.rip_id IS NOT NULL
    UNION
    SELECT f.collection_id, f.pack_nft_id, x.nft_id
    FROM filtered f
    JOIN own_bursts rr ON rr.collection_id = f.collection_id AND rr.burst_id = f.pack_nft_id
    CROSS JOIN LATERAL unnest(rr.nft_ids) AS x(nft_id)
    WHERE v_want_pulls AND f.status = 'ripped' AND f.rip_source = 'reconstructed'
  ),
  -- ... and which of them this wallet STILL holds, at the wallet's own FMV
  -- (wallet_moments_cache, the binder's value). A moment id is unique only within
  -- a collection (#142), so the join carries collection_id. Unpriced held pulls
  -- are counted, never summed as $0.
  -- MATERIALIZED: computed once. Inlined, the planner re-ran it per joined row (measured
  -- 2026-11-13 on a 422-pack wallet: +750 ms on a Unopened read, +73 ms materialized).
  -- v44 (2026-12-22): the wallet's rows for those moments are read in ONE pass over its (wallet, collection, moment)
  -- index, the ids handed over as a sorted array per collection, instead of one descent per pull (45,155 -> 8,277
  -- blocks on a 4,337-pack wallet).
  held_moments AS MATERIALIZED (
    SELECT w.collection_id, w.moment_id, w.fmv_usd
    FROM (SELECT pl.collection_id, array_agg(DISTINCT pl.nft_id) AS ids FROM pull_list pl GROUP BY 1) k
    JOIN public.wallet_moments_cache w
      ON w.wallet_address = v_wallet AND w.collection_id = k.collection_id AND w.moment_id = ANY (k.ids)
  ),
  held_pulls AS MATERIALIZED (
    SELECT pl.collection_id, pl.pack_nft_id,
           count(*)::int           AS pulls_listed,
           count(w.moment_id)::int AS pulls_held,
           count(w.fmv_usd)::int   AS pulls_held_priced,
           sum(w.fmv_usd)          AS held_fmv_sum
    FROM pull_list pl
    -- FULL, not LEFT, on purpose: every held_moments row came from pull_list, so the rows are the same, and a FULL
    -- join cannot run as a nested loop. The planner guesses 1 row here and, as a LEFT join, compared every pull with
    -- every held moment (12 s).
    FULL JOIN held_moments w ON w.collection_id = pl.collection_id AND w.moment_id = pl.nft_id
    GROUP BY 1, 2
  ),
  -- v27: a SEALED pack's value, one rule for the row and the tab total: the live floor
  -- ask, else the drop's last secondary sale, else its rip EV, else what its opened
  -- packs averaged (>= 5) -- the basis always named, NULL when none is known.
  held_dists AS (
    SELECT DISTINCT f.collection_id, f.collection_slug, f.dist_id
    FROM filtered f WHERE v_want_held AND f.status = 'held' AND f.dist_id IS NOT NULL
  ),
  dist_market AS MATERIALIZED (
    SELECT hd.collection_id, hd.dist_id,
      CASE WHEN pas.is_listed THEN pas.lowest_ask END AS ask_usd,
      -- v28 (2026-11-13): when the ask was last CONFIRMED. upsert_pack_ask_state skips an
      -- unchanged listed row (the WAL guard), so its last_checked_at is when the ask last
      -- CHANGED; every complete 5-min walk that still lists it confirms it, and stamps
      -- pack_ask_snapshot_state.last_ok_at. An unlisted row keeps its own stamp.
      CASE WHEN pas.is_listed THEN GREATEST(pas.last_checked_at, ss.last_ok_at)
           ELSE pas.last_checked_at END AS ask_checked_at,
      ev.gross_ev         AS rip_ev_usd,
      -- v47 (2026-12-29): the rip EV the row SHOWS. All Day's is the odds-corrected one its pack page and
      -- the packs board show, where there is one; the value rule below keeps rip_ev_usd.
      COALESCE(adev.best_gross_ev, ev.gross_ev) AS rip_ev_shown_usd,
      obs.avg_value_usd   AS opened_avg_usd,
      lsale.sale_price    AS last_sale_usd,
      -- v34: used ONLY when the drop has no last sale, rip EV or opened average of ours: Dapper's
      -- own last purchase (Atlas, can be years old), then what 1-4 opened packs yielded
      CASE WHEN lsale.sale_price IS NULL AND ev.gross_ev IS NULL AND obs.avg_value_usd IS NULL
           THEN NULLIF(apm2.last_purchase_usd, 0) END AS atlas_last_usd,
      CASE WHEN lsale.sale_price IS NULL AND ev.gross_ev IS NULL AND obs.avg_value_usd IS NULL
           THEN obs_few.avg_value_usd END AS opened_few_usd
    FROM held_dists hd
    LEFT JOIN public.pack_ask_state pas
      ON pas.dist_id = hd.dist_id AND pas.collection_slug = replace(hd.collection_slug, '_', '-')
    LEFT JOIN public.pack_ask_snapshot_state ss ON ss.collection_slug = pas.collection_slug
    LEFT JOIN public.mv_pack_ev_latest ev
      ON ev.dist_id = hd.dist_id AND ev.collection_id = hd.collection_id
     AND NOT (ev.gross_ev = 0 AND ev.edition_count = 0)
     AND (ev.fmv_coverage_pct IS NULL OR ev.fmv_coverage_pct >= 25)
    LEFT JOIN public.mv_allday_pack_ev_corrected adev
      ON hd.collection_id = v_ad AND adev.dist_id = hd.dist_id
    LEFT JOIN public.pack_observed_values obs
      ON obs.dist_id = hd.dist_id AND obs.collection_id = hd.collection_id AND obs.n_valued >= 5
    LEFT JOIN public.pack_observed_values obs_few
      ON obs_few.dist_id = hd.dist_id AND obs_few.collection_id = hd.collection_id
     AND obs_few.n_valued BETWEEN 1 AND 4
    LEFT JOIN public.atlas_pack_market apm2
      ON apm2.dist_id = hd.dist_id
     AND apm2.product = CASE hd.collection_id WHEN v_ts THEN 'nba' WHEN v_ad THEN 'nfl'
                             WHEN v_gz THEN 'laliga' WHEN v_pin THEN 'disney' END
    LEFT JOIN LATERAL (
      SELECT pp.sale_price FROM public.pack_purchases pp
      WHERE pp.pack_dist_id = hd.dist_id AND pp.collection_id = hd.collection_id
        AND pp.event_kind = 'secondary_sale' AND pp.sale_price IS NOT NULL
      ORDER BY pp.sealed_at DESC LIMIT 1
    ) lsale ON true
  ),
  held_valued AS (
    -- v35 (2026-11-24): a pack out of a box carries $0 of its own (v34), but that is not a cost
    -- basis -- the box's price is -- so it never enters the unrealized gain (packUnrealizedUsd agrees).
    SELECT f.collection_id, f.pack_nft_id,
           CASE WHEN f.buy_price_source = 'box' THEN NULL ELSE f.buy_usd END AS buy_usd, dm.ask_checked_at,
           -- v29: each basis on its own, for wallet_held_pack_value's separate sums
           dm.ask_usd, dm.last_sale_usd, dm.rip_ev_usd, dm.opened_avg_usd,
           -- v47 (2026-12-29, Trevor: "a metric that should show on the table in sealed packs"): what is
           -- inside over what the pack costs right now. Above 1 = worth more ripped than its floor ask. The
           -- LIVE ask, never the capped one or a last sale; no EV = NULL, never what opened packs averaged.
           dm.rip_ev_shown_usd / NULLIF(dm.ask_usd, 0) AS ev_ask_ratio,
      -- v33 (2026-11-21, Trevor "Cap by references"): an ask counts only up to 3x the
      -- drop's best reference (last sale / rip EV / opened average). A pack listed with
      -- NO reference is listed, not valued -- a $1,000,000 ask on a one-of-one reward
      -- pack nobody ever bought (almost certainly the holder's own listing) read as
      -- $1.14M of one wallet's sealed packs against ~$15k of last sales.
      CASE WHEN dm.ask_usd IS NOT NULL AND ref.ref_usd IS NOT NULL
           THEN LEAST(dm.ask_usd, 3 * ref.ref_usd) END AS capped_ask_usd,
      (dm.ask_usd IS NOT NULL AND ref.ref_usd IS NULL) AS ask_unreferenced,
      CASE WHEN dm.ask_usd IS NOT NULL
           THEN CASE WHEN ref.ref_usd IS NOT NULL THEN LEAST(dm.ask_usd, 3 * ref.ref_usd) END
           ELSE COALESCE(dm.last_sale_usd, dm.rip_ev_usd, dm.opened_avg_usd, dm.atlas_last_usd, dm.opened_few_usd) END AS value_usd,
      CASE WHEN dm.ask_usd IS NOT NULL AND ref.ref_usd IS NOT NULL
             THEN CASE WHEN dm.ask_usd > 3 * ref.ref_usd THEN 'ask_capped' ELSE 'ask' END
           WHEN dm.ask_usd IS NOT NULL        THEN NULL
           WHEN dm.last_sale_usd IS NOT NULL  THEN 'last_sale'
           WHEN dm.rip_ev_usd IS NOT NULL     THEN 'rip_ev'
           WHEN dm.opened_avg_usd IS NOT NULL THEN 'opened_avg'
           WHEN dm.atlas_last_usd IS NOT NULL THEN 'atlas_last_sale'
           WHEN dm.opened_few_usd IS NOT NULL THEN 'opened_few'
      END AS value_basis
    FROM filtered f
    LEFT JOIN dist_market dm ON dm.collection_id = f.collection_id AND dm.dist_id = f.dist_id
    CROSS JOIN LATERAL (SELECT COALESCE(GREATEST(dm.last_sale_usd, dm.rip_ev_usd, dm.opened_avg_usd),
                                 GREATEST(dm.atlas_last_usd, dm.opened_few_usd)) AS ref_usd) ref
    WHERE v_want_held AND f.status = 'held'
  ),
  -- v38: the binder's filters, over the tab's rows. Each row carries the value and gain
  -- the binder shows for its tab (sealed: value / value - cost under held_valued's rule;
  -- opened: pull value / P&L; sold: sale price / P&L), so a sort or a winners / losers
  -- filter means what the row on screen says. n_rn is the row's place in the chosen order;
  -- the page and the aggregate both read it, so they cannot disagree.
  narrowed AS (
    SELECT f.*,
      CASE WHEN f.status = 'held'   THEN hv.value_usd
           WHEN f.status = 'ripped' THEN f.pull_value_usd
           WHEN f.status IN ('flipped', 'sold') THEN f.sell_price END AS n_sort_value,
      CASE WHEN f.status = 'held' THEN hv.value_usd - hv.buy_usd ELSE f.realized_pl_usd END AS n_sort_pl,
      -- v40 (2026-11-26, Trevor: "Keep going" -- sort Opened by what you still hold): the row's
      -- held_fmv_usd, under the same rule (NULL unless every held pull is priced; 0 = none held)
      CASE WHEN hp.pulls_held IS NOT NULL AND hp.pulls_held_priced = hp.pulls_held
           THEN COALESCE(hp.held_fmv_sum, 0) END AS n_sort_held,
      hv.ev_ask_ratio AS n_sort_ev_ask
    FROM filtered f
    LEFT JOIN held_valued hv ON hv.collection_id = f.collection_id AND hv.pack_nft_id = f.pack_nft_id
    LEFT JOIN held_pulls hp ON hp.collection_id = f.collection_id AND hp.pack_nft_id = f.pack_nft_id
    WHERE (v_search IS NULL OR f.pack_name ILIKE '%' || v_search || '%')
      AND (v_tier IS NULL OR lower(f.pack_tier) = v_tier)
  ),
  matched AS MATERIALIZED (
    SELECT n.*,
      row_number() OVER (ORDER BY
        CASE WHEN v_sort = 'value_desc' THEN n.n_sort_value END DESC NULLS LAST,
        CASE WHEN v_sort = 'value_asc'  THEN n.n_sort_value END ASC  NULLS LAST,
        CASE WHEN v_sort = 'cost_desc'  THEN n.buy_usd      END DESC NULLS LAST,
        CASE WHEN v_sort = 'cost_asc'   THEN n.buy_usd      END ASC  NULLS LAST,
        CASE WHEN v_sort = 'pl_desc'    THEN n.n_sort_pl    END DESC NULLS LAST,
        CASE WHEN v_sort = 'pl_asc'     THEN n.n_sort_pl    END ASC  NULLS LAST,
        CASE WHEN v_sort = 'held_desc'  THEN n.n_sort_held  END DESC NULLS LAST,
        CASE WHEN v_sort = 'held_asc'   THEN n.n_sort_held  END ASC  NULLS LAST,
        CASE WHEN v_sort = 'ev_ask_desc' THEN n.n_sort_ev_ask END DESC NULLS LAST,
        CASE WHEN v_sort = 'ev_ask_asc'  THEN n.n_sort_ev_ask END ASC  NULLS LAST,
        CASE WHEN v_sort = 'name'       THEN lower(n.pack_name) END ASC NULLS LAST,
        CASE WHEN v_sort = 'oldest'     THEN n.latest_event_at END ASC NULLS LAST,
        n.latest_event_at DESC NULLS LAST, n.collection_id, n.pack_nft_id) AS n_rn
    FROM narrowed n
    -- v39 (2026-11-26, Trevor: "Yes do that"): winners / losers are packs PAID for. A $0 cost (a
    -- reward pack, a pack out of a box) is a known cost but not a purchase, so any value read as a
    -- gain and reward packs were most of the winners. They still list, sort and total; they are in
    -- neither winners nor losers.
    WHERE v_outcome IS NULL
       OR (v_outcome = 'up'   AND n.buy_usd > 0 AND n.n_sort_pl > 0)
       OR (v_outcome = 'down' AND n.buy_usd > 0 AND n.n_sort_pl < 0)
  ),
  -- v38: the tab's metrics follow the filters -- the same held / pull rows, cut to the matched packs.
  -- v45 (2026-12-22): with no filter on, matched IS the tab, so there is nothing to cut; with one on, a hashed IN. The
  -- EXISTS it replaces compared every sealed pack with every matched row (3,276 x 5,143: 12 s of CPU on one wallet).
  held_valued_m AS (
    SELECT hv.* FROM held_valued hv
    WHERE v_unfiltered OR (hv.collection_id, hv.pack_nft_id) IN (SELECT m.collection_id, m.pack_nft_id FROM matched m)
  ),
  held_pulls_m AS (
    SELECT hp.* FROM held_pulls hp
    WHERE v_unfiltered OR (hp.collection_id, hp.pack_nft_id) IN (SELECT m.collection_id, m.pack_nft_id FROM matched m)
  ),
  -- v27: the tab's own metrics over EVERY row of the filter (the page is 25). Every
  -- sum is paired with how many rows it covers; an unknown never counts as 0.
  tab_totals AS (
    SELECT jsonb_build_object(
      -- v38: the tab before the binder's filters, and its tiers (case-folded, with counts) for the tier chips
      'tab_packs',         (SELECT count(*) FROM filtered),
      'tiers',             (SELECT COALESCE(jsonb_object_agg(t.tier, t.n), '{}'::jsonb)
                              FROM (SELECT lower(pack_tier) AS tier, count(*) AS n FROM filtered
                                     WHERE pack_tier IS NOT NULL AND btrim(pack_tier) <> '' GROUP BY 1) t),
      'packs',             (SELECT count(*) FROM matched),
      'cost_usd',          (SELECT round(sum(buy_usd)::numeric, 2) FROM matched),
      'cost_known',        (SELECT count(buy_usd) FROM matched),
      'realized_pl_usd',   (SELECT round(sum(realized_pl_usd)::numeric, 2) FROM matched),
      'realized_pl_known', (SELECT count(realized_pl_usd) FROM matched),
      -- Unopened
      'held_packs',        (SELECT count(*) FROM held_valued_m),
      'held_value_usd',    (SELECT round(sum(value_usd)::numeric, 2) FROM held_valued_m),
      'held_valued',       (SELECT count(value_usd) FROM held_valued_m),
      'held_valued_by_ask', (SELECT count(*) FROM held_valued_m WHERE value_basis IN ('ask', 'ask_capped')),
      'held_ask_oldest_checked_at', (SELECT min(ask_checked_at) FROM held_valued_m WHERE value_basis IN ('ask', 'ask_capped')),
      'held_unrealized_usd', (SELECT round(sum(value_usd - buy_usd)::numeric, 2) FROM held_valued_m
                              WHERE value_usd IS NOT NULL AND buy_usd IS NOT NULL),
      'held_unrealized_n',   (SELECT count(*) FROM held_valued_m WHERE value_usd IS NOT NULL AND buy_usd IS NOT NULL),
      -- v29 (2026-11-13): each basis summed apart, over EVERY held row -- what
      -- wallet_held_pack_value used to rebuild by re-running this function once per
      -- 200-row page. Per-row rounding first, as the page rows carry them.
      'held_listed',         (SELECT count(ask_usd) FROM held_valued_m),
      'held_floor_ask_usd',  (SELECT round(COALESCE(sum(round(ask_usd::numeric, 2)), 0), 2) FROM held_valued_m),
      -- v33: the same asks, each capped at 3x its drop's best reference; listed packs
      -- with no reference are counted apart and add nothing.
      'held_capped_ask_n',   (SELECT count(capped_ask_usd) FROM held_valued_m),
      'held_capped_ask_usd', (SELECT round(COALESCE(sum(round(capped_ask_usd::numeric, 2)), 0), 2) FROM held_valued_m),
      'held_ask_capped_n',   (SELECT count(*) FROM held_valued_m WHERE value_basis = 'ask_capped'),
      'held_ask_unreferenced_n', (SELECT count(*) FROM held_valued_m WHERE ask_unreferenced),
      -- v37 (2026-11-25, Trevor: "show Unopened Packs totals here, with it counting into that
      -- collection's total fmv"): the same held counts and capped asks, per collection_id, so the
      -- dashboard's wallet tiles can carry each collection's own sealed packs.
      'held_by_collection', (SELECT COALESCE(jsonb_object_agg(g.collection_id::text, jsonb_build_object(
                                 'packs', g.n, 'capped_ask_n', g.cn, 'capped_ask_usd', g.cu)), '{}'::jsonb)
                               FROM (SELECT collection_id, count(*) AS n, count(capped_ask_usd) AS cn,
                                            round(COALESCE(sum(round(capped_ask_usd::numeric, 2)), 0), 2) AS cu
                                       FROM held_valued_m GROUP BY collection_id) g),
      'held_last_sale_n',    (SELECT count(last_sale_usd) FROM held_valued_m),
      'held_last_sale_usd',  (SELECT round(COALESCE(sum(round(last_sale_usd::numeric, 2)), 0), 2) FROM held_valued_m),
      'held_rip_ev_n',       (SELECT count(rip_ev_usd) FROM held_valued_m),
      'held_rip_ev_usd',     (SELECT round(COALESCE(sum(round(rip_ev_usd::numeric, 2)), 0), 2) FROM held_valued_m),
      'held_opened_avg_n',   (SELECT count(*) FROM held_valued_m WHERE rip_ev_usd IS NULL AND opened_avg_usd IS NOT NULL),
      'held_opened_avg_usd', (SELECT round(COALESCE(sum(opened_avg_usd) FILTER (WHERE rip_ev_usd IS NULL), 0), 2) FROM held_valued_m),
      -- Opened
      'opened_packs',      (SELECT count(*) FROM matched WHERE status = 'ripped'),
      'pull_value_usd',    (SELECT round(sum(pull_value_usd)::numeric, 2) FROM matched WHERE status = 'ripped'),
      'pull_valued',       (SELECT count(pull_value_usd) FROM matched WHERE status = 'ripped'),
      'opened_with_pull_list', (SELECT count(*) FROM held_pulls_m),
      'pulls_listed',      (SELECT COALESCE(sum(pulls_listed), 0) FROM held_pulls_m),
      'pulls_held',        (SELECT COALESCE(sum(pulls_held), 0) FROM held_pulls_m),
      'pulls_held_priced', (SELECT COALESCE(sum(pulls_held_priced), 0) FROM held_pulls_m),
      'held_fmv_usd',      (SELECT round(COALESCE(sum(held_fmv_sum), 0)::numeric, 2) FROM held_pulls_m),
      -- Sold
      'sold_packs',        (SELECT count(*) FROM matched WHERE status IN ('flipped', 'sold')),
      'proceeds_usd',      (SELECT round(sum(sell_price)::numeric, 2) FROM matched WHERE status IN ('flipped', 'sold')),
      'proceeds_known',    (SELECT count(sell_price) FROM matched WHERE status IN ('flipped', 'sold'))
    ) AS t
  ),
  page AS (
    SELECT * FROM matched
    WHERE n_rn > v_safe_offset AND n_rn <= v_safe_offset + v_safe_limit
  ),
  -- market context, PAGE rows only: current floor ask, latest EV snapshot, last
  -- recorded secondary sale of the same distribution. All NULL when unknown.
  page_market AS (
    SELECT
      p.*,
      CASE WHEN pas.is_listed THEN pas.lowest_ask END AS lowest_ask_usd,
      -- v28: last CONFIRMED, not last changed (see dist_market)
      CASE WHEN pas.is_listed THEN GREATEST(pas.last_checked_at, pss.last_ok_at)
           ELSE pas.last_checked_at END               AS ask_checked_at,
      ev.pack_ev                                      AS pack_ev_usd,
      -- 2026-09-26 (v13): the pack's CONTENTS value -- what ripping it is
      -- expected to yield. pack_ev is that minus the drop price (net), which
      -- the row labelled "EV" (Anthology Quick Rip: contents $2.33 read "EV
      -- -$6.67"). A holder compares this with the floor ask: rip or sell.
      -- v47: All Day's odds-corrected EV where there is one, as its pack page shows (see dist_market)
      COALESCE(adev.best_gross_ev, ev.gross_ev) AS pack_gross_ev_usd,
      -- 2026-09-26 (v14): where the drop has no published pool to model, what
      -- its opened packs actually yielded -- the mean current value of >= 5
      -- valued opens (pack_observed_values), with the count behind it.
      obs.avg_value_usd                               AS pack_opened_avg_usd,
      obs.n_valued                                    AS pack_opened_n,
      -- 2026-09-29 (v19): a BOX yields packs, not moments -- how many
      (SELECT count(*) FROM public.pack_box_contents bx
        WHERE bx.collection_id = p.collection_id AND bx.box_pack_nft_id = p.pack_nft_id
          AND bx.opener_address = v_wallet)::int     AS box_packs,
      ev.snapshotted_at                               AS ev_snapshotted_at,
      lsale.sale_price                                AS last_sale_usd,
      lsale.sealed_at                                 AS last_sale_at,
      -- v27: what this opened pack yielded that the wallet still holds, at its FMV
      hp.pulls_listed, hp.pulls_held, hp.pulls_held_priced, hp.held_fmv_sum,
      -- v27: a sealed pack's value under held_valued's rule (same row, same basis)
      hv.value_usd, hv.value_basis
    FROM page p
    LEFT JOIN held_pulls hp ON hp.collection_id = p.collection_id AND hp.pack_nft_id = p.pack_nft_id
    LEFT JOIN held_valued hv ON hv.collection_id = p.collection_id AND hv.pack_nft_id = p.pack_nft_id
    LEFT JOIN public.pack_ask_state pas
      ON p.dist_id IS NOT NULL
     AND pas.dist_id = p.dist_id
     AND pas.collection_slug = replace(p.collection_slug, '_', '-')
    LEFT JOIN public.pack_ask_snapshot_state pss ON pss.collection_slug = pas.collection_slug
    LEFT JOIN public.mv_pack_ev_latest ev
      ON p.dist_id IS NOT NULL
     AND ev.dist_id = p.dist_id AND ev.collection_id = p.collection_id
     -- 2026-09-24: mirror pack_table_rows' publish gates — the MV's sentinel
     -- (gross_ev = 0 AND edition_count = 0) is "could not price", not "$0".
     AND NOT (ev.gross_ev = 0 AND ev.edition_count = 0)
     AND (ev.fmv_coverage_pct IS NULL OR ev.fmv_coverage_pct >= 25)
    LEFT JOIN public.mv_allday_pack_ev_corrected adev
      ON p.collection_id = v_ad AND adev.dist_id = p.dist_id
    LEFT JOIN public.pack_observed_values obs
      ON p.dist_id IS NOT NULL
     AND obs.dist_id = p.dist_id AND obs.collection_id = p.collection_id
     AND obs.n_valued >= 5
    LEFT JOIN LATERAL (
      SELECT pp.sale_price, pp.sealed_at
      FROM public.pack_purchases pp
      WHERE p.dist_id IS NOT NULL
        AND pp.pack_dist_id = p.dist_id
        AND pp.collection_id = p.collection_id
        AND pp.event_kind = 'secondary_sale'
        AND pp.sale_price IS NOT NULL
      ORDER BY pp.sealed_at DESC
      LIMIT 1
    ) lsale ON true
  )
  SELECT
    (SELECT COUNT(*) FROM matched),
    COALESCE(jsonb_agg(
      jsonb_build_object(
        'pack_nft_id', pack_nft_id, 'collection_id', collection_id,
        'collection_slug', collection_slug, 'collection_name', collection_name,
        'status', status, 'has_buy', has_buy, 'has_sell', has_sell, 'has_rip', has_rip,
        'latest_event_at', latest_event_at, 'first_event_at', first_event_at,
        'pack_name', pack_name, 'pack_image', pack_image, 'pack_tier', pack_tier,
        'dist_id', dist_id, 'dist_source', dist_source,
        'dist_total_sealed', dist_total_sealed, 'dist_total_opened', dist_total_opened,
        'current_owner', current_owner, 'identity_status', identity_status,
        'identity_checked_at', identity_checked_at,
        -- Provenance for the two fields above. true = the index still names this
        -- wallet but its last clean walk did not return the pack, so
        -- identity_status is a LAST-SEEN and not a now; false = that walk
        -- confirmed it; null = no identity row, or no clean walk to judge by.
        'identity_departed', index_departed,
        'rip_id', rip_id, 'ripped_at', ripped_at,
        -- 'rip' (an open event we hold) | 'reconstructed' (a pack opened with no
        -- pack NFT, rebuilt from its moment deliveries) | NULL (not opened here)
        'rip_source', rip_source,
        'moments_pulled', moments_pulled,
        'pull_value_usd', CASE WHEN pull_value_usd IS NULL THEN NULL ELSE ROUND(pull_value_usd::numeric, 2) END,
        -- 'dapper_pulls' | 'rip_record' | NULL; and, when Dapper's list is held,
        -- how many of the pack's moments are identified / priced (so a NULL
        -- value can say "3 of 4 priced" instead of nothing).
        'pull_value_source', pull_value_source,
        'pulls_total', pulls_total, 'pulls_identified', pulls_identified, 'pulls_priced', pulls_priced,
        'buy_price', CASE WHEN buy_price IS NULL THEN NULL ELSE ROUND(buy_price::numeric, 2) END,
        'buy_usd',   CASE WHEN buy_usd   IS NULL THEN NULL ELSE ROUND(buy_usd::numeric, 2) END,
        'buy_price_source', buy_price_source,
        'buy_currency', buy_currency, 'bought_at', bought_at, 'bought_from', bought_from,
        'bought_primary', bought_primary,
        'event_kind', bought_event_kind,
        'sell_price', CASE WHEN sell_price IS NULL THEN NULL ELSE ROUND(sell_price::numeric, 2) END,
        'sell_source', sell_src,
        'sell_currency', sell_currency, 'sold_at', sold_at, 'sold_to', sold_to,
        'realized_pl_usd', CASE WHEN realized_pl_usd IS NULL THEN NULL ELSE ROUND(realized_pl_usd::numeric, 2) END,
        'lowest_ask_usd', CASE WHEN lowest_ask_usd IS NULL THEN NULL ELSE ROUND(lowest_ask_usd::numeric, 2) END,
        'ask_checked_at', ask_checked_at,
        'pack_ev_usd', CASE WHEN pack_ev_usd IS NULL THEN NULL ELSE ROUND(pack_ev_usd::numeric, 2) END,
        'ev_snapshotted_at', ev_snapshotted_at,
        'last_sale_usd', CASE WHEN last_sale_usd IS NULL THEN NULL ELSE ROUND(last_sale_usd::numeric, 2) END,
        'last_sale_at', last_sale_at
      )
      -- 2026-09-26 (v11): when Dapper minted this pack straight into this
      -- wallet (Flow PackNFT.Minted at the index's acquisition instant); NULL =
      -- not known to be (a buy, a transfer, or before the spork floor). A second
      -- object: the one above is at Postgres's 100-argument limit.
      || jsonb_build_object('minted_to_wallet_at', minted_to_wallet_at,
           -- v13: the contents' expected value (gross), beside pack_ev_usd (net of drop price)
           'pack_gross_ev_usd', CASE WHEN pack_gross_ev_usd IS NULL THEN NULL ELSE ROUND(pack_gross_ev_usd::numeric, 2) END,
           -- v14: the mean current value of this drop's opened packs (>= 5 valued), and how many
           'pack_opened_avg_usd', pack_opened_avg_usd, 'pack_opened_n', pack_opened_n,
           -- v15: an All Day pack's mint in Dapper's index, when no marketplace
           -- sale by anyone else precedes this wallet's (mint-on-demand drops:
           -- the purchase itself; a pre-minted drop: days before it opened)
           'primary_minted_at', primary_minted_at,
           -- v18: how many of the pack's pulls are named by inference (id neighbours)
           'pulls_inferred', pulls_inferred,
           -- v19: packs this BOX yielded (0 = not a box)
           'box_packs', box_packs,
           -- v21 (#187): the box this wallet opened that yielded this pack (NULL = not from a box)
           'from_box_pack_nft_id', from_box,
           -- v22: a box's packs, realized: their sales + pull values (NULL = none yet), and how many
           'box_realized_usd', CASE WHEN box_realized_usd IS NULL THEN NULL ELSE ROUND(box_realized_usd::numeric, 2) END,
           'box_packs_realized', box_packs_realized,
           -- v27: pulls named for this opened pack / still in this wallet / of those priced,
           -- and their wallet FMV -- NULL unless every held pull is priced (0 = none held)
           'pulls_listed', pulls_listed, 'pulls_held', pulls_held, 'pulls_held_priced', pulls_held_priced,
           'held_fmv_usd', CASE WHEN pulls_held IS NOT NULL AND pulls_held_priced = pulls_held
                                THEN ROUND(COALESCE(held_fmv_sum, 0)::numeric, 2) END,
           -- v27: a sealed pack's value and its basis (ask | last_sale | rip_ev | opened_avg)
           'value_usd', CASE WHEN value_usd IS NULL THEN NULL ELSE ROUND(value_usd::numeric, 2) END,
           'value_basis', value_basis)
      ORDER BY n_rn
    ), '[]'::jsonb),
    (SELECT t FROM tab_totals)
  INTO v_total, v_packs, v_tab
  FROM page_market;

  RETURN jsonb_build_object(
    'wallet', v_wallet,
    'collection_slug', p_collection_slug,
    'status_filter', p_status,
    -- v38: the binder's filters as applied (search unescaped as typed; NULL = not filtered)
    'filters', jsonb_build_object('search', NULLIF(btrim(COALESCE(p_search, '')), ''), 'tier', v_tier,
                                  'outcome', v_outcome, 'sort', v_sort),
    'limit', v_safe_limit,
    'offset', v_safe_offset,
    'total_count', v_total,
    'packs', v_packs,
    -- v27: the requested tab's metrics over all of its rows (see tab_totals)
    'tab_totals', v_tab,
    'identity_sync', v_sync,
    'coverage', jsonb_build_object(
      'onchain', 'pack_purchases: Top Shot + All Day, block-indexed from 2026-04; primary drops carry no price on chain',
      'opens', 'pack_rips (Top Shot, All Day) + golazos_pack_opens + pinnacle_pack_opens',
      'retail', 'buy_price_source = retail_inferred: a pack with no buy row we hold, priced at its drop''s retail -- only when it was acquired inside the drop''s sale window (start_time - 1 day .. + 30 days; acquisition = Dapper''s index date while the index names this wallet, else -- All Day -- the pack''s mint in Dapper''s index (primary_minted_at) when no one else sold it on the marketplace before this wallet''s sale / open, else bounded by the sale / open) and the marketplace history covers that window (every Top Shot PackNFT; All Day drops from 2022-12-16, dates from Dapper''s distribution record), or -- Top Shot -- Dapper minted it straight into this wallet (minted_to_wallet_at; pack_nft_mints, Flow PackNFT.Minted from the 2025-12-29 spork floor). An old drop acquired long after its sale otherwise stays NULL. A transfer inside the window would read the same. A Trade Ticket pack is priced in tickets: buy_price_source = trade_tickets prices one with no buy row (or a primary buy) at its ticket count x the lowest listed Top Shot moment (ts_listings, live). buy_price_source = reward: a Top Shot reward pack (any title naming a Reward, a Chaser or Earnable pack, Fast Break, leaderboard / snapshot) is $0 unless it was bought on the secondary market -- with no buy row, or delivered by Dapper as a primary drop. A pack''s cost lives on the pack only -- the moments it yields carry $0 in moment P/L. An All Day distribution Dapper types REWARD is $0 (reward); any other All Day price of 0 is unknown. Retail is in dollars (Top Shot UFix64 values normalised; All Day from allday_pack_supply, 0 = unknown)',
      'reconstructed', 'wallet_reconstructed_rips: Top Shot packs opened with NO pack NFT (custodial packs, 2021 on), rebuilt from the wallet''s pack-pull moment deliveries (a gap > 3 s starts a new reveal; 114 of 115 bursts overlapping a known pack matched its moment list exactly). rip_source = reconstructed; no distribution, no price paid; covers deliveries seeded into moment_acquisitions (through 2026-03)',
      'pulls', 'pack_open_pull_values: every pack this wallet opened, priced from the moments Dapper''s searchPackNft.nfts says it yielded (current FMV, whole-pack: NULL unless every moment is priced; pulls_priced / pulls_total say how close; pulls_inferred of them are Top Shot pulls no record names, named from the moment ids minted beside them -- both neighbours the same edition within 50 ids, 99 % right when measured). Refreshed by the wallet-pack-pulls lane; pull_value_source = rip_record where only the rip row''s value is held',
      'box', 'buy_price_source = box: a pack that came out of a box or case this wallet opened (pack_box_contents). It was not bought, so it has no buy price and no P/L of its own; its cost is part of the box''s price',
      'marketplace', 'topshot_pack_sales_history / allday_pack_sales_history / golazos_pack_sales_history: Dapper marketplace secondary sales (seller = storefront_address), Top Shot from 2023-09, All Day from 2022-12; ingest is bursty and can lag days',
      'identity', 'pack_nft_identity: Dapper searchPackNft index (dist_id, Sealed/Opened, current owner, acquired_at) filled by the pack-nft-identity lane and the per-wallet sync; identity_sync says when this wallet''s holdings were last confirmed (NULL completed_at = not yet, the list is what we hold so far). An ownership claim is trusted only at or after identity_sync.last_clean_sync_at, the start of the last clean full walk: a row older than that names a pack the wallet no longer holds, is excluded from the held/ripped counts, and carries identity_departed = true'
    ),
    'computed_at', now()
  );
END;
$function$;
