-- (ingest_pinnacle_burns: its latest definition, 20270101031727.)
-- DB invariant: Disney Pinnacle burn events (2026-12-24) — ingest_pinnacle_burns, pinnacle_sales_fill_render_from_burns,
-- get_pinnacle_burn_board. Bodies VERBATIM from 20261224162911_audit_20261224_pinnacle_burn_events.sql
-- (get_pinnacle_burn_board: its latest definition, audit_20261224_pinnacle_burn_board_chain_height).
--
-- THE PROPERTIES:
--   1. Rows and cursor move together, and only from the height the cursor is at: a second runner or a skipped window
--      raises and writes nothing.
--   2. A pin is destroyed once: a re-offered row is not counted twice.
--   3. Naming is FILL-ONLY: a sale that already has a render_id keeps it, and an uncatalogued burn names nothing.
--   4. The board counts an unpriced pin as unpriced (never $0 of value counted as priced) and returns no wallet address.
-- Runs inside a rolled-back transaction.
BEGIN;
CREATE TABLE public.pinnacle_event_cursors (event_type text PRIMARY KEY, last_processed_height bigint, updated_at timestamptz);
CREATE TABLE public.pinnacle_catalog (render_id text, edition_id text, character_name text, set_name text, variant text, edition_type text,
  is_chaser boolean, fmv_usd numeric, floor_ask numeric);
CREATE TABLE public.pinnacle_sales (id text, nft_id text, render_id text);
CREATE TABLE public.atlas_edition_supply (product text, edition_id text, minted bigint, burned bigint, fetched_at timestamptz);
CREATE TABLE public.pinnacle_burn_events (nft_id text PRIMARY KEY, edition_id text NOT NULL, serial_number bigint, burned_by text,
  tx_hash text NOT NULL, block_height bigint NOT NULL, burned_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now());

CREATE OR REPLACE FUNCTION public.ingest_pinnacle_burns(p_rows jsonb, p_from bigint, p_to bigint)
RETURNS integer
LANGUAGE plpgsql
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  k_event constant text := 'A.edf9df96c92f4595.Pinnacle.NFT.ResourceDestroyed';
  v_at bigint;
  v_n integer := 0;
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from THEN
    RAISE EXCEPTION 'ingest_pinnacle_burns: bad window % .. %', p_from, p_to USING ERRCODE = '22023';
  END IF;
  SELECT last_processed_height INTO v_at FROM pinnacle_event_cursors WHERE event_type = k_event FOR UPDATE;
  IF v_at IS NULL THEN
    RAISE EXCEPTION 'ingest_pinnacle_burns: no cursor row' USING ERRCODE = '22023';
  END IF;
  IF v_at <> p_from - 1 THEN
    RAISE EXCEPTION 'ingest_pinnacle_burns: cursor is at %, the window starts at %', v_at, p_from USING ERRCODE = '55000';
  END IF;

  INSERT INTO pinnacle_burn_events (nft_id, edition_id, serial_number, burned_by, tx_hash, block_height, burned_at)
  SELECT x->>'nft_id', x->>'edition_id', (x->>'serial_number')::bigint, x->>'burned_by', x->>'tx_hash',
         (x->>'block_height')::bigint, (x->>'burned_at')::timestamptz
    FROM jsonb_array_elements(COALESCE(p_rows, '[]'::jsonb)) x
  ON CONFLICT (nft_id) DO NOTHING;
  GET DIAGNOSTICS v_n = ROW_COUNT;

  UPDATE pinnacle_event_cursors SET last_processed_height = p_to, updated_at = now() WHERE event_type = k_event;
  RETURN v_n;
END
$function$;

CREATE OR REPLACE FUNCTION public.pinnacle_sales_fill_render_from_burns()
RETURNS integer
LANGUAGE plpgsql
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_n integer := 0;
BEGIN
  UPDATE pinnacle_sales s
     SET render_id = c.render_id
    FROM pinnacle_burn_events b
    JOIN pinnacle_catalog c ON c.edition_id = b.edition_id
   WHERE s.render_id IS NULL
     AND s.nft_id = b.nft_id
     AND c.render_id IS NOT NULL;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END
$function$;

