-- DB invariant: a burned Disney Pinnacle pin is held by nobody (2026-12-24). Three objects, bodies VERBATIM from their
-- migrations: purge_burned_pinnacle_wmc, get_pinnacle_spares, get_pinnacle_pin_top_owners (over the owner map).
--
-- THE PROPERTIES:
--   1. The owner map files a burned copy under 'burned' (is_system), whoever held or last bought it: never a holder,
--      still counted in seen_copies so the pages' 95 % gate holds, and reported apart from system stock;
--      a burn older than RPC's own reading comes out of the system stock, never out of a collector.
--   2. The purge deletes cached rows of burned Pinnacle pins only: not another collection's row with the same id, not a
--      live pin; past p_max_rows it deletes nothing; it works with rpc_delete_guard ARMED (over 3 wallets).
--   3. Spares = copies past the first, of the edition types The Forge's rules allow, burned copies out; an unindexed
--      wallet says so; a pin with no FMV is counted unpriced, never $0.
--   4. What a wallet burned is known even when RPC has not indexed it; `spent` counts only its own last purchase of a
--      pin before the burn, never what somebody else paid, never a sale after it.
-- Runs inside a rolled-back transaction.
BEGIN;
CREATE TABLE public.pinnacle_mint_events (nft_id text, render_id text);
CREATE TABLE public.pinnacle_ownership_snapshots (nft_id text, owner text, observed_at timestamptz);
CREATE TABLE public.pinnacle_sales (nft_id text, buyer_address text, sold_at timestamptz, sale_price_usd numeric);
CREATE TABLE public.pinnacle_burn_events (nft_id text PRIMARY KEY, burned_at timestamptz, burned_by text, edition_id text);
CREATE TABLE public.atlas_edition_supply (product text, edition_id text, burned bigint, fetched_at timestamptz);
CREATE TABLE public.flowty_excluded_addresses (address text);
CREATE TABLE public.wallet_usernames (wallet_addr text, username text);
CREATE TABLE public.pinnacle_catalog (edition_id text, render_id text, total_minted int, character_name text, set_name text, variant text, edition_type text, fmv_usd numeric, floor_ask numeric);
CREATE TABLE public.wallet_moments_cache (wallet_address text, collection_id uuid, moment_id text, render_id text);

-- The guard's rule, as live: a DELETE statement over more than 3 wallets is refused.
CREATE FUNCTION public.zz_guard() RETURNS trigger LANGUAGE plpgsql AS $g$
BEGIN IF (SELECT count(DISTINCT wallet_address) FROM oldtab) > 3 THEN RAISE EXCEPTION 'rpc_delete_guard'; END IF; RETURN NULL; END $g$;
CREATE TRIGGER zz AFTER DELETE ON public.wallet_moments_cache REFERENCING OLD TABLE AS oldtab FOR EACH STATEMENT EXECUTE FUNCTION public.zz_guard();

CREATE MATERIALIZED VIEW public.mv_pinnacle_render_owners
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

