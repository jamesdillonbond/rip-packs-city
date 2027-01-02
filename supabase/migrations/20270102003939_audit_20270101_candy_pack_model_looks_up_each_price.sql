-- candy_pack_ev_model: look up each card's latest price instead of reading Candy's whole price history.
-- Why: /candy-mlb/packs waits on candy_pack_market, which embeds this view. On 2027-01-01 it took 4 to 13 s
-- and the page gives up at 8 s. Blocks for the 125 cards: 17,782 -> about 630. Same prices for all 22,033 Candy editions.
-- Revert: re-run the CREATE OR REPLACE VIEW public.candy_pack_ev_model block from
-- 20261108190334_audit_20261108_candy_multi_set_catalog.sql (it restates security_invoker).
SET LOCAL lock_timeout = '3s';
DO $$
BEGIN
  IF md5(pg_get_viewdef('public.candy_pack_ev_model'::regclass)) <> '12a9304681c3e2afad0025dc1e8d1c1e' THEN
    RAISE EXCEPTION 'candy_pack_ev_model changed since it was read';
  END IF;
END $$;

CREATE OR REPLACE VIEW public.candy_pack_ev_model WITH (security_invoker = on) AS
 WITH ed AS (
         SELECT e.tier,
            e.circulation_count AS circ,
            fc.fmv_usd AS fmv,
            fc.confidence AS conf
           FROM (editions e
             LEFT JOIN LATERAL ( SELECT f.fmv_usd,
                    f.confidence
                   FROM fmv_snapshots f
                  WHERE ((f.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'::uuid) AND (f.edition_id = e.id))
                  ORDER BY f.computed_at DESC
                 LIMIT 1) fc ON (true))
          WHERE ((e.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'::uuid) AND (e.set_id = '381ae129-7dc7-47f4-9022-dd9e0fc21e39'::uuid))
        ), agg AS (
         SELECT ed.tier,
            count(*) AS total,
            count(*) FILTER (WHERE ((ed.fmv IS NOT NULL) AND (ed.fmv > (0)::numeric))) AS priced,
            (sum((ed.fmv * (ed.circ)::numeric)) FILTER (WHERE (ed.fmv IS NOT NULL)) / (NULLIF(sum(ed.circ) FILTER (WHERE (ed.fmv IS NOT NULL)), 0))::numeric) AS sw_mean,
            (percentile_cont((0.5)::double precision) WITHIN GROUP (ORDER BY ((ed.fmv)::double precision)) FILTER (WHERE ((ed.fmv IS NOT NULL) AND (ed.fmv > (0)::numeric))))::numeric AS med
           FROM ed
          GROUP BY ed.tier
        ), p AS (
         SELECT max(agg.sw_mean) FILTER (WHERE (agg.tier = 'COMMON'::tier_type)) AS common_sw,
            max(agg.med) FILTER (WHERE (agg.tier = 'COMMON'::tier_type)) AS common_med,
            max(agg.total) FILTER (WHERE (agg.tier = 'COMMON'::tier_type)) AS common_total,
            max(agg.priced) FILTER (WHERE (agg.tier = 'COMMON'::tier_type)) AS common_priced,
            max(agg.sw_mean) FILTER (WHERE (agg.tier = 'LEGENDARY'::tier_type)) AS rainbow_sw,
            max(agg.med) FILTER (WHERE (agg.tier = 'LEGENDARY'::tier_type)) AS rainbow_med,
            max(agg.total) FILTER (WHERE (agg.tier = 'LEGENDARY'::tier_type)) AS rainbow_total,
            max(agg.priced) FILTER (WHERE (agg.tier = 'LEGENDARY'::tier_type)) AS rainbow_priced
           FROM agg
        ), cf AS (
         SELECT count(*) FILTER (WHERE (ed.conf IS NOT NULL)) AS conf_total,
            count(*) FILTER (WHERE (ed.conf = 'LOW'::fmv_confidence)) AS conf_low
           FROM ed
        )
 SELECT 10 AS icon_slots,
    0.15 AS rainbow_chance,
    (10)::numeric AS pack_cost_usd,
    round(p.common_sw, 2) AS common_slot_ev,
    round(p.common_med, 2) AS common_slot_typical,
    round(p.rainbow_sw, 2) AS rainbow_ev,
    p.common_total,
    p.common_priced,
    p.rainbow_total,
    p.rainbow_priced,
    round((((10)::numeric * p.common_sw) + (0.15 * COALESCE(p.rainbow_sw, (0)::numeric))), 2) AS actual_ev_usd,
    round(((10)::numeric * p.common_med), 2) AS typical_pull_ev_usd,
    ((((((((((((((('candy-pack-ev-0.2 · $10 pack = 10 ICONs + 15% Rainbow chance · supply-weighted · '::text || 'Actual EV = chase-inclusive MEAN; Typical Pull = 10 × median common (the median pack pulls no Rainbow) · '::text) || 'priced: Rainbow '::text) || COALESCE(p.rainbow_priced, (0)::bigint)) || '/'::text) || COALESCE(p.rainbow_total, (0)::bigint)) || ', commons '::text) || COALESCE(p.common_priced, (0)::bigint)) || '/'::text) || COALESCE(p.common_total, (0)::bigint)) || ' · FMV confidence: '::text) || cf.conf_low) || ' of '::text) || cf.conf_total) || ' LOW'::text) || ' · secondary market thin → indicative pull value, NOT liquidation value'::text) AS model_note
   FROM p,
    cf;
