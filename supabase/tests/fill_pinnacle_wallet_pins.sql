-- DB invariant: public.fill_pinnacle_wallet_pins(text, jsonb) — names and prices one wallet's pins during its
-- first read (/api/wallet-backfill-pinnacle, first_read). Pinned properties:
--   · a pin in the map gets its render_id, catalog names, mint count, image AND price in one write;
--   · fill-only: a row that already has a render_id is never renamed;
--   · scoped to the wallet and to Pinnacle: the same moment_id elsewhere is untouched;
--   · a render the catalog does not price (or does not hold) stays NULL, never 0;
--   · a pin the hourly lane named meanwhile is priced too, and an empty map runs that arm alone;
--   · a serial of null keeps the serial the walk read.
--
-- The function DDL below is a VERBATIM copy of the committed migration;
-- __tests__/db-invariants-drift-guard.test.ts fails CI if this copy drifts from it.
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE TABLE wallet_moments_cache (
  wallet_address text, collection_id uuid, moment_id text, render_id text, serial_number integer,
  character_name text, player_name text, set_name text, mint_count integer, image_url text, fmv_usd numeric,
  UNIQUE (wallet_address, collection_id, moment_id)
);
CREATE TABLE pinnacle_catalog (
  render_id text PRIMARY KEY, character_name text, characters text[], set_name text, total_minted integer,
  thumbnail_url text, fmv_usd numeric
);

-- >>> BEGIN verbatim fill_pinnacle_wallet_pins (keep byte-identical to the migration) >>>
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
-- <<< END verbatim fill_pinnacle_wallet_pins <<<

INSERT INTO pinnacle_catalog VALUES
  ('r1', ' Simba & Friends ', ARRAY['Simba', 'Timon', ' Pumbaa '], 'Lion King', 500, 'http://i/1', 12.5),
  ('r2', 'Magic Lamp', ARRAY[]::text[], 'Objects', 100, 'http://i/2', NULL),
  ('r3', 'Stitch', ARRAY['Stitch'], 'Lilo', 50, 'http://i/3', 3);
INSERT INTO wallet_moments_cache (wallet_address, collection_id, moment_id, render_id, serial_number, character_name, player_name, set_name) VALUES
  ('0xa', '7dd9dd11-e8b6-45c4-ac99-71331f959714', '1', NULL, 7,    NULL, 'Unknown', 'set-level'),
  ('0xa', '7dd9dd11-e8b6-45c4-ac99-71331f959714', '2', NULL, NULL, NULL, NULL, NULL),
  ('0xa', '7dd9dd11-e8b6-45c4-ac99-71331f959714', '3', 'r3', NULL, 'Stitch', 'Stitch', 'Lilo'),
  ('0xa', '7dd9dd11-e8b6-45c4-ac99-71331f959714', '4', NULL, NULL, NULL, NULL, 'set-level'),
  ('0xa', '7dd9dd11-e8b6-45c4-ac99-71331f959714', '5', NULL, NULL, NULL, NULL, NULL),
  ('0xb', '7dd9dd11-e8b6-45c4-ac99-71331f959714', '1', NULL, NULL, NULL, NULL, NULL),
  ('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '1', NULL, NULL, NULL, NULL, NULL);

SELECT _assert_eq(
  fill_pinnacle_wallet_pins('0xa', '{"1":{"r":"r1","s":null},"2":{"r":"r2","s":9},"3":{"r":"r1","s":1},"4":{"r":"gone","s":null}}')::text,
  '4', 'three pins filled (1, 2, 4) and the already-named one (3) priced');

CREATE TEMP VIEW pin AS SELECT * FROM wallet_moments_cache WHERE wallet_address = '0xa' AND collection_id = '7dd9dd11-e8b6-45c4-ac99-71331f959714';
SELECT _assert_eq((SELECT concat_ws('|', render_id, serial_number, character_name, player_name, set_name, mint_count, image_url, fmv_usd) FROM pin WHERE moment_id = '1'),
  'r1|7|Simba & Friends|Simba, Timon & Pumbaa|Lion King|500|http://i/1|12.5', 'named, priced, and the walk''s serial kept');
SELECT _assert_eq((SELECT concat_ws('|', serial_number, player_name, COALESCE(fmv_usd::text, 'null')) FROM pin WHERE moment_id = '2'),
  '9|Magic Lamp|null', 'an unpriced pin stays NULL, never 0; an object pin reads as its title');
SELECT _assert_eq((SELECT concat_ws('|', render_id, character_name, fmv_usd) FROM pin WHERE moment_id = '3'),
  'r3|Stitch|3', 'a pin already named is not renamed, only priced');
SELECT _assert_eq((SELECT concat_ws('|', render_id, set_name, COALESCE(fmv_usd::text, 'null')) FROM pin WHERE moment_id = '4'),
  'gone|set-level|null', 'a render the catalog lacks keeps what the walk wrote');
SELECT _assert_eq((SELECT COALESCE(render_id, 'null') FROM pin WHERE moment_id = '5'), 'null', 'a pin nobody named is left for the hourly lane');
SELECT _assert_eq((SELECT count(*)::text FROM wallet_moments_cache WHERE render_id IS NOT NULL AND (wallet_address = '0xb' OR collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd')),
  '0', 'another wallet and another collection with the same id are untouched');

UPDATE wallet_moments_cache SET render_id = 'r3' WHERE wallet_address = '0xa' AND moment_id = '5';
SELECT _assert_eq(fill_pinnacle_wallet_pins('0xa', '{}')::text, '1', 'an empty map prices a pin named meanwhile');
SELECT _assert_eq(fill_pinnacle_wallet_pins('0xa', NULL)::text, '0', 'nothing left to do, and a NULL map is not an error');

ROLLBACK;
