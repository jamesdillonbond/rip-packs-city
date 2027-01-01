-- 2026-12-31 (Cowork cloud; Trevor: "Yes" to a Pinnacle first read).
-- A Pinnacle wallet RPC had never read showed "$0 · 0 Pins" to a signed-out visitor for good: nothing queued a walk.
-- The look-up now queues one (/api/wallet-search), but a walk writes only the pin's id, set-level key and serial; WHICH
-- pin it is comes from the hourly :37 lane and its price from the :09 job. This names and prices one wallet's pins in a
-- single write per row, so the first read ends with a real value.
-- Names follow backfill_pinnacle_wmc_metadata_from_editions' expression. Fill-only on render_id; a pin the catalog does
-- not price stays NULL. Caller: app/api/wallet-backfill-pinnacle/route.ts (first_read) via lib/pinnacle/first-read.ts,
-- at most 500 pins a call.
-- REVERT: revert the route commit first, then DROP FUNCTION public.fill_pinnacle_wallet_pins(text, jsonb);
CREATE FUNCTION public.fill_pinnacle_wallet_pins(p_wallet text, p_map jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET statement_timeout TO '60s'
AS $function$
DECLARE
  c_pinnacle constant uuid := '7dd9dd11-e8b6-45c4-ac99-71331f959714';
  v_filled integer;
  v_priced integer;
BEGIN
  -- Arm 1: pins just named by the caller ({nft_id: {"r": render_id, "s": serial|null}}). Fill-only.
  WITH m AS (
    SELECT j.key AS nft_id, j.value->>'r' AS render_id, (j.value->>'s')::integer AS serial
      FROM jsonb_each(COALESCE(p_map, '{}'::jsonb)) j
     WHERE COALESCE(j.value->>'r', '') <> ''
  ), src AS (
    SELECT m.nft_id, m.render_id, m.serial, c.fmv_usd, c.set_name, c.total_minted, c.thumbnail_url,
           NULLIF(btrim(c.character_name), '') AS title,
           COALESCE(
             CASE cardinality(ch.arr)
               WHEN 0 THEN NULL
               WHEN 1 THEN ch.arr[1]
               ELSE array_to_string(ch.arr[1:cardinality(ch.arr) - 1], ', ')
                    || ' & ' || ch.arr[cardinality(ch.arr)]
             END,
             NULLIF(btrim(c.character_name), '')
           ) AS player
      FROM m
      LEFT JOIN public.pinnacle_catalog c ON c.render_id = m.render_id
      LEFT JOIN LATERAL (
        SELECT ARRAY(
          SELECT btrim(u.x)
            FROM unnest(c.characters) WITH ORDINALITY AS u(x, o)
           WHERE btrim(u.x) <> ''
           ORDER BY u.o
        ) AS arr
      ) ch ON true
  )
  UPDATE public.wallet_moments_cache w
     SET render_id      = s.render_id,
         serial_number  = COALESCE(s.serial, w.serial_number),
         character_name = COALESCE(s.title, w.character_name),
         set_name       = COALESCE(s.set_name, w.set_name),
         mint_count     = COALESCE(s.total_minted, w.mint_count),
         image_url      = COALESCE(s.thumbnail_url, w.image_url),
         player_name    = CASE WHEN w.player_name IS NULL OR w.player_name = 'Unknown'
                               THEN COALESCE(s.player, w.player_name) ELSE w.player_name END,
         fmv_usd        = s.fmv_usd
    FROM src s
   WHERE w.wallet_address = p_wallet
     AND w.collection_id = c_pinnacle
     AND w.moment_id = s.nft_id
     AND w.render_id IS NULL;
  GET DIAGNOSTICS v_filled = ROW_COUNT;

  -- Arm 2: pins the hourly lane named meanwhile, which it leaves unpriced until the :09 price job.
  UPDATE public.wallet_moments_cache w
     SET fmv_usd = c.fmv_usd
    FROM public.pinnacle_catalog c
   WHERE w.wallet_address = p_wallet
     AND w.collection_id = c_pinnacle
     AND w.render_id = c.render_id
     AND w.fmv_usd IS NULL
     AND c.fmv_usd IS NOT NULL;
  GET DIAGNOSTICS v_priced = ROW_COUNT;

  RETURN v_filled + v_priced;
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.fill_pinnacle_wallet_pins(text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fill_pinnacle_wallet_pins(text, jsonb) TO service_role;
