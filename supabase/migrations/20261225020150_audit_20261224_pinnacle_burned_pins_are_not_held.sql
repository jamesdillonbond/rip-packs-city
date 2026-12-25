-- audit_20261224_pinnacle_burned_pins_are_not_held
--
-- A burned pin still counted as somebody's. Measured 2026-12-24 ~6 PM PT:
--   * mv_pinnacle_render_owners credited 20,336 burned copies on 838 pins to the wallet that burned them (one wallet
--     listed with 141 copies of the Lady pin had burned 129).
--   * wallet_moments_cache still held 3,355 burned pins across 31 wallets, about $4,232 of FMV on their totals.
--
-- THIS FILE (the owner map is swapped in by the next one, once it is filled):
--   mv_pinnacle_render_owners_next: burned copies move to owner 'burned', is_system. They stay in the map on purpose:
--     the pages publish a list only at 95 % coverage of total_minted, and dropping them outright would have taken the
--     list off 147 of the 1,517 pins that have one. Every reader already filters is_system from collectors.
--   get_pinnacle_pin_top_owners: burned copies apart from system copies (`burned_copies`).
--   purge_burned_pinnacle_wmc(since, cap): deletes the cached rows of burned pins, one wallet per statement so
--     rpc_delete_guard stays armed. Called by the pinnacle-burns lane. The cache is rebuilt from the chain.
--   get_pinnacle_spares(wallet, limit): copies past the first of the pins The Forge's rules allow.
-- Test: supabase/tests/pinnacle_burned_pins_are_not_held.sql
--
-- anon-exec: unchanged (get_pinnacle_pin_top_owners) — CREATE OR REPLACE of an existing fn; ACL preserved, verified anon=false.
-- anon-exec: revoked (purge_burned_pinnacle_wmc) — new maintenance fn; REVOKE below.
-- anon-exec: revoked (get_pinnacle_spares) — new read fn, service_role only (its route reads it); REVOKE below.
--
-- REVERT: drop materialized view public.mv_pinnacle_render_owners_next (before the swap);
--   drop function public.purge_burned_pinnacle_wmc(timestamptz, integer); drop function public.get_pinnacle_spares(text, integer);
--   re-run get_pinnacle_pin_top_owners from 20261027022819.

SET LOCAL lock_timeout = '3s';

CREATE MATERIALIZED VIEW IF NOT EXISTS public.mv_pinnacle_render_owners_next
 AS
WITH cur AS (
  SELECT me.render_id,
         -- A destroyed pin has no owner. It stays in the map under 'burned', so the pages' coverage gate (copies whose
         -- fate RPC knows, over copies minted) does not drop below 95 % because collectors burned some.
         CASE WHEN bu.nft_id IS NOT NULL THEN 'burned'
              ELSE lower(CASE WHEN ls.sold_at > os.observed_at THEN ls.buyer_address ELSE os.owner END) END AS owner
    FROM public.pinnacle_mint_events me
    LEFT JOIN public.pinnacle_burn_events bu ON bu.nft_id = me.nft_id
    LEFT JOIN public.pinnacle_ownership_snapshots os ON os.nft_id = me.nft_id
    LEFT JOIN LATERAL (
      SELECT s.buyer_address, s.sold_at
        FROM public.pinnacle_sales s
       WHERE s.nft_id = me.nft_id AND s.buyer_address IS NOT NULL
       ORDER BY s.sold_at DESC
       LIMIT 1
    ) ls ON true
   WHERE me.render_id IS NOT NULL
)
SELECT cur.render_id,
       cur.owner,
       count(*)::int AS copies,
       (cur.owner = 'burned' OR EXISTS (SELECT 1 FROM public.flowty_excluded_addresses x WHERE lower(x.address) = cur.owner)) AS is_system
  FROM cur
 WHERE cur.owner IS NOT NULL
 GROUP BY cur.render_id, cur.owner
WITH NO DATA;

