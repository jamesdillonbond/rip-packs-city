-- DB invariant: public.write_pinnacle_first_read(text, jsonb) — stores one wallet's pins during its first read
-- (/api/wallet-backfill-pinnacle, first_read) from the chain's [nft_id, edition_id, serial]. Pinned properties:
--   · a pin lands complete in one write: key, render, names, set, tier, mint count, image AND price;
--   · serial 0 is "no serial" (NULL), and a pin the catalog does not price stays NULL, never 0;
--   · an edition the catalog lacks is still stored (the wallet holds it), unnamed, for the hourly lane;
--   · a row another walk wrote is finished, never undone; a complete row is not rewritten;
--   · scoped to the wallet and to Pinnacle; a repeated id in one batch is one row.
--
-- The function DDL below is a VERBATIM copy of the committed migration;
-- __tests__/db-invariants-drift-guard.test.ts fails CI if this copy drifts from it.
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE TABLE wallet_moments_cache (
  wallet_address text, collection_id uuid, moment_id text, edition_key text, render_id text, serial_number integer,
  character_name text, player_name text, set_name text, tier text, mint_count integer, image_url text, fmv_usd numeric,
  last_seen_at timestamptz, UNIQUE (wallet_address, collection_id, moment_id)
);
CREATE TABLE pinnacle_catalog (
  render_id text PRIMARY KEY, edition_id text UNIQUE, legacy_edition_key text, character_name text, characters text[],
  set_name text, total_minted integer, thumbnail_url text, fmv_usd numeric
);
CREATE TABLE pinnacle_editions (edition_key text, set_name text, variant_type text, mint_count integer);

-- >>> BEGIN verbatim write_pinnacle_first_read (keep byte-identical to the migration) >>>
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
-- <<< END verbatim write_pinnacle_first_read <<<

INSERT INTO pinnacle_catalog VALUES
  ('r1', '11', 'K:1', ' Simba & Friends ', ARRAY['Simba', 'Timon', ' Pumbaa '], 'Lion King', 500, 'http://i/1', 12.5),
  ('r2', '12', 'K:2', 'Magic Lamp', ARRAY[]::text[], 'Objects', NULL, 'http://i/2', NULL);
INSERT INTO pinnacle_editions VALUES ('K:1', 'set-level', 'Golden', 9), ('K:2', 'set-level', 'Standard', 77);
INSERT INTO wallet_moments_cache (wallet_address, collection_id, moment_id, edition_key, render_id, serial_number, player_name, set_name, fmv_usd) VALUES
  ('0xa', '7dd9dd11-e8b6-45c4-ac99-71331f959714', '4', 'K:1', NULL, 7, 'Unknown', 'set-level', NULL),
  ('0xa', '7dd9dd11-e8b6-45c4-ac99-71331f959714', '5', 'K:1', 'r1', 8, 'Kept', 'Lion King', 99),
  ('0xb', '7dd9dd11-e8b6-45c4-ac99-71331f959714', '1', NULL, NULL, NULL, NULL, NULL, NULL),
  ('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '1', NULL, NULL, NULL, NULL, NULL, NULL);

SELECT _assert_eq(
  write_pinnacle_first_read('0xa', '[["1","11","3"],["1","11","3"],[2,12,0],["3","999","0"],["4","11","0"],["5","11","8"]]')::text,
  '4', 'three new pins and one finished; the repeated id is one row and the complete row (5) is not rewritten');

CREATE TEMP VIEW pin AS SELECT *, concat_ws('|', edition_key, render_id, COALESCE(serial_number::text, 'null'), character_name, player_name, set_name, tier, mint_count, image_url, COALESCE(fmv_usd::text, 'null')) AS r
  FROM wallet_moments_cache WHERE wallet_address = '0xa' AND collection_id = '7dd9dd11-e8b6-45c4-ac99-71331f959714';
SELECT _assert_eq((SELECT r FROM pin WHERE moment_id = '1'),
  'K:1|r1|3|Simba & Friends|Simba, Timon & Pumbaa|Lion King|Golden|500|http://i/1|12.5', 'a new pin lands complete');
SELECT _assert_eq((SELECT r FROM pin WHERE moment_id = '2'),
  'K:2|r2|null|Magic Lamp|Magic Lamp|Objects|Standard|77|http://i/2|null', 'serial 0 and no price are NULL, never 0; an object pin reads as its title');
SELECT _assert_eq((SELECT r FROM pin WHERE moment_id = '3'), 'null|null', 'an edition the catalog lacks is stored unnamed and unpriced');
SELECT _assert_eq((SELECT r FROM pin WHERE moment_id = '4'),
  'K:1|r1|7|Simba & Friends|Simba, Timon & Pumbaa|Lion King|Golden|500|http://i/1|12.5', 'a half-written row is finished and keeps its serial');
SELECT _assert_eq((SELECT r FROM pin WHERE moment_id = '5'), 'K:1|r1|8|Kept|Lion King|99', 'a complete row is left alone');
SELECT _assert_eq((SELECT count(*)::text FROM wallet_moments_cache WHERE edition_key IS NOT NULL AND (wallet_address = '0xb' OR collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd')),
  '0', 'another wallet and another collection with the same id are untouched');
SELECT _assert_eq(write_pinnacle_first_read('0xa', '[["1","11","3"],["2","12","0"],["3","999","0"]]')::text, '0', 'a second pass over finished pins writes nothing');
SELECT _assert_eq(write_pinnacle_first_read('0xa', NULL)::text, '0', 'no pins is not an error');

ROLLBACK;