CREATE OR REPLACE FUNCTION public.get_pinnacle_pin_top_owners(p_render_id text, p_limit integer DEFAULT 10)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = public
AS $fn$
  WITH pin AS (
    SELECT pc.render_id, pc.edition_id, pc.total_minted FROM public.pinnacle_catalog pc WHERE pc.render_id = p_render_id
  ), o AS (
    SELECT m.owner, m.copies, m.is_system FROM public.mv_pinnacle_render_owners m WHERE m.render_id = p_render_id
  ), n AS (
    SELECT COALESCE(sum(copies) FILTER (WHERE is_system AND owner <> 'burned'), 0) AS system,
           COALESCE(sum(copies) FILTER (WHERE owner = 'burned'), 0) AS burned FROM o
  ), old AS (
    -- Copies burned before RPC began reading burns (2026-12-10): the issuer's all-time count less every burn RPC has
    -- read. The map still has them with Disney Pinnacle's own accounts, never with a collector: on all 1,517 pins that
    -- rank owners they fit inside the system copies (2026-12-24).
    SELECT LEAST(n.system, GREATEST(COALESCE((
             SELECT s.burned - (SELECT count(*) FROM public.pinnacle_burn_events e WHERE e.edition_id = pin.edition_id AND e.burned_at <= s.fetched_at)
               FROM pin JOIN public.atlas_edition_supply s ON s.product = 'disney' AND s.edition_id = pin.edition_id), 0), 0)) AS copies
      FROM n
  ), top AS (
    SELECT o.owner, o.copies FROM o WHERE NOT o.is_system
     ORDER BY o.copies DESC, o.owner
     LIMIT LEAST(GREATEST(COALESCE(p_limit, 10), 1), 50)
  )
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM pin) THEN NULL ELSE jsonb_build_object(
    'total_minted', (SELECT total_minted FROM pin),
    -- copies whose fate is known: held by a collector, held by a system account, or burned
    'seen_copies', COALESCE((SELECT sum(copies) FROM o), 0),
    'system_copies', (SELECT n.system - old.copies FROM n, old),
    'burned_copies', (SELECT n.burned + old.copies FROM n, old),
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
  ), burns AS (
    -- What this wallet has burned. `paid` is its own last purchase of that pin before the burn; NULL when the pin came
    -- from a pack or a trade.
    SELECT b.edition_id, b.burned_at, CASE WHEN c.fmv_usd > 0 THEN c.fmv_usd END AS fmv_usd,
           CASE WHEN s.buyer_address = b.burned_by THEN s.sale_price_usd END AS paid
      FROM pinnacle_burn_events b
      LEFT JOIN pinnacle_catalog c ON c.edition_id = b.edition_id
      LEFT JOIN LATERAL (
        SELECT ps.buyer_address, ps.sale_price_usd FROM pinnacle_sales ps
         WHERE ps.nft_id = b.nft_id AND ps.sale_price_usd > 0 AND ps.sold_at <= b.burned_at
         ORDER BY ps.sold_at DESC LIMIT 1) s ON true
     WHERE b.burned_by = lower(btrim(p_wallet))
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
    'burned', (SELECT jsonb_build_object('pins', count(*), 'designs', count(DISTINCT edition_id), 'first_at', min(burned_at), 'last_at', max(burned_at),
        'fmv_usd', round(COALESCE(sum(fmv_usd), 0), 2), 'unpriced', count(*) FILTER (WHERE fmv_usd IS NULL),
        'bought', count(paid), 'spent_usd', round(COALESCE(sum(paid), 0), 2)) FROM burns),
    'cheapest', COALESCE((SELECT jsonb_agg(to_jsonb(x) - 'price' ORDER BY x.price NULLS LAST, x.spares DESC, x.render_id)
        FROM (SELECT * FROM sp ORDER BY price NULLS LAST, spares DESC, render_id LIMIT (SELECT k FROM n)) x), '[]'::jsonb),
    'most_valuable', COALESCE((SELECT jsonb_agg(to_jsonb(x) - 'price' ORDER BY x.fmv_usd DESC, x.spares DESC, x.render_id)
        FROM (SELECT * FROM sp WHERE fmv_usd IS NOT NULL ORDER BY fmv_usd DESC, spares DESC, render_id LIMIT (SELECT k FROM n)) x), '[]'::jsonb)
  )
$fn$;

\set PIN '''7dd9dd11-e8b6-45c4-ac99-71331f959714'''
INSERT INTO public.pinnacle_catalog VALUES
  ('1', 'A', 5, 'Goofy', ' Set ', 'Standard', 'Open Edition', 1, 2), ('2', 'B', 10, 'Minnie', 'Set', 'Golden', 'Open Edition', 5, NULL),
  ('3', 'C', 9, 'Pluto', 'Set', 'Standard', 'Limited Edition', NULL, NULL), ('4', 'S', 9, 'Donald', 'Set', 'Standard', 'Starter Edition', 9, 9);
