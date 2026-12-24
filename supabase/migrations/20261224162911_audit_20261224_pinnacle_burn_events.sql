-- audit_20261224: Disney Pinnacle BURNS from the chain (2026-12-24, Cowork cloud; Trevor: "Look at recent native
-- updates and features we should build for").
--
-- WHY. Disney Pinnacle announced The Forge on 12-18 (recast pins for Prisms). Collectors have been destroying pins on
-- chain since 12-17: 27,770 in the week to 12-24 8 AM PT, from 1,467 editions, in batches of up to 50 per transaction
-- (Withdraw + Pinnacle.NFT.ResourceDestroyed; the contract's own OpenEditionNFTBurned event never fires for these).
-- RPC held only the issuer's daily total per edition (atlas_edition_supply.burned), so no burn had a date, and 741
-- sales since 12-10 were stuck with no render_id: the pin was destroyed before any lookup could name it. A burn event
-- carries the pin's editionID, which is pinnacle_catalog.edition_id (unique: 3,204 of 3,204).
--
-- WHAT.
--   pinnacle_burn_events                       one row per destroyed pin.
--   ingest_pinnacle_burns(jsonb, bigint, bigint)  the writer: rows and cursor in ONE transaction, and only from the
--                                              height the caller read, so a crash or a second runner can neither skip
--                                              nor double a window. Returns rows inserted.
--   pinnacle_sales_fill_render_from_burns()    names a sale from its pin's burn. Fill-only (render_id IS NULL).
--   get_pinnacle_burn_board(integer)           the reader behind /insights/pinnacle-burns.
-- The lane is lib/pinnacle/burns-ingest.ts, run by /api/cron/pinnacle-events-ingest (every 15 min).
--
-- Service role only: RLS on, no anon / authenticated grants. No wallet is ever returned by the reader, only a count.
-- REVERT: DROP FUNCTION public.get_pinnacle_burn_board(integer); DROP FUNCTION public.pinnacle_sales_fill_render_from_burns();
--         DROP FUNCTION public.ingest_pinnacle_burns(jsonb, bigint, bigint); DROP TABLE public.pinnacle_burn_events;
--         (new objects only; the cursor row in pinnacle_event_cursors is inert without them)

CREATE TABLE IF NOT EXISTS public.pinnacle_burn_events (
  nft_id text PRIMARY KEY,
  edition_id text NOT NULL,
  serial_number bigint,
  burned_by text,
  tx_hash text NOT NULL,
  block_height bigint NOT NULL,
  burned_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pinnacle_burn_events_burned_at ON public.pinnacle_burn_events (burned_at);
CREATE INDEX IF NOT EXISTS idx_pinnacle_burn_events_edition ON public.pinnacle_burn_events (edition_id);
ALTER TABLE public.pinnacle_burn_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pinnacle_burn_events FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.pinnacle_burn_events TO postgres, service_role;
COMMENT ON TABLE public.pinnacle_burn_events IS
  'One row per Disney Pinnacle pin destroyed on chain (A.edf9df96c92f4595.Pinnacle.NFT.ResourceDestroyed) since block 173929536 (2026-12-10). burned_by = the Withdraw in the same transaction. The reason is not on chain; they began the week The Forge was announced (2026-12-18).';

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
    RAISE EXCEPTION 'ingest_pinnacle_burns: cursor is at %, the window starts at %', v_at, p_from USING ERRCODE = '40001';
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

REVOKE ALL ON FUNCTION public.ingest_pinnacle_burns(jsonb, bigint, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ingest_pinnacle_burns(jsonb, bigint, bigint) TO postgres, service_role;
REVOKE ALL ON FUNCTION public.pinnacle_sales_fill_render_from_burns() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pinnacle_sales_fill_render_from_burns() TO postgres, service_role;
REVOKE ALL ON FUNCTION public.get_pinnacle_burn_board(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_pinnacle_burn_board(integer) TO postgres, service_role;

-- Start one block after a 500,000-block span read in full on 12-24, which holds the first burns (12-10, 46 pins).
INSERT INTO public.pinnacle_event_cursors (event_type, last_processed_height, updated_at)
VALUES ('A.edf9df96c92f4595.Pinnacle.NFT.ResourceDestroyed', 173929535, now())
ON CONFLICT (event_type) DO NOTHING;