CREATE OR REPLACE FUNCTION public.get_pinnacle_burn_board(p_limit integer DEFAULT 100)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH b AS (
    SELECT e.edition_id, e.burned_at, e.burned_by, e.block_height,
           c.render_id, c.character_name, btrim(c.set_name) AS set_name, c.variant, c.edition_type, c.is_chaser,
           CASE WHEN c.fmv_usd > 0 THEN c.fmv_usd END AS fmv_usd
      FROM pinnacle_burn_events e
      LEFT JOIN pinnacle_catalog c ON c.edition_id = e.edition_id
  ), cur AS (
    SELECT last_processed_height, updated_at FROM pinnacle_event_cursors
     WHERE event_type = 'A.edf9df96c92f4595.Pinnacle.NFT.ResourceDestroyed'
  ), per AS (
    SELECT edition_id, count(*)::int AS burned, max(burned_at) AS last_burned_at,
           count(*) FILTER (WHERE burned_at > now() - interval '24 hours')::int AS burned_24h
      FROM b GROUP BY edition_id
  ), ranked AS (
    SELECT p.*, c.render_id, c.character_name, btrim(c.set_name) AS set_name, c.variant, c.edition_type, c.is_chaser,
           CASE WHEN c.fmv_usd > 0 THEN c.fmv_usd END AS fmv_usd, CASE WHEN c.floor_ask > 0 THEN c.floor_ask END AS floor_ask_usd,
           s.minted, s.burned AS issuer_burned
      FROM per p
      JOIN pinnacle_catalog c ON c.edition_id = p.edition_id
      LEFT JOIN atlas_edition_supply s ON s.product = 'disney' AND s.edition_id = p.edition_id
     ORDER BY p.burned DESC, c.render_id
     LIMIT greatest(1, least(coalesce(p_limit, 100), 300))
  )
  SELECT jsonb_build_object(
    'read_to_height', (SELECT last_processed_height FROM cur),
    'read_at', (SELECT updated_at FROM cur),
    'chain_height', (SELECT max(last_processed_height) FROM pinnacle_event_cursors),
    'first_burn_at', (SELECT min(burned_at) FROM b),
    'last_burn_at', (SELECT max(burned_at) FROM b),
    'burned', (SELECT count(*) FROM b),
    'burned_24h', (SELECT count(*) FROM b WHERE burned_at > now() - interval '24 hours'),
    'editions', (SELECT count(DISTINCT edition_id) FROM b),
    'wallets', (SELECT count(DISTINCT burned_by) FROM b),
    'priced', (SELECT count(*) FROM b WHERE fmv_usd IS NOT NULL),
    'fmv_usd', (SELECT round(COALESCE(sum(fmv_usd), 0), 2) FROM b),
    'issuer_burned_all_time', (SELECT sum(burned) FROM atlas_edition_supply WHERE product = 'disney'),
    'issuer_counted_at', (SELECT min(fetched_at) FROM atlas_edition_supply WHERE product = 'disney'),
    'days', COALESCE((SELECT jsonb_agg(jsonb_build_object('day', d.day, 'burned', d.n) ORDER BY d.day)
                        FROM (SELECT (burned_at AT TIME ZONE 'America/Los_Angeles')::date AS day, count(*)::int AS n FROM b GROUP BY 1) d), '[]'::jsonb),
    'finishes', COALESCE((SELECT jsonb_agg(jsonb_build_object('finish', f.finish, 'burned', f.n) ORDER BY f.n DESC, f.finish)
                            FROM (SELECT COALESCE(variant, 'Unknown') AS finish, count(*)::int AS n FROM b GROUP BY 1) f), '[]'::jsonb),
    'sets', COALESCE((SELECT jsonb_agg(jsonb_build_object('set_name', t.set_name, 'burned', t.n) ORDER BY t.n DESC, t.set_name)
                        FROM (SELECT set_name, count(*)::int AS n FROM b WHERE set_name IS NOT NULL GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 12) t), '[]'::jsonb),
    'rows', COALESCE((SELECT jsonb_agg(jsonb_build_object(
               'render_id', r.render_id, 'name', r.character_name, 'set_name', r.set_name, 'variant', r.variant,
               'edition_type', r.edition_type, 'is_chaser', r.is_chaser, 'burned', r.burned, 'burned_24h', r.burned_24h,
               'last_burned_at', r.last_burned_at, 'minted', r.minted, 'issuer_burned', r.issuer_burned,
               'fmv_usd', r.fmv_usd, 'floor_ask_usd', r.floor_ask_usd) ORDER BY r.burned DESC, r.render_id)
             FROM ranked r), '[]'::jsonb)
  );
$function$;

