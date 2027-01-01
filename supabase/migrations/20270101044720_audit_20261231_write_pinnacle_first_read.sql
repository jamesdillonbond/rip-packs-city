-- 2026-12-31 (Cowork cloud; Trevor: "Yes" to a Pinnacle first read). Replaces the approach in 20270101041602.
-- MEASURED tonight: the walk reads each pin's traits, ~125 pins per 3 s, and three separate writes then name and price
-- it. An 11,873-pin wallet took 6 min 20 s; a 25,628-pin wallet hit the route's 10-minute wall with no pin priced.
-- Reading only the pin's edition number and serial returns 8,000 pins in about 2 s, and pinnacle_catalog is unique on
-- edition_id. Checked: edition_key = pinnacle_catalog.legacy_edition_key on all 100,674 named wallet rows; 60 of 60
-- sampled pins matched the old walk on key and serial, and 30 of 30 matched their mint record's render_id.
-- This stores those pins complete (key, render, names, set, tier, mint count, image, price) in ONE write each.
-- Names follow backfill_pinnacle_wmc_metadata_from_editions' expression. Caller: app/api/wallet-backfill-pinnacle
-- (first_read) via lib/pinnacle/first-read.ts, at most 1,000 pins a call.
-- REVERT: revert the route commit first, then DROP FUNCTION public.write_pinnacle_first_read(text, jsonb);
CREATE FUNCTION public.write_pinnacle_first_read(p_wallet text, p_pins jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET statement_timeout TO '120s'
AS $function$
DECLARE
  c_pinnacle constant uuid := '7dd9dd11-e8b6-45c4-ac99-71331f959714';
  v_written integer;
BEGIN
  -- p_pins: [[nft_id, edition_id, serial (0 = none)], ...] as the chain answered. Each pin lands complete, in one write.
  WITH p AS (
    SELECT DISTINCT ON (j.v->>0)
           j.v->>0 AS nft_id, j.v->>1 AS edition_id, NULLIF((j.v->>2)::bigint, 0)::integer AS serial
      FROM jsonb_array_elements(COALESCE(p_pins, '[]'::jsonb)) AS j(v)
     WHERE COALESCE(j.v->>0, '') <> ''
  ), src AS (
    SELECT p.nft_id, p.serial, c.render_id, c.legacy_edition_key, c.fmv_usd, c.thumbnail_url,
           COALESCE(c.set_name, pe.set_name) AS set_name,
           COALESCE(c.total_minted, pe.mint_count) AS mint_count,
           pe.variant_type AS tier,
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
      FROM p
      LEFT JOIN public.pinnacle_catalog c ON c.edition_id = p.edition_id
      LEFT JOIN public.pinnacle_editions pe ON pe.edition_key = c.legacy_edition_key
      LEFT JOIN LATERAL (
        SELECT ARRAY(
          SELECT btrim(u.x)
            FROM unnest(c.characters) WITH ORDINALITY AS u(x, o)
           WHERE btrim(u.x) <> ''
           ORDER BY u.o
        ) AS arr
      ) ch ON true
  )
  INSERT INTO public.wallet_moments_cache AS w (
    wallet_address, collection_id, moment_id, edition_key, render_id, serial_number, character_name, player_name,
    set_name, tier, mint_count, image_url, fmv_usd, last_seen_at
  )
  SELECT p_wallet, c_pinnacle, s.nft_id, s.legacy_edition_key, s.render_id, s.serial, s.title, s.player,
         s.set_name, s.tier, s.mint_count, s.thumbnail_url, s.fmv_usd, now()
    FROM src s
  ON CONFLICT (wallet_address, collection_id, moment_id) DO UPDATE
     -- Another walk got here first: finish its row, never undo it.
     SET edition_key    = COALESCE(w.edition_key, excluded.edition_key),
         render_id      = COALESCE(w.render_id, excluded.render_id),
         serial_number  = COALESCE(w.serial_number, excluded.serial_number),
         character_name = COALESCE(excluded.character_name, w.character_name),
         player_name    = COALESCE(NULLIF(w.player_name, 'Unknown'), excluded.player_name),
         set_name       = COALESCE(excluded.set_name, w.set_name),
         tier           = COALESCE(w.tier, excluded.tier),
         mint_count     = COALESCE(excluded.mint_count, w.mint_count),
         image_url      = COALESCE(excluded.image_url, w.image_url),
         fmv_usd        = COALESCE(w.fmv_usd, excluded.fmv_usd)
   WHERE (w.render_id IS NULL AND excluded.render_id IS NOT NULL)
      OR (w.edition_key IS NULL AND excluded.edition_key IS NOT NULL)
      OR (w.fmv_usd IS NULL AND excluded.fmv_usd IS NOT NULL AND w.render_id = excluded.render_id);
  GET DIAGNOSTICS v_written = ROW_COUNT;
  RETURN v_written;
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.write_pinnacle_first_read(text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.write_pinnacle_first_read(text, jsonb) TO service_role;
