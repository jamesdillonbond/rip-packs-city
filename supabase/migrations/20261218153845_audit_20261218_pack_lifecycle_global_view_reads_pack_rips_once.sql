-- audit_20261218_pack_lifecycle_global_view_reads_pack_rips_once
-- APPLIED 2026-12-18 7:38 AM PT (Claude Code, attended; Trevor: "work through any recent handoffs").
-- Handoff: docs/handoff-2026-12-18-pack-lifecycle-dashboard-global-view-timeout.md (weekly surface QA 12-18).
--
-- WHY. v_topshot_pack_lifecycle_global (one row; read ONLY by the Cowork artifact rpc-pack-lifecycle, no route,
-- no pg_cron command, no function, no edge function: grep + catalog read 12-18) ran past 2 min 17 s, so the Pack
-- Lifecycle dashboard could not load. Its body re-read pack_rips (1.0M Top Shot rows of 3.8M) in SIX separate
-- scalar subqueries, each a heap walk via idx_pack_rips_collection_time_pv (~1.0M buffers, 72 s cold for ONE of
-- them, measured 12-18 7:31 AM PT), and the sealed-observed anti-join probed pack_rips once per purchase row
-- (522k probes, ~2.5M buffers, 41 s).
--
-- WHAT. Same 16 columns, same names, order, types and expressions; the view is not materialised.
--   · pack_rips is read through two partial indexes that together cover every Top Shot rip:
--     idx_pack_rips_dist_agg_v4 (dist_id IS NOT NULL; INCLUDEs moments_pulled, pull_value_usd, pack_nft_id,
--     sealed_at) and idx_pack_rips_dist_unresolved / idx_pack_rips_unattributed (dist_id IS NULL). One
--     index-only pass feeds every rip aggregate: 93k buffers, 1.7 s warm (was 6 × ~1.0M).
--   · packs_sealed_observed: a merge LEFT JOIN of pack_purchases to the same rip set (pack_rips.pack_nft_id is
--     UNIQUE, so the join cannot fan out) instead of a per-row NOT EXISTS: 581k buffers, 5.6 s warm.
--
-- PROOF (12-18 7:35-7:36 AM PT, same minute, warm): new body vs the ORIGINAL subqueries run verbatim —
--   packs_opened_total 1,001,174 = 1,001,174 · packs_opened_attributed 1,001,174 = 1,001,174 ·
--   dists_attributed 2,697 = 2,697 · moments_pulled_total 3,386,237 = 3,386,237 · realized_value_total
--   3,397,995 = 3,397,995 · window_start / window_end identical · packs_seen 447,466 = 447,466 ·
--   packs_sealed_observed 51,340 = 51,340 · packs_primary_withdrawn 351,276 = 351,276. The ev1 / supply
--   columns are byte-for-byte the old expressions.
--   ⚠ The dist_id IS NULL arm held 0 rows at proof time, so its attribution lookup was not exercised by data;
--   its expressions are the original's (EXISTS on topshot_pack_rip_attribution.rip_id; COALESCE to a.dist_id —
--   rip_id is that table's PK, so the scalar subquery returns at most one row).
--
-- SECURITY. WITH (security_invoker = on) restated (CREATE OR REPLACE VIEW would otherwise reset it). Grants are
-- kept by CREATE OR REPLACE; no function is created.
-- anon-exec: n/a — no function in this file.
--
-- REVERT (the prior body, from pg_get_viewdef 12-18 7:30 AM PT; it was created by MCP and is in no migration):
--   CREATE OR REPLACE VIEW public.v_topshot_pack_lifecycle_global WITH (security_invoker = on) AS
--   <the commented block at the end of this file, uncommented>;

SET LOCAL lock_timeout = '3s';

DO $base$
BEGIN
  IF md5(pg_get_viewdef('public.v_topshot_pack_lifecycle_global'::regclass, true)) <> 'a5a9fde45f62b15bc5a15a3047c1769a' THEN
    RAISE EXCEPTION 'v_topshot_pack_lifecycle_global is not the body this migration was written against: re-read it';
  END IF;
END
$base$;

