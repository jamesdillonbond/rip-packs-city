-- audit_20261218_pack_lifecycle_per_dist_view_reads_pack_rips_once
-- APPLIED 2026-12-18 8:06 AM PT (Claude Code, attended; Trevor: "Work through it all"). Follow-up to 20261218153845.
--
-- WHY. v_topshot_pack_lifecycle (one row per Top Shot dist, 3,300 rows; read ONLY by the Cowork artifact
-- rpc-pack-lifecycle — `sealed` and `life` sections. No route, pg_cron command, function or dependent view: grep +
-- catalog read 12-18) is the slowest remaining piece of that dashboard (19 s for its `sealed` section under IO).
-- It walked pack_rips twice through the heap: once for `att` (a LEFT JOIN of all 1.0M Top Shot rips to
-- topshot_pack_rip_attribution) and once inside the `sealed` anti-join. 2.05M buffers, 10.2 s warm (12-18 ~8:00 AM PT).
--
-- WHAT. Only the `att` and `sealed` CTEs change; `opened`, `ev1` and the whole SELECT list are byte-identical
-- (the tail was md5-checked against pg_get_viewdef). Same 23 columns, names, order and types.
--   · att = rips WITH a dist_id (method 'rip_dist', index-only on idx_pack_rips_dist_agg_v4) UNION ALL rips
--     WITHOUT one joined to their attribution row where a.dist_id IS NOT NULL (method a.method). This is the old
--     LEFT JOIN + CASE + filter split on its own branch condition; rip_id is the attribution PK, so no fan-out.
--   · sealed = purchases LEFT JOIN the Top Shot rip pack_nft_ids (unique in pack_rips) WHERE no match, instead of
--     a correlated NOT EXISTS over the heap.
--   Rips + sealed legs: ~2.01M → 230k buffers (1.5 s warm). ev1 (pack_ev_latest, ~38k) is unchanged.
--
-- PROOF (12-18 7:55 AM PT): one REPEATABLE READ transaction, old view and new body into temp tables — 3,300 = 3,300
-- rows, md5(string_agg(row::text ORDER BY dist_id)) 28e3a8d569cd6db68e6237a4c2898c11 both, EXCEPT = 0 rows.
--   ⚠ 0 dists had inferred (non-rip_dist) opens at proof time, so the attribution branch was empty both ways.
--
-- SECURITY. WITH (security_invoker = on) restated; grants kept by CREATE OR REPLACE. anon-exec: n/a — no function.
--
-- REVERT: CREATE OR REPLACE VIEW public.v_topshot_pack_lifecycle WITH (security_invoker = on) AS
--   <the commented prior body at the end of this file, uncommented>  (md5 dd2652fd9cb6fe09cd352f783e48b889).

SET LOCAL lock_timeout = '3s';

DO $base$
BEGIN
  IF md5(pg_get_viewdef('public.v_topshot_pack_lifecycle'::regclass, true)) <> 'dd2652fd9cb6fe09cd352f783e48b889' THEN
    RAISE EXCEPTION 'v_topshot_pack_lifecycle is not the body this migration was written against: re-read it';
  END IF;
END
$base$;