INSERT INTO pinnacle_event_cursors VALUES ('A.edf9df96c92f4595.Pinnacle.NFT.ResourceDestroyed', 100, now());
INSERT INTO pinnacle_catalog VALUES ('R1','10','Goofy',' Studio • Set A','Standard','Open Edition',false,2,1),
                                    ('R2','11','Pluto','Studio • Set A','Golden','Open Edition',false,NULL,NULL);
INSERT INTO atlas_edition_supply VALUES ('disney','10',100,7,now()), ('laliga','10',5,5,now());
INSERT INTO pinnacle_sales VALUES ('s1','n1',NULL), ('s2','n2','KEEP'), ('s3','n3',NULL), ('s4','n9',NULL);

DO $$
DECLARE
  rows1 jsonb := '[{"nft_id":"n1","edition_id":"10","serial_number":null,"burned_by":"0xaa","tx_hash":"t1","block_height":101,"burned_at":"2026-12-20T07:30:00Z"},
                   {"nft_id":"n2","edition_id":"11","serial_number":"5","burned_by":"0xaa","tx_hash":"t1","block_height":101,"burned_at":"2026-12-20T09:00:00Z"},
                   {"nft_id":"n3","edition_id":"999","serial_number":null,"burned_by":null,"tx_hash":"t2","block_height":102,"burned_at":"2026-12-20T09:00:00Z"}]';
  b jsonb;
  raised boolean;
BEGIN
  IF ingest_pinnacle_burns(rows1, 101, 200) <> 3 THEN RAISE EXCEPTION 'expected 3 inserted'; END IF;
  IF (SELECT last_processed_height FROM pinnacle_event_cursors) <> 200 THEN RAISE EXCEPTION 'cursor did not follow the write'; END IF;

  raised := false;
  BEGIN PERFORM ingest_pinnacle_burns(rows1, 101, 300); EXCEPTION WHEN OTHERS THEN raised := true; END;
  IF NOT raised THEN RAISE EXCEPTION 'a window that does not start at the cursor must raise'; END IF;
  raised := false;
  BEGIN PERFORM ingest_pinnacle_burns('[]', 250, 300); EXCEPTION WHEN OTHERS THEN
    raised := true;
    -- PostgREST re-runs a 40001 / 40P01 forever; this refusal never succeeds, so it must not carry one (12-31).
    IF SQLSTATE IN ('40001', '40P01') THEN RAISE EXCEPTION 'a refused window asks to be retried'; END IF;
  END;
  IF NOT raised THEN RAISE EXCEPTION 'a gap must raise'; END IF;
  IF (SELECT last_processed_height FROM pinnacle_event_cursors) <> 200 THEN RAISE EXCEPTION 'a refused window moved the cursor'; END IF;
  IF ingest_pinnacle_burns(rows1, 201, 300) <> 0 THEN RAISE EXCEPTION 'a pin burned once was counted again'; END IF;

  IF pinnacle_sales_fill_render_from_burns() <> 1 THEN RAISE EXCEPTION 'expected exactly one sale named'; END IF;
  IF (SELECT render_id FROM pinnacle_sales WHERE id='s1') IS DISTINCT FROM 'R1' THEN RAISE EXCEPTION 's1 not named'; END IF;
  IF (SELECT render_id FROM pinnacle_sales WHERE id='s2') <> 'KEEP' THEN RAISE EXCEPTION 'an existing name was overwritten'; END IF;
  IF (SELECT count(*) FROM pinnacle_sales WHERE render_id IS NULL) <> 2 THEN RAISE EXCEPTION 'an unknown pin was named'; END IF;

  b := get_pinnacle_burn_board(10);
  IF (b->>'burned')::int <> 3 OR (b->>'priced')::int <> 1 OR (b->>'fmv_usd')::numeric <> 2 THEN RAISE EXCEPTION 'totals: %', b; END IF;
  IF jsonb_array_length(b->'rows') <> 2 THEN RAISE EXCEPTION 'rows: %', b->'rows'; END IF;
  IF (b->'rows'->0->>'minted')::int IS DISTINCT FROM 100 THEN RAISE EXCEPTION 'supply must be read for product disney only: %', b->'rows'->0; END IF;
  -- 07:30Z is 11:30 PM PT the day before: days are Pacific.
  IF b->'days'->0->>'day' <> '2026-12-19' THEN RAISE EXCEPTION 'days are not PT: %', b->'days'; END IF;
  IF b::text LIKE '%0xaa%' THEN RAISE EXCEPTION 'a wallet address left the function'; END IF;
END $$;
SELECT '✓ pinnacle burn events: atomic window, once per pin, fill-only naming, PT days, no wallet' AS ok;
ROLLBACK;
