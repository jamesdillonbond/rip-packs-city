-- Two Pinnacle reads that took most of ten seconds each, measured 2026-12-31 PT.
--
-- 1. The pack drop calendar asks for the first opening of a Pinnacle pack (lib/insights/pack-calendar.ts firstOpen). With no
--    index that is both per pack and in time order, it walked idx_pinnacle_pack_opens_opened from the oldest opening on: for
--    dist 9071 98,055 openings of other packs, 78,365 blocks, 9.5 s. 81 calls in 24 h, 9.1 s on average, 22.3 s at worst.
--    New index (dist_id, opened_at), 127,564 rows.
--
-- 2. pinnacle_get_unresolved_batch_v2, every 5 minutes: 8.7 s on average over 265 calls in 24 h, one killed. Its trade leg
--    read the whole of pinnacle_trade_events and compared each of 8,948 rows with each of the 4,550 Pins tried in the last
--    6 h (21.5 M comparisons, 8 of 12.2 s). Now every leg looks the attempt up by its primary key, and the trade leg picks the
--    Pins from the unresolved index alone and then reads each one's newest receiver.
--    EXPLAIN (ANALYZE, BUFFERS) as the function plans it: 12.2 s -> 1.1 s; blocks from disk 9,337 -> 943 (blocks already in
--    memory go UP, 1,614 -> 40,269: the index probes). Same Pins and same hint on 3,000 of 3,000 candidates in one snapshot.
--    Leg order, cross-leg dedup, hint rules, the 6 h back-off and the attempts write are unchanged.
-- anon-exec: unchanged (pinnacle_get_unresolved_batch_v2) — CREATE OR REPLACE of an existing fn; ACL preserved (postgres, service_role).
-- Revert: the function block of 20261223002426_audit_20261222_pinnacle_resolver_queue_advances.sql;
--         DROP INDEX public.idx_pinnacle_pack_opens_dist_opened;
SET LOCAL lock_timeout = '3s';

DO $guard$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.pinnacle_get_unresolved_batch_v2(integer)'::regprocedure)
       IS DISTINCT FROM 'b53f506a2bc523a74ed27898401ba066' THEN
    RAISE EXCEPTION 'pinnacle_get_unresolved_batch_v2 changed since 20261223002426; re-read live prosrc before replacing';
  END IF;
END
$guard$;