CREATE OR REPLACE VIEW public.v_topshot_pack_lifecycle WITH (security_invoker = on) AS
 WITH rip_ids AS NOT MATERIALIZED (
         SELECT r.pack_nft_id
           FROM pack_rips r
          WHERE r.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid AND r.dist_id IS NOT NULL
        UNION ALL
         SELECT r.pack_nft_id
           FROM pack_rips r
          WHERE r.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid AND r.dist_id IS NULL
        ), att AS (
         SELECT r.dist_id,
            'rip_dist'::text AS method,
            r.moments_pulled,
            r.pull_value_usd,
            r.sealed_at
           FROM pack_rips r
          WHERE r.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid AND r.dist_id IS NOT NULL
        UNION ALL
         SELECT a.dist_id,
            a.method::text AS method,
            r.moments_pulled,
            r.pull_value_usd,
            r.sealed_at
           FROM pack_rips r
             JOIN topshot_pack_rip_attribution a ON a.rip_id = r.id
          WHERE r.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid AND r.dist_id IS NULL AND a.dist_id IS NOT NULL
        ), opened AS (
         SELECT att.dist_id,
            count(*) AS packs_opened,
            count(*) FILTER (WHERE att.method = 'rip_dist'::text) AS packs_opened_confirmed,
            count(*) FILTER (WHERE att.method <> 'rip_dist'::text) AS packs_opened_inferred,
            sum(att.moments_pulled) AS moments_pulled,
            sum(att.pull_value_usd) AS realized_pull_value_usd,
            count(att.pull_value_usd) AS priced_packs,
            count(*) FILTER (WHERE att.sealed_at > (now() - '7 days'::interval)) AS opened_7d,
            count(*) FILTER (WHERE att.sealed_at > (now() - '30 days'::interval)) AS opened_30d,
            min(att.sealed_at) AS first_open_at,
            max(att.sealed_at) AS last_open_at
           FROM att
          GROUP BY att.dist_id
        ), sealed AS (
         SELECT p.pack_dist_id AS dist_id,
            count(DISTINCT p.pack_nft_id) AS packs_sealed_observed
           FROM pack_purchases p
             LEFT JOIN rip_ids k ON k.pack_nft_id = p.pack_nft_id
          WHERE p.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid AND p.pack_dist_id IS NOT NULL AND k.pack_nft_id IS NULL
          GROUP BY p.pack_dist_id
        ), ev1 AS (
         SELECT DISTINCT ON (pack_ev_latest.dist_id) pack_ev_latest.dist_id,
            pack_ev_latest.total_unopened,
            pack_ev_latest.depletion_pct,
            pack_ev_latest.pack_price
           FROM pack_ev_latest
          WHERE pack_ev_latest.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid
          ORDER BY pack_ev_latest.dist_id, pack_ev_latest.snapshotted_at DESC
        )
 SELECT d.dist_id,
    d.title,
        CASE
            WHEN NULLIF(d.metadata ->> 'retail_price_usd'::text, ''::text)::numeric >= 1000000::numeric THEN round(NULLIF(d.metadata ->> 'retail_price_usd'::text, ''::text)::numeric * 0.00000001, 2)
            ELSE NULLIF(d.metadata ->> 'retail_price_usd'::text, ''::text)::numeric
        END AS retail_price_usd,
    NULLIF(d.metadata ->> 'number_of_pack_slots'::text, ''::text)::integer AS pack_slots,
    COALESCE(o.packs_opened, 0::bigint) AS packs_opened,
    COALESCE(o.packs_opened_confirmed, 0::bigint) AS packs_opened_confirmed,
    COALESCE(o.packs_opened_inferred, 0::bigint) AS packs_opened_inferred,
    COALESCE(s.packs_sealed_observed, 0::bigint) AS packs_sealed_observed,
    COALESCE(o.packs_opened, 0::bigint) + COALESCE(s.packs_sealed_observed, 0::bigint) AS packs_observed_total,
    COALESCE(o.moments_pulled, 0::bigint) AS moments_pulled,
    round(o.realized_pull_value_usd, 2) AS realized_pull_value_usd,
    round(o.realized_pull_value_usd / NULLIF(o.priced_packs, 0)::numeric, 2) AS avg_realized_value_per_pack,
        CASE
            WHEN (COALESCE(o.packs_opened, 0::bigint) + COALESCE(s.packs_sealed_observed, 0::bigint)) > 0 THEN round(100.0 * COALESCE(o.packs_opened, 0::bigint)::numeric / (COALESCE(o.packs_opened, 0::bigint) + COALESCE(s.packs_sealed_observed, 0::bigint))::numeric)
            ELSE NULL::numeric
        END AS observed_depletion_pct,
    COALESCE(o.opened_7d, 0::bigint) AS opened_7d,
    COALESCE(o.opened_30d, 0::bigint) AS opened_30d,
    o.first_open_at,
    o.last_open_at,
    ev1.total_unopened AS sealed_live,
    ev1.depletion_pct AS depletion_pct_live,
    ev1.pack_price AS pack_price_live,
        CASE
            WHEN tps.supply_ok THEN tps.total_minted
            ELSE NULL::integer
        END AS minted_true,
    COALESCE(ev1.total_unopened,
        CASE
            WHEN tps.supply_ok THEN tps.total_sealed
            ELSE NULL::integer
        END) AS sealed_best,
    COALESCE(ev1.depletion_pct,
        CASE
            WHEN tps.supply_ok THEN tps.depletion_pct
            ELSE NULL::smallint
        END) AS depletion_best
   FROM pack_distributions d
     LEFT JOIN opened o ON o.dist_id = d.dist_id
     LEFT JOIN sealed s ON s.dist_id = d.dist_id
     LEFT JOIN ev1 ON ev1.dist_id = d.dist_id
     LEFT JOIN topshot_pack_supply tps ON tps.dist_id = d.dist_id
  WHERE d.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid;