CREATE UNIQUE INDEX IF NOT EXISTS mv_pinnacle_render_owners_next_key ON public.mv_pinnacle_render_owners_next (render_id, owner);
REVOKE ALL ON public.mv_pinnacle_render_owners_next FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.mv_pinnacle_render_owners_next TO service_role;
COMMENT ON MATERIALIZED VIEW public.mv_pinnacle_render_owners_next IS
  'Disney Pinnacle: current owner counts per render (pin), for mints since the spork floor (pinnacle_mint_events). owner = latest sale buyer when newer than the ownership snapshot, else the snapshot owner; ''burned'' for a copy in pinnacle_burn_events. is_system = burned or flowty_excluded_addresses (custodian stock, NFTLocker): counts toward coverage, never a collector. Refreshed every 3 h (refresh_pinnacle_render_owners). 2026-10-26, burned copies 2026-12-24.';

CREATE OR REPLACE FUNCTION public.get_pinnacle_pin_top_owners(p_render_id text, p_limit integer DEFAULT 10)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = public
AS $fn$
  WITH pin AS (
    SELECT pc.render_id, pc.total_minted FROM public.pinnacle_catalog pc WHERE pc.render_id = p_render_id
  ), o AS (
    SELECT m.owner, m.copies, m.is_system FROM public.mv_pinnacle_render_owners m WHERE m.render_id = p_render_id
  ), top AS (
    SELECT o.owner, o.copies FROM o WHERE NOT o.is_system
     ORDER BY o.copies DESC, o.owner
     LIMIT LEAST(GREATEST(COALESCE(p_limit, 10), 1), 50)
  )
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM pin) THEN NULL ELSE jsonb_build_object(
    'total_minted', (SELECT total_minted FROM pin),
    -- copies whose fate is known: held by a collector, held by a system account, or burned
    'seen_copies', COALESCE((SELECT sum(copies) FROM o), 0),
    'system_copies', COALESCE((SELECT sum(copies) FROM o WHERE is_system AND owner <> 'burned'), 0),
    'burned_copies', COALESCE((SELECT sum(copies) FROM o WHERE owner = 'burned'), 0),
    'holders', (SELECT count(*) FROM o WHERE NOT is_system),
    'owners', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('wallet', t.owner, 'username', wu.username, 'copies', t.copies)
                       ORDER BY t.copies DESC, t.owner)
        FROM top t LEFT JOIN public.wallet_usernames wu ON wu.wallet_addr = t.owner), '[]'::jsonb)
  ) END
$fn$;

CREATE OR REPLACE FUNCTION public.purge_burned_pinnacle_wmc(p_since timestamptz DEFAULT now() - interval '3 days', p_max_rows integer DEFAULT 5000)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO 'public', 'pg_temp'
AS $fn$
DECLARE
  k_pinnacle constant uuid := '7dd9dd11-e8b6-45c4-ac99-71331f959714';
  v_rows integer;
  v_wallets text[];
  v_wallet text;
  v_n integer;
  v_deleted integer := 0;
BEGIN
  IF p_since IS NULL OR p_max_rows IS NULL OR p_max_rows < 1 THEN
    RAISE EXCEPTION 'purge_burned_pinnacle_wmc: bad arguments' USING ERRCODE = '22023';
  END IF;
  SELECT count(*)::int, array_agg(DISTINCT w.wallet_address) INTO v_rows, v_wallets
    FROM pinnacle_burn_events b
    JOIN wallet_moments_cache w ON w.moment_id = b.nft_id AND w.collection_id = k_pinnacle
   WHERE b.burned_at >= p_since;
  IF v_rows > p_max_rows THEN
    RETURN jsonb_build_object('refused', true, 'rows', v_rows, 'deleted', 0, 'wallets', cardinality(v_wallets));
  END IF;
  -- One wallet per statement, so rpc_delete_guard stays armed (it passes single-wallet deletes and blocks a spread).
  FOREACH v_wallet IN ARRAY COALESCE(v_wallets, '{}'::text[]) LOOP
    DELETE FROM wallet_moments_cache w
     USING pinnacle_burn_events b
     WHERE w.wallet_address = v_wallet AND w.collection_id = k_pinnacle
       AND b.nft_id = w.moment_id AND b.burned_at >= p_since;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_deleted := v_deleted + v_n;
  END LOOP;
  RETURN jsonb_build_object('refused', false, 'rows', v_rows, 'deleted', v_deleted, 'wallets', cardinality(COALESCE(v_wallets, '{}'::text[])));