CREATE OR REPLACE VIEW public.v_topshot_pack_lifecycle_global WITH (security_invoker = on) AS
 WITH ev1 AS (
         SELECT DISTINCT ON (pack_ev_latest.dist_id) pack_ev_latest.dist_id,
            pack_ev_latest.total_unopened,
            pack_ev_latest.depletion_pct
           FROM pack_ev_latest
          WHERE pack_ev_latest.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid
          ORDER BY pack_ev_latest.dist_id, pack_ev_latest.snapshotted_at DESC
        ), rips AS NOT MATERIALIZED (
         SELECT r.dist_id, r.moments_pulled, r.pull_value_usd, r.sealed_at, r.pack_nft_id, NULL::uuid AS rid
           FROM pack_rips r
          WHERE r.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid AND r.dist_id IS NOT NULL
        UNION ALL
         SELECT r.dist_id, r.moments_pulled, r.pull_value_usd, r.sealed_at, r.pack_nft_id, r.id AS rid
           FROM pack_rips r
          WHERE r.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid AND r.dist_id IS NULL
        ), ra AS (
         SELECT count(*) AS n_opened,
            count(*) FILTER (WHERE rips.dist_id IS NOT NULL OR (EXISTS ( SELECT 1
                   FROM topshot_pack_rip_attribution a
                  WHERE a.rip_id = rips.rid))) AS n_attributed,
            count(DISTINCT COALESCE(rips.dist_id, ( SELECT a.dist_id
                   FROM topshot_pack_rip_attribution a
                  WHERE a.rip_id = rips.rid))) AS n_dists,
            COALESCE(sum(rips.moments_pulled), 0::bigint) AS moments,
            round(COALESCE(sum(rips.pull_value_usd), 0::numeric)) AS realized,
            min(rips.sealed_at) AS ws,
            max(rips.sealed_at) AS we
           FROM rips
        ), pa AS (
         SELECT count(DISTINCT p.pack_nft_id) AS seen,
            count(DISTINCT p.pack_nft_id) FILTER (WHERE k.pack_nft_id IS NULL) AS sealed_observed,
            count(DISTINCT p.pack_nft_id) FILTER (WHERE p.event_kind = 'primary_withdraw'::text) AS primary_withdrawn
           FROM pack_purchases p
             LEFT JOIN rips k ON k.pack_nft_id = p.pack_nft_id
          WHERE p.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid
        )
 SELECT ra.n_opened AS packs_opened_total,
    ra.n_attributed AS packs_opened_attributed,
    round(100.0 * ra.n_attributed::numeric / NULLIF(ra.n_opened, 0)::numeric) AS attribution_coverage_pct,
    ra.n_dists AS dists_attributed,
    pa.seen AS packs_seen,
    pa.sealed_observed AS packs_sealed_observed,
    pa.primary_withdrawn AS packs_primary_withdrawn,
    ra.moments AS moments_pulled_total,
    ra.realized AS realized_value_total,
    ra.ws AS window_start,
    ra.we AS window_end,
    ( SELECT COALESCE(sum(ev1.total_unopened), 0::bigint) AS "coalesce"
           FROM ev1) AS true_sealed_all_time,
    ( SELECT count(*) AS count
           FROM ev1
          WHERE ev1.total_unopened > 0) AS dists_with_sealed_supply,
    ( SELECT COALESCE(sum(topshot_pack_supply.total_minted), 0::bigint) AS "coalesce"
           FROM topshot_pack_supply
          WHERE topshot_pack_supply.supply_ok) AS total_minted_all_time,
    ( SELECT COALESCE(sum(topshot_pack_supply.total_sealed), 0::bigint) AS "coalesce"
           FROM topshot_pack_supply
          WHERE topshot_pack_supply.supply_ok) AS total_sealed_true,
    ( SELECT count(*) AS count
           FROM topshot_pack_supply
          WHERE topshot_pack_supply.supply_ok) AS dists_with_supply
   FROM ra
     CROSS JOIN pa;

DO $mig$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid = 'public.v_topshot_pack_lifecycle_global'::regclass
                   AND reloptions @> ARRAY['security_invoker=on']) THEN
    RAISE EXCEPTION 'post-condition: v_topshot_pack_lifecycle_global lost security_invoker=on';
  END IF;
  IF (SELECT count(*) FROM pg_attribute WHERE attrelid = 'public.v_topshot_pack_lifecycle_global'::regclass
        AND attnum > 0 AND NOT attisdropped) <> 16 THEN
    RAISE EXCEPTION 'post-condition: v_topshot_pack_lifecycle_global no longer has 16 columns';
  END IF;
