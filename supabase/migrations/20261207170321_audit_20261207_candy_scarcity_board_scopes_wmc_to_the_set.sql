-- audit_20261207_candy_scarcity_board_scopes_wmc_to_the_set
--
-- pg_cron job 436 (`rpc-refresh-candy-scarcity-board`, hourly :26, 300 s budget) went from
-- 21–136 s a run to 44–300 s since 12-06, with 3 timeouts at the cap in 14 h (12-06 5:26 PM,
-- 12-07 1:26 AM and 4:26 AM PT). The matview's `wmc` CTE materialised EVERY Candy
-- wallet_moments_cache row (1,374,389 rows into 21,546 edition groups) to keep the 125 Base
-- Series editions the board shows (25,705 cards). Measured 12-07 ~7:20 AM PT, warm: old body
-- 889,541 buffers, a 138 MB sort spilled to disk, 5.6 s; the cost grows with every Candy set.
--
-- Fix: scope `wmc` to the board's own edition keys (collection + Base Series set_id, the same
-- filter as the outer WHERE). The key list is built once (`= ANY (ARRAY(SELECT …))`) and read
-- through idx_wmc_candy_ek_wallet (edition_key INCLUDE wallet_address, partial on Candy):
-- 4,327 buffers, no spill, 0.79 s.
--
-- Equivalence, proved live twice: 12-07 ~7:25 AM PT (cloud session) and 9:02 AM PT (this
-- one) — new body vs the matview as last refreshed: 125 = 125 rows, EXCEPT ALL 0 / 0 both
-- ways on (external_id, sealed, circulating, holders); totals holders 14,875, sealed 1,625,
-- circulating 24,080. Rows outside the set never reached the output (the outer WHERE and
-- the LEFT JOIN on edition_key dropped them), so scoping the CTE cannot change any row.
--
-- A matview body cannot be replaced, so this is DROP … CASCADE + CREATE, exactly as
-- 20261108200226 did: same columns, same unique index, same ACL (service_role ALL, anon /
-- authenticated MAINTAIN only, which is what live carries), and the dependent wrapper view
-- candy_scarcity_board recreated WITH (security_invoker = on) and service_role-only.
-- lock_timeout bounds the wait behind a running :26 refresh instead of queueing reads.
--
-- Rollback: re-apply the mv_candy_scarcity_board / candy_scarcity_board block of
-- 20261108200226 (unscoped `wmc`). The matview is derived; no data is lost either way.

SET LOCAL lock_timeout = '15s';

DROP MATERIALIZED VIEW public.mv_candy_scarcity_board CASCADE;
CREATE MATERIALIZED VIEW public.mv_candy_scarcity_board AS
 WITH wmc AS MATERIALIZED (
         SELECT wallet_moments_cache.edition_key,
            wallet_moments_cache.wallet_address
           FROM wallet_moments_cache
          WHERE (wallet_moments_cache.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'::uuid)
            AND (wallet_moments_cache.edition_key = ANY (ARRAY(
                  SELECT (e0.external_id)::text
                    FROM editions e0
                   WHERE (e0.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'::uuid)
                     AND (e0.set_id = '381ae129-7dc7-47f4-9022-dd9e0fc21e39'::uuid))))
        ), house AS MATERIALIZED (
         SELECT DISTINCT candy_house_wallets.wallet_address
           FROM candy_house_wallets
        ), h AS (
         SELECT w.edition_key,
            count(*) FILTER (WHERE (w.wallet_address IN ( SELECT house.wallet_address
                   FROM house))) AS sealed,
            count(*) FILTER (WHERE (NOT (w.wallet_address IN ( SELECT house.wallet_address
                   FROM house)))) AS circulating,
            count(DISTINCT w.wallet_address) FILTER (WHERE (NOT (w.wallet_address IN ( SELECT house.wallet_address
                   FROM house)))) AS holders
           FROM wmc w
          GROUP BY w.edition_key
        )
 SELECT e.external_id,
    e.player_name,
    e.name AS edition_name,
    (e.tier)::text AS tier,
    (e.tier = 'LEGENDARY'::tier_type) AS is_rainbow,
    e.circulation_count,
    COALESCE(h.sealed, (0)::bigint) AS sealed,
    COALESCE(h.circulating, (0)::bigint) AS circulating,
    round(((100.0 * (COALESCE(h.circulating, (0)::bigint))::numeric) / (NULLIF(e.circulation_count, 0))::numeric), 1) AS circulating_pct,
    COALESCE(h.holders, (0)::bigint) AS holders,
    fc.fmv_usd,
    (fc.confidence)::text AS confidence
   FROM ((editions e
     LEFT JOIN h ON ((h.edition_key = (e.external_id)::text)))
     LEFT JOIN candy_fmv_current fc ON ((fc.edition_id = e.id)))
  WHERE ((e.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'::uuid) AND (e.set_id = '381ae129-7dc7-47f4-9022-dd9e0fc21e39'::uuid));
CREATE UNIQUE INDEX mv_candy_scarcity_board_external_id_uidx ON public.mv_candy_scarcity_board USING btree (external_id);
REVOKE ALL ON public.mv_candy_scarcity_board FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.mv_candy_scarcity_board TO service_role;
GRANT MAINTAIN ON public.mv_candy_scarcity_board TO anon, authenticated;

CREATE VIEW public.candy_scarcity_board WITH (security_invoker = on) AS
 SELECT external_id,
    player_name,
    edition_name,
    tier,
    is_rainbow,
    circulation_count,
    sealed,
    circulating,
    circulating_pct,
    holders,
    fmv_usd,
    confidence
   FROM mv_candy_scarcity_board;
REVOKE ALL ON public.candy_scarcity_board FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.candy_scarcity_board TO service_role;