END;
$fn$;

REVOKE EXECUTE ON FUNCTION public.purge_burned_pinnacle_wmc(timestamptz, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_burned_pinnacle_wmc(timestamptz, integer) TO postgres, service_role;

CREATE OR REPLACE FUNCTION public.get_pinnacle_spares(p_wallet text, p_limit integer DEFAULT 40)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path TO 'public', 'pg_temp'
AS $fn$
  WITH mine AS (
    SELECT w.moment_id, w.render_id FROM wallet_moments_cache w
     WHERE w.wallet_address = lower(btrim(p_wallet)) AND w.collection_id = '7dd9dd11-e8b6-45c4-ac99-71331f959714'::uuid
  ), alive AS (
    SELECT m.* FROM mine m WHERE NOT EXISTS (SELECT 1 FROM pinnacle_burn_events b WHERE b.nft_id = m.moment_id)
  ), held AS (
    SELECT render_id, count(*)::int AS copies FROM alive WHERE render_id IS NOT NULL GROUP BY render_id
  ), pins AS (
    -- The edition types Disney Pinnacle's Forge rules leave open, as in get_pinnacle_burn_market.
    SELECT h.render_id, h.copies, h.copies - 1 AS spares, c.character_name, btrim(c.set_name) AS set_name, c.variant, c.edition_type,
           CASE WHEN c.fmv_usd > 0 THEN c.fmv_usd END AS fmv_usd, CASE WHEN c.floor_ask > 0 THEN c.floor_ask END AS ask_usd
      FROM held h JOIN pinnacle_catalog c USING (render_id)
     WHERE c.edition_type NOT IN ('Starter Edition', 'Legendary Edition', 'Genesis Edition')
  ), sp AS (
    SELECT *, COALESCE(ask_usd, fmv_usd) AS price FROM pins WHERE spares > 0
  ), n AS (SELECT LEAST(GREATEST(COALESCE(p_limit, 40), 1), 100) AS k)
  SELECT jsonb_build_object(
    'wallet', lower(btrim(p_wallet)),
    'wallet_indexed', EXISTS (SELECT 1 FROM mine),
    'pins_held', (SELECT count(*) FROM alive),
    'pins_unnamed', (SELECT count(*) FROM alive WHERE render_id IS NULL),
    'pins_allowed', COALESCE((SELECT sum(copies) FROM pins), 0),
    'spares', COALESCE((SELECT sum(spares) FROM sp), 0),
    'spare_designs', (SELECT count(*) FROM sp),
    'spares_fmv_usd', round(COALESCE((SELECT sum(spares * fmv_usd) FROM sp), 0), 2),
    'spares_unpriced', COALESCE((SELECT sum(spares) FROM sp WHERE fmv_usd IS NULL), 0),
    'spares_at_2_or_less', COALESCE((SELECT sum(spares) FROM sp WHERE price <= 2), 0),
    'cheapest', COALESCE((SELECT jsonb_agg(to_jsonb(x) - 'price' ORDER BY x.price NULLS LAST, x.spares DESC, x.render_id)
        FROM (SELECT * FROM sp ORDER BY price NULLS LAST, spares DESC, render_id LIMIT (SELECT k FROM n)) x), '[]'::jsonb),
    'most_valuable', COALESCE((SELECT jsonb_agg(to_jsonb(x) - 'price' ORDER BY x.fmv_usd DESC, x.spares DESC, x.render_id)
        FROM (SELECT * FROM sp WHERE fmv_usd IS NOT NULL ORDER BY fmv_usd DESC, spares DESC, render_id LIMIT (SELECT k FROM n)) x), '[]'::jsonb)
  )
$fn$;

REVOKE EXECUTE ON FUNCTION public.get_pinnacle_spares(text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_pinnacle_spares(text, integer) TO postgres, service_role;
