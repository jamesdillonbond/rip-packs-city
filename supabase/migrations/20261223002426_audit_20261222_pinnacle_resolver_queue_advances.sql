-- 2026-12-22 ~4:23 PM PT (Claude Code cloud; Trevor: "Keep going").
-- Pinnacle resolver, part 5: THE QUEUE ADVANCES. Handoff 2026-12-22 data-quality (Pinnacle sales without a pin), item 2.
--
-- MEASURED. Every leg of pinnacle_get_unresolved_batch_v2 orders by nft_id, a key that never changes, and nothing
-- recorded a failed attempt. So the same first p_limit Pins were offered on every run: the six newest
-- pinnacle-nft-resolver runs each read 100 sales (source_counts {"sales":100}), resolved 0 and logged ok:true;
-- 93 of 105 runs on 12-22 wrote nothing. Probing with the resolver's own script, positions 10/50/100 were borrow_nil,
-- while 7 of 18 sampled Pins PAST position 100 resolved at once and were never asked for. The 665 unresolved
-- sales also filled every batch, so the trade and wmc legs (146,618 + 113,949 unmapped rows) never got a slot.
--
-- CHANGE. A new table, pinnacle_resolver_attempts (nft_id, attempts, last_attempt_at). Each call records the Pins
-- it RETURNS, and a Pin attempted in the last 6 h is skipped by EVERY leg, so the batch moves on to the next Pins and
-- the lower legs get room once a pass is done. Leg ORDER, the cross-leg dedup and every hint rule are unchanged
-- (supabase/tests/pinnacle_get_unresolved_batch_v2.sql pins all of them, plus 7 new back-off assertions, two of them
-- proved by planted defects). The function becomes VOLATILE because it now writes; its only caller,
-- supabase/functions/pinnacle-nft-resolver, uses supabase.rpc (POST). The pool read is cheap: all 665 unresolved
-- sales come off idx_pinnacle_sales_unresolved_nft in 660 buffers / 2.6 ms.
-- Not done here (handoff items 1 and 3): filling render_id from earlier sales of the same NFT, and the resolver
-- logging ok:true on a 100-read / 0-resolved run.
--
-- anon-exec: unchanged (pinnacle_get_unresolved_batch_v2) — CREATE OR REPLACE keeps the ACL {postgres,service_role}.
-- REVERT: re-apply the body from 20260822220000_pinnacle_resolver_ownership_hint_leg.sql (STABLE; re-read live prosrc
--   first), then DROP TABLE public.pinnacle_resolver_attempts.
DO $guard$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.pinnacle_get_unresolved_batch_v2(integer)'::regprocedure)
       IS DISTINCT FROM 'bd31d242f6f4d74ac2d7b17d058f0916' THEN
    RAISE EXCEPTION 'pinnacle_get_unresolved_batch_v2 changed since 20260822220000; re-read live prosrc before replacing';
  END IF;
END
$guard$;

CREATE TABLE public.pinnacle_resolver_attempts (
  nft_id          text PRIMARY KEY,
  attempts        integer NOT NULL,
  last_attempt_at timestamptz NOT NULL
);
COMMENT ON TABLE public.pinnacle_resolver_attempts IS
  'One row per Pin offered by pinnacle_get_unresolved_batch_v2: how many times, and when last. A Pin attempted in the last 6 h is skipped so the resolver queue advances (2026-12-22).';
ALTER TABLE public.pinnacle_resolver_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pinnacle_resolver_attempts FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.pinnacle_get_unresolved_batch_v2(p_limit integer DEFAULT 50)
 RETURNS TABLE(nft_id text, source text, hint_address text)
 LANGUAGE sql
 VOLATILE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH
  recent AS MATERIALIZED (
    SELECT ra.nft_id FROM pinnacle_resolver_attempts ra
    WHERE ra.last_attempt_at > now() - interval '6 hours'
  ),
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
      AND NOT EXISTS (SELECT 1 FROM recent r WHERE r.nft_id = ps.nft_id)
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
      AND NOT EXISTS (SELECT 1 FROM recent r WHERE r.nft_id = ps.nft_id)
      AND NOT EXISTS (SELECT 1 FROM sales_targets st WHERE st.nft_id = ps.nft_id)
    ORDER BY ps.nft_id, ps.sold_at DESC
    LIMIT p_limit
  ),
  trade_targets AS (
    SELECT DISTINCT ON (t.nft_id)
      t.nft_id,
      'trade'::text AS source,
      t.to_wallet AS hint_address,
      t.traded_at
    FROM pinnacle_trade_events t
    WHERE t.edition_id IS NULL
      AND t.nft_id IS NOT NULL
      AND t.to_wallet IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM pinnacle_nft_map m WHERE m.nft_id = t.nft_id)
      AND NOT EXISTS (SELECT 1 FROM recent r WHERE r.nft_id = t.nft_id)
      AND NOT EXISTS (SELECT 1 FROM sales_targets st WHERE st.nft_id = t.nft_id)
      AND NOT EXISTS (SELECT 1 FROM sales_owner_targets so WHERE so.nft_id = t.nft_id)
    ORDER BY t.nft_id, t.traded_at DESC
    LIMIT p_limit
  ),
  wmc_targets AS (
    SELECT
      wmc.moment_id AS nft_id,
      'wmc'::text AS source,
      wmc.wallet_address AS hint_address
    FROM wallet_moments_cache wmc
    WHERE wmc.collection_id = (SELECT id FROM collections WHERE slug = 'disney_pinnacle')
      AND NOT EXISTS (SELECT 1 FROM pinnacle_nft_map m WHERE m.nft_id = wmc.moment_id)
      AND NOT EXISTS (SELECT 1 FROM recent r WHERE r.nft_id = wmc.moment_id)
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