END
$mig$;

-- ── PRIOR BODY (for revert) ──────────────────────────────────────────────────────────────────────────────
--  WITH ev1 AS (
--          SELECT DISTINCT ON (pack_ev_latest.dist_id) pack_ev_latest.dist_id,
--             pack_ev_latest.total_unopened,
--             pack_ev_latest.depletion_pct
--            FROM pack_ev_latest
--           WHERE pack_ev_latest.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid
--           ORDER BY pack_ev_latest.dist_id, pack_ev_latest.snapshotted_at DESC
--         )
--  SELECT ( SELECT count(*) AS count
--            FROM pack_rips
--           WHERE pack_rips.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid) AS packs_opened_total,
--     ( SELECT count(*) AS count
--            FROM pack_rips r
--           WHERE r.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid AND (r.dist_id IS NOT NULL OR (EXISTS ( SELECT 1
--                    FROM topshot_pack_rip_attribution a
--                   WHERE a.rip_id = r.id)))) AS packs_opened_attributed,
--     round(100.0 * (( SELECT count(*) AS count
--            FROM pack_rips r
--           WHERE r.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid AND (r.dist_id IS NOT NULL OR (EXISTS ( SELECT 1
--                    FROM topshot_pack_rip_attribution a
--                   WHERE a.rip_id = r.id)))))::numeric / NULLIF(( SELECT count(*) AS count
--            FROM pack_rips
--           WHERE pack_rips.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid), 0)::numeric) AS attribution_coverage_pct,
--     ( SELECT count(DISTINCT COALESCE(r.dist_id, a.dist_id)) AS count
--            FROM pack_rips r
--              LEFT JOIN topshot_pack_rip_attribution a ON a.rip_id = r.id
--           WHERE r.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid AND (r.dist_id IS NOT NULL OR a.dist_id IS NOT NULL)) AS dists_attributed,
--     ( SELECT count(DISTINCT pack_purchases.pack_nft_id) AS count
--            FROM pack_purchases
--           WHERE pack_purchases.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid) AS packs_seen,
--     ( SELECT count(DISTINCT p.pack_nft_id) AS count
--            FROM pack_purchases p
--           WHERE p.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid AND NOT (EXISTS ( SELECT 1
--                    FROM pack_rips r
--                   WHERE r.collection_id = p.collection_id AND r.pack_nft_id = p.pack_nft_id))) AS packs_sealed_observed,
--     ( SELECT count(DISTINCT pack_purchases.pack_nft_id) AS count
--            FROM pack_purchases
--           WHERE pack_purchases.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid AND pack_purchases.event_kind = 'primary_withdraw'::text) AS packs_primary_withdrawn,
--     ( SELECT COALESCE(sum(pack_rips.moments_pulled), 0::bigint) AS "coalesce"
--            FROM pack_rips
--           WHERE pack_rips.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid) AS moments_pulled_total,
--     ( SELECT round(COALESCE(sum(pack_rips.pull_value_usd), 0::numeric)) AS round
--            FROM pack_rips
--           WHERE pack_rips.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid) AS realized_value_total,
--     ( SELECT min(pack_rips.sealed_at) AS min
--            FROM pack_rips
--           WHERE pack_rips.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid) AS window_start,
--     ( SELECT max(pack_rips.sealed_at) AS max
--            FROM pack_rips
--           WHERE pack_rips.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid) AS window_end,
--     ( SELECT COALESCE(sum(ev1.total_unopened), 0::bigint) AS "coalesce"
--            FROM ev1) AS true_sealed_all_time,
--     ( SELECT count(*) AS count
--            FROM ev1
--           WHERE ev1.total_unopened > 0) AS dists_with_sealed_supply,
--     ( SELECT COALESCE(sum(topshot_pack_supply.total_minted), 0::bigint) AS "coalesce"
--            FROM topshot_pack_supply
--           WHERE topshot_pack_supply.supply_ok) AS total_minted_all_time,
--     ( SELECT COALESCE(sum(topshot_pack_supply.total_sealed), 0::bigint) AS "coalesce"
--            FROM topshot_pack_supply
--           WHERE topshot_pack_supply.supply_ok) AS total_sealed_true,
--     ( SELECT count(*) AS count
--            FROM topshot_pack_supply
--           WHERE topshot_pack_supply.supply_ok) AS dists_with_supply