DO $mig$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid = 'public.v_topshot_pack_lifecycle'::regclass
                   AND reloptions @> ARRAY['security_invoker=on']) THEN
    RAISE EXCEPTION 'post-condition: v_topshot_pack_lifecycle lost security_invoker=on';
  END IF;
  IF (SELECT count(*) FROM pg_attribute WHERE attrelid = 'public.v_topshot_pack_lifecycle'::regclass
        AND attnum > 0 AND NOT attisdropped) <> 23 THEN
    RAISE EXCEPTION 'post-condition: v_topshot_pack_lifecycle no longer has 23 columns';
  END IF;
END
$mig$;

-- ── PRIOR BODY (for revert) ──────────────────────────────────────────────────────────────────────────────
--  WITH att AS (
--          SELECT COALESCE(r.dist_id, a.dist_id) AS dist_id,
--                 CASE
--                     WHEN r.dist_id IS NOT NULL THEN 'rip_dist'::text
--                     ELSE a.method
--                 END AS method,
--             r.moments_pulled,
--             r.pull_value_usd,
--             r.sealed_at
--            FROM pack_rips r
--              LEFT JOIN topshot_pack_rip_attribution a ON a.rip_id = r.id
--           WHERE r.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid AND (r.dist_id IS NOT NULL OR a.dist_id IS NOT NULL)
--         ), opened AS (
--          SELECT att.dist_id,
--             count(*) AS packs_opened,
--             count(*) FILTER (WHERE att.method = 'rip_dist'::text) AS packs_opened_confirmed,
--             count(*) FILTER (WHERE att.method <> 'rip_dist'::text) AS packs_opened_inferred,
--             sum(att.moments_pulled) AS moments_pulled,
--             sum(att.pull_value_usd) AS realized_pull_value_usd,
--             count(att.pull_value_usd) AS priced_packs,
--             count(*) FILTER (WHERE att.sealed_at > (now() - '7 days'::interval)) AS opened_7d,
--             count(*) FILTER (WHERE att.sealed_at > (now() - '30 days'::interval)) AS opened_30d,
--             min(att.sealed_at) AS first_open_at,
--             max(att.sealed_at) AS last_open_at
--            FROM att
--           GROUP BY att.dist_id
--         ), sealed AS (
--          SELECT p.pack_dist_id AS dist_id,
--             count(DISTINCT p.pack_nft_id) AS packs_sealed_observed
--            FROM pack_purchases p
--           WHERE p.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid AND p.pack_dist_id IS NOT NULL AND NOT (EXISTS ( SELECT 1
--                    FROM pack_rips r
--                   WHERE r.collection_id = p.collection_id AND r.pack_nft_id = p.pack_nft_id))
--           GROUP BY p.pack_dist_id
--         ), ev1 AS (
--          SELECT DISTINCT ON (pack_ev_latest.dist_id) pack_ev_latest.dist_id,
--             pack_ev_latest.total_unopened,
--             pack_ev_latest.depletion_pct,
--             pack_ev_latest.pack_price
--            FROM pack_ev_latest
--           WHERE pack_ev_latest.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid
--           ORDER BY pack_ev_latest.dist_id, pack_ev_latest.snapshotted_at DESC
--         )
--  SELECT d.dist_id,
--     d.title,
--         CASE
--             WHEN NULLIF(d.metadata ->> 'retail_price_usd'::text, ''::text)::numeric >= 1000000::numeric THEN round(NULLIF(d.metadata ->> 'retail_price_usd'::text, ''::text)::numeric * 0.00000001, 2)
--             ELSE NULLIF(d.metadata ->> 'retail_price_usd'::text, ''::text)::numeric
--         END AS retail_price_usd,
--     NULLIF(d.metadata ->> 'number_of_pack_slots'::text, ''::text)::integer AS pack_slots,
--     COALESCE(o.packs_opened, 0::bigint) AS packs_opened,
--     COALESCE(o.packs_opened_confirmed, 0::bigint) AS packs_opened_confirmed,
--     COALESCE(o.packs_opened_inferred, 0::bigint) AS packs_opened_inferred,
--     COALESCE(s.packs_sealed_observed, 0::bigint) AS packs_sealed_observed,
--     COALESCE(o.packs_opened, 0::bigint) + COALESCE(s.packs_sealed_observed, 0::bigint) AS packs_observed_total,
--     COALESCE(o.moments_pulled, 0::bigint) AS moments_pulled,
--     round(o.realized_pull_value_usd, 2) AS realized_pull_value_usd,
--     round(o.realized_pull_value_usd / NULLIF(o.priced_packs, 0)::numeric, 2) AS avg_realized_value_per_pack,
--         CASE
--             WHEN (COALESCE(o.packs_opened, 0::bigint) + COALESCE(s.packs_sealed_observed, 0::bigint)) > 0 THEN round(100.0 * COALESCE(o.packs_opened, 0::bigint)::numeric / (COALESCE(o.packs_opened, 0::bigint) + COALESCE(s.packs_sealed_observed, 0::bigint))::numeric)
--             ELSE NULL::numeric
--         END AS observed_depletion_pct,
--     COALESCE(o.opened_7d, 0::bigint) AS opened_7d,
--     COALESCE(o.opened_30d, 0::bigint) AS opened_30d,
--     o.first_open_at,
--     o.last_open_at,
--     ev1.total_unopened AS sealed_live,
--     ev1.depletion_pct AS depletion_pct_live,
--     ev1.pack_price AS pack_price_live,
--         CASE
--             WHEN tps.supply_ok THEN tps.total_minted
--             ELSE NULL::integer
--         END AS minted_true,
--     COALESCE(ev1.total_unopened,
--         CASE
--             WHEN tps.supply_ok THEN tps.total_sealed
--             ELSE NULL::integer
--         END) AS sealed_best,
--     COALESCE(ev1.depletion_pct,
--         CASE
--             WHEN tps.supply_ok THEN tps.depletion_pct
--             ELSE NULL::smallint
--         END) AS depletion_best
--    FROM pack_distributions d
--      LEFT JOIN opened o ON o.dist_id = d.dist_id
--      LEFT JOIN sealed s ON s.dist_id = d.dist_id
--      LEFT JOIN ev1 ON ev1.dist_id = d.dist_id
--      LEFT JOIN topshot_pack_supply tps ON tps.dist_id = d.dist_id
--   WHERE d.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid;