-- 1: five copies of A: one held, one held by a system account, one sold later than its snapshot, two burned (one never snapshotted)
INSERT INTO public.pinnacle_mint_events SELECT i::text, 'A' FROM generate_series(1, 5) i;
INSERT INTO public.pinnacle_ownership_snapshots VALUES ('1','0xAA','2026-12-01'), ('2','0xSYS','2026-12-01'), ('3','0xAA','2026-12-01'), ('4','0xAA','2026-12-01');
INSERT INTO public.pinnacle_sales VALUES ('3','0xbb','2026-12-10'), ('4','0xbb','2026-12-10');
INSERT INTO public.flowty_excluded_addresses VALUES ('0xSYS');
INSERT INTO public.pinnacle_burn_events VALUES ('4','2026-12-20'), ('5','2026-12-20');
REFRESH MATERIALIZED VIEW public.mv_pinnacle_render_owners;
SELECT _assert_eq((SELECT string_agg(owner || ':' || copies || ':' || is_system, ' ' ORDER BY owner) FROM public.mv_pinnacle_render_owners), '0xaa:1:false 0xbb:1:false 0xsys:1:true burned:2:true', 'a burned copy belongs to nobody');
SELECT _assert_eq((SELECT (j->>'seen_copies') || '/' || (j->>'system_copies') || '/' || (j->>'burned_copies') || '/' || (j->>'holders') || '/' || jsonb_array_length(j->'owners') FROM public.get_pinnacle_pin_top_owners('A') j), '5/1/2/2/2', 'coverage keeps burned copies; holders do not');
-- The issuer counts 3 burned, RPC has read 2 of them: the third was the system account's copy. More than it holds is capped.
UPDATE public.pinnacle_burn_events SET edition_id = '1';
INSERT INTO public.atlas_edition_supply VALUES ('disney', '1', 3, '2026-12-24'), ('laliga', '1', 99, '2026-12-24');
SELECT _assert_eq((SELECT (j->>'seen_copies') || '/' || (j->>'system_copies') || '/' || (j->>'burned_copies') || '/' || (j->>'holders') FROM public.get_pinnacle_pin_top_owners('A') j), '5/0/3/2', 'a burn before RPC read burns is not unsold stock');
UPDATE public.atlas_edition_supply SET burned = 40;
SELECT _assert_eq((SELECT (j->>'system_copies') || '/' || (j->>'burned_copies') || '/' || (j->>'holders') FROM public.get_pinnacle_pin_top_owners('A') j), '0/3/2', 'never below zero, never out of a collector');
UPDATE public.atlas_edition_supply SET burned = 0;
SELECT _assert_eq((SELECT (j->>'system_copies') || '/' || (j->>'burned_copies') FROM public.get_pinnacle_pin_top_owners('A') j), '1/2', 'an issuer count behind the chain changes nothing');

-- 2: four wallets with a burned pin each, one live pin, one other collection's row with a burned id
INSERT INTO public.pinnacle_burn_events SELECT 'b' || i, '2026-12-23' FROM generate_series(1, 4) i;
INSERT INTO public.wallet_moments_cache SELECT '0xw' || i, :PIN::uuid, 'b' || i, 'A' FROM generate_series(1, 4) i;
INSERT INTO public.wallet_moments_cache VALUES ('0xw1', :PIN::uuid, 'live', 'A'), ('0xw1', '95f28a17-224a-4025-96ad-adf8a4c63bfd', 'b1', NULL);
SELECT _assert_eq(public.purge_burned_pinnacle_wmc('2026-12-01', 3)::text, '{"rows": 4, "deleted": 0, "refused": true, "wallets": 4}', 'past the cap nothing is deleted');
SELECT _assert_eq((SELECT count(*)::text FROM public.wallet_moments_cache), '6', 'refused means untouched');
SELECT _assert_eq(public.purge_burned_pinnacle_wmc('2026-12-24')::text, '{"rows": 0, "deleted": 0, "refused": false, "wallets": 0}', 'nothing burned since then');
SELECT _assert_eq(public.purge_burned_pinnacle_wmc('2026-12-01')::text, '{"rows": 4, "deleted": 4, "refused": false, "wallets": 4}', 'every burned row, guard armed');
SELECT _assert_eq((SELECT string_agg(moment_id, ',' ORDER BY moment_id) FROM public.wallet_moments_cache), 'b1,live', 'the live pin and the other collection stay');