CREATE OR REPLACE FUNCTION public.pinnacle_get_unresolved_batch_v2(p_limit integer DEFAULT 50)
 RETURNS TABLE(nft_id text, source text, hint_address text)
 LANGUAGE sql
 VOLATILE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH
  sales_targets AS (
    SELECT DISTINCT ON (ps.nft_id)
      ps.nft_id,
      'sales'::text AS source,
      ps.buyer_address AS hint_address,
      ps.sold_at
    FROM pinnacle_sales ps
    WHERE ps.edition_id IS NULL
      AND ps.nft_id IS NOT NULL
      AND ps.buyer_address IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM pinnacle_resolver_attempts ra WHERE ra.nft_id = ps.nft_id AND ra.last_attempt_at > now() - interval '6 hours')
    ORDER BY ps.nft_id, ps.sold_at DESC
    LIMIT p_limit
  ),
  sales_owner_targets AS (
    SELECT DISTINCT ON (ps.nft_id)
      ps.nft_id,
      'sales_owner'::text AS source,
      o.owner AS hint_address,
      ps.sold_at
    FROM pinnacle_sales ps
    JOIN pinnacle_ownership_snapshots o ON o.nft_id = ps.nft_id
    WHERE ps.edition_id IS NULL
      AND ps.nft_id IS NOT NULL
      AND ps.buyer_address IS NULL
      AND o.owner IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM pinnacle_resolver_attempts ra WHERE ra.nft_id = ps.nft_id AND ra.last_attempt_at > now() - interval '6 hours')
      AND NOT EXISTS (SELECT 1 FROM sales_targets st WHERE st.nft_id = ps.nft_id)
    ORDER BY ps.nft_id, ps.sold_at DESC
    LIMIT p_limit
  ),
  trade_targets AS (
    -- The Pins first, from the unresolved index alone and in its order, then each one's newest receiver. Read as rows
    -- this leg scanned the whole table, and compared every row with every recent attempt.
    SELECT k.nft_id, 'trade'::text AS source, l.to_wallet AS hint_address
    FROM (
    SELECT DISTINCT t.nft_id
    FROM pinnacle_trade_events t
    WHERE t.edition_id IS NULL
      AND t.nft_id IS NOT NULL
      AND t.to_wallet IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM pinnacle_nft_map m WHERE m.nft_id = t.nft_id)
      AND NOT EXISTS (SELECT 1 FROM pinnacle_resolver_attempts ra WHERE ra.nft_id = t.nft_id AND ra.last_attempt_at > now() - interval '6 hours')
      AND NOT EXISTS (SELECT 1 FROM sales_targets st WHERE st.nft_id = t.nft_id)
      AND NOT EXISTS (SELECT 1 FROM sales_owner_targets so WHERE so.nft_id = t.nft_id)
    ORDER BY t.nft_id
    LIMIT p_limit
    ) k
    CROSS JOIN LATERAL (
      SELECT t2.to_wallet FROM pinnacle_trade_events t2
      WHERE t2.nft_id = k.nft_id AND t2.edition_id IS NULL AND t2.to_wallet IS NOT NULL
      ORDER BY t2.traded_at DESC
      LIMIT 1
    ) l
    ORDER BY k.nft_id
  ),
  wmc_targets AS (
    SELECT
      wmc.moment_id AS nft_id,
      'wmc'::text AS source,
      wmc.wallet_address AS hint_address
    FROM wallet_moments_cache wmc
    WHERE wmc.collection_id = (SELECT id FROM collections WHERE slug = 'disney_pinnacle')
      AND NOT EXISTS (SELECT 1 FROM pinnacle_nft_map m WHERE m.nft_id = wmc.moment_id)
      AND NOT EXISTS (SELECT 1 FROM pinnacle_resolver_attempts ra WHERE ra.nft_id = wmc.moment_id AND ra.last_attempt_at > now() - interval '6 hours')
      AND NOT EXISTS (SELECT 1 FROM sales_targets st WHERE st.nft_id = wmc.moment_id)
      AND NOT EXISTS (SELECT 1 FROM sales_owner_targets so WHERE so.nft_id = wmc.moment_id)
      AND NOT EXISTS (SELECT 1 FROM trade_targets tt WHERE tt.nft_id = wmc.moment_id)
    LIMIT p_limit
  ),
  batch AS MATERIALIZED (
    SELECT b.nft_id, b.source, b.hint_address, row_number() OVER () AS ord
    FROM (
      SELECT nft_id, source, hint_address FROM sales_targets
      UNION ALL
      SELECT nft_id, source, hint_address FROM sales_owner_targets
      UNION ALL
      SELECT nft_id, source, hint_address FROM trade_targets
      UNION ALL
      SELECT nft_id, source, hint_address FROM wmc_targets
      LIMIT p_limit
    ) b
  ),
  attempted AS (
    INSERT INTO pinnacle_resolver_attempts AS ra (nft_id, attempts, last_attempt_at)
    SELECT DISTINCT b.nft_id, 1, now() FROM batch b WHERE b.hint_address IS NOT NULL
    ON CONFLICT (nft_id) DO UPDATE
      SET attempts = ra.attempts + 1, last_attempt_at = EXCLUDED.last_attempt_at
  )
  SELECT nft_id, source, hint_address FROM batch ORDER BY ord;
$function$;

CREATE INDEX IF NOT EXISTS idx_pinnacle_pack_opens_dist_opened ON public.pinnacle_pack_opens (dist_id, opened_at);
