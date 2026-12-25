-- 2026 Combat Anthology's cards arrived 2026-12-24 under the name "Panini product 2459". A product is named from
-- collectors' own collections (needs a collector who holds it to be read) or from a named sibling's art directory; a
-- brand-new drop has neither for hours or days. Its cards already say which pack they came from: the art path starts
-- "pack/<pack id>/", and RPC holds that pack's name before the drop.
--
-- Measured 2026-12-24 over the 80 named products this rule can judge: 64 names equal the pack's name without " Packs",
-- including every product since mid-2024; the other 16 (set ids 2077 and below) are older packs worded another way.
-- Pack types whose name is not the product's (FOTL, Craft, Sticker, Hobby, Bonus, Reward) never name one.
--
-- Fills a NULL name only, as before; runs after the sibling rule; same job (rpc-panini-set-sales-cache, every 3 h).
-- anon-exec: unchanged (panini_name_products_from_asset_path) — CREATE OR REPLACE of an existing fn; ACL preserved, read anon=false 2026-12-24.
-- Revert: re-run the body in 20261206185917, then UPDATE public.panini_products SET name = NULL WHERE set_id = 2459;

CREATE OR REPLACE FUNCTION public.panini_name_products_from_asset_path()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_started timestamptz := clock_timestamp();
  v_named   jsonb := '[]'::jsonb;
  v_left    integer;
  r         record;
BEGIN
  FOR r IN
    WITH unnamed AS (
      SELECT p.set_id FROM panini_products p
       WHERE p.name IS NULL AND EXISTS (SELECT 1 FROM panini_editions e WHERE e.product_set_id = p.set_id)
    ), dirs AS (
      SELECT DISTINCT e.product_set_id AS set_id, lower(regexp_replace(e.video_url, '[^/]+$', '')) AS dir
        FROM panini_editions e JOIN unnamed u ON u.set_id = e.product_set_id
       WHERE e.video_url LIKE '%/%'
    ), cand AS (
      SELECT d.set_id, p.name, count(*) AS cards
        FROM dirs d
        JOIN panini_editions e ON lower(regexp_replace(e.video_url, '[^/]+$', '')) = d.dir AND e.product_set_id <> d.set_id
        JOIN panini_products p ON p.set_id = e.product_set_id AND p.name IS NOT NULL
       GROUP BY d.set_id, p.name
    )
    SELECT c.set_id, min(c.name) AS name, sum(c.cards)::integer AS cards
      FROM cand c GROUP BY c.set_id
    HAVING count(*) = 1 AND sum(c.cards) >= 10
  LOOP
    UPDATE panini_products SET name = r.name WHERE set_id = r.set_id AND name IS NULL;
    IF FOUND THEN
      v_named := v_named || jsonb_build_object('set_id', r.set_id, 'name', r.name, 'cards_in_directory', r.cards);
    END IF;
  END LOOP;

  -- 2026-12-24: the pack its cards came out of (at least 10 cards and 80 % of the product's, from one pack).
  FOR r IN
    WITH unnamed AS (
      SELECT p.set_id FROM panini_products p
       WHERE p.name IS NULL AND EXISTS (SELECT 1 FROM panini_editions e WHERE e.product_set_id = p.set_id)
    ), per_pack AS (
      SELECT e.product_set_id AS set_id, substring(e.thumbnail_url from '^pack/(\d+)/') AS pack_id, count(*) AS cards
        FROM panini_editions e JOIN unnamed u ON u.set_id = e.product_set_id
       GROUP BY 1, 2
    ), shares AS (
      SELECT set_id, pack_id, cards, sum(cards) OVER (PARTITION BY set_id) AS total FROM per_pack
    )
    SELECT s.set_id, regexp_replace(btrim(d.name), '\s+Packs?$', '', 'i') AS name, s.cards::integer AS cards
      FROM shares s JOIN panini_pack_drops d ON d.pack_id::text = s.pack_id
     WHERE s.cards >= 10 AND s.cards >= 0.8 * s.total
       AND d.name ~* '\sPacks?$' AND d.name !~* '\m(FOTL|Craft|Sticker|Hobby|Bonus|Reward)\M'
  LOOP
    UPDATE panini_products SET name = r.name WHERE set_id = r.set_id AND name IS NULL AND length(r.name) >= 8;
    IF FOUND THEN
      v_named := v_named || jsonb_build_object('set_id', r.set_id, 'name', r.name, 'cards_from_pack', r.cards);
    END IF;
  END LOOP;

  SELECT count(*) INTO v_left FROM panini_products p
   WHERE p.name IS NULL AND EXISTS (SELECT 1 FROM panini_editions e WHERE e.product_set_id = p.set_id);

  PERFORM public.log_pipeline_run('panini-name-products', v_started, jsonb_array_length(v_named) + v_left,
    jsonb_array_length(v_named), v_left, true, NULL, NULL, NULL, NULL,
    jsonb_build_object('named', v_named, 'still_unnamed_with_cards', v_left));
  RETURN jsonb_build_object('named', v_named, 'still_unnamed_with_cards', v_left);
EXCEPTION WHEN query_canceled OR OTHERS THEN
  PERFORM public.log_pipeline_run('panini-name-products', v_started, 0, 0, 0, false, SQLERRM,
    NULL, NULL, NULL, jsonb_build_object('sqlstate', SQLSTATE));
  RETURN jsonb_build_object('error', SQLERRM);
END;
$function$;