-- 3
INSERT INTO public.wallet_moments_cache VALUES
  ('0xme', :PIN::uuid, 'm1', 'A'), ('0xme', :PIN::uuid, 'm2', 'A'), ('0xme', :PIN::uuid, 'm3', 'A'), ('0xme', :PIN::uuid, '5', 'A'),
  ('0xme', :PIN::uuid, 'm4', 'B'), ('0xme', :PIN::uuid, 'm5', 'B'), ('0xme', :PIN::uuid, 'm6', 'C'), ('0xme', :PIN::uuid, 'm7', 'C'),
  ('0xme', :PIN::uuid, 'm8', 'S'), ('0xme', :PIN::uuid, 'm9', 'S'), ('0xme', :PIN::uuid, 'm10', NULL);
CREATE TEMP TABLE r AS SELECT public.get_pinnacle_spares(' 0xME ') AS j;
SELECT _assert_eq((SELECT (j->>'pins_held') || '/' || (j->>'pins_unnamed') || '/' || (j->>'pins_allowed') || '/' || (j->>'spares') || '/' || (j->>'spare_designs') || '/' || (j->>'spares_fmv_usd') || '/' || (j->>'spares_unpriced') || '/' || (j->>'spares_at_2_or_less') FROM r), '10/1/7/4/3/7.00/1/2', 'burned copy, Starter pins and first copies out');
SELECT _assert_eq((SELECT string_agg((x->>'render_id') || (x->>'spares'), ' ') FROM r, jsonb_array_elements(j->'cheapest') x), 'A2 B1 C1', 'cheapest first, unpriced last');
SELECT _assert_eq((SELECT string_agg(x->>'render_id', ' ') FROM r, jsonb_array_elements(j->'most_valuable') x), 'B A', 'most valuable first, unpriced absent');
SELECT _assert_eq((public.get_pinnacle_spares('0xnobody')->>'wallet_indexed'), 'false', 'an unread wallet is unknown, not empty');

-- 4: 0xburn burned five: bought ($3), bought by another (0xzz, $50) then traded over, never sold, sold again after (bad clock), no FMV
INSERT INTO public.pinnacle_burn_events VALUES ('x1','2026-12-20','0xburn','1'), ('x2','2026-12-21','0xburn','1'), ('x3','2026-12-22','0xburn','2'), ('x4','2026-12-22','0xburn','2'), ('x5','2026-12-23','0xburn','3');
INSERT INTO public.pinnacle_sales VALUES ('x1','0xzz','2026-12-01',9), ('x1','0xburn','2026-12-02',3), ('x2','0xburn','2026-12-01',7), ('x2','0xzz','2026-12-02',50), ('x4','0xburn','2026-12-23',8);
SELECT _assert_eq((SELECT (j->>'wallet_indexed') || '/' || (b->>'pins') || '/' || (b->>'designs') || '/' || (b->>'fmv_usd') || '/' || (b->>'unpriced') || '/' || (b->>'bought') || '/' || (b->>'spent_usd') || '/' || left(b->>'last_at', 10)
  FROM public.get_pinnacle_spares('0xBurn') j, LATERAL (SELECT j->'burned' AS b) x), 'false/5/3/12.00/1/1/3.00/2026-12-23', 'burned pins, what they are worth, what this wallet paid');
SELECT _assert_eq((public.get_pinnacle_spares('0xme')->'burned'->>'pins'), '0', 'nobody else burned them');
ROLLBACK;
