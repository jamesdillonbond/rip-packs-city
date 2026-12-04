-- 2026-12-04 (~10:45 AM PT): atlas_pack_market.image_url keeps only an https:// URL.
--
-- Atlas returns the literal text "Add a pack art to the Packs tab!" as imageUrl for 10 old Top Shot
-- dists (7871, 7937, 8141, ...), and the ingest stored it as the image. Every pass rewrites the row, so a
-- one-off UPDATE would be undone within the hour: the writer is the fix. A non-https value is now NULL
-- (no image), which the one reader (lib/insights/pack-calendar.ts, https:// only) already treats as absent.
-- The 10 rows clear on the next pass (~hourly); no data write here.
--
-- Body otherwise identical to 20261101022135 (verified against live prosrc 12-04 ~10:40 AM PT).
-- Revert: re-run the CREATE OR REPLACE from 20261101022135 (restores nullif(x->>'imageUrl', '')).

CREATE OR REPLACE FUNCTION public.atlas_pack_market_ingest_page(p_product text, p_body jsonb, p_pass timestamptz)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_n integer;
BEGIN
  INSERT INTO public.atlas_pack_market AS t
    (product, dist_id, dist_uuid, title, tier, image_url, pack_type, dist_type, slots, retail_usd,
     start_time, end_time, low_ask_usd, num_listed, latest_listed_at, last_purchase_usd, avg_sale_usd,
     observed_at, pass_started_at)
  SELECT DISTINCT ON (x->>'id')
         p_product, x->>'id', x->>'uuid', x->>'title', x->>'tier', CASE WHEN x->>'imageUrl' ~* '^https://' THEN x->>'imageUrl' END,
         x->>'packType', x->>'type',
         CASE WHEN x->>'numberOfPackSlots' ~ '^[0-9]+$' THEN (x->>'numberOfPackSlots')::integer END,
         CASE WHEN jsonb_typeof(x->'price') = 'number' THEN (x->>'price')::numeric END,
         CASE WHEN pg_input_is_valid(x->>'startTime', 'timestamptz') THEN (x->>'startTime')::timestamptz END,
         CASE WHEN pg_input_is_valid(x->>'endTime', 'timestamptz') THEN (x->>'endTime')::timestamptz END,
         CASE WHEN x->>'packLowAskCents' ~ '^[0-9]+$' THEN (x->>'packLowAskCents')::numeric / 100 END,
         CASE WHEN x->>'packNumListed' ~ '^[0-9]+$' THEN (x->>'packNumListed')::integer END,
         CASE WHEN pg_input_is_valid(x->>'packLatestListedAt', 'timestamptz') THEN (x->>'packLatestListedAt')::timestamptz END,
         CASE WHEN x->>'packLastPurchasePriceCents' ~ '^[0-9]+$' THEN (x->>'packLastPurchasePriceCents')::numeric / 100 END,
         CASE WHEN x->>'packAverageSalePriceCents' ~ '^[0-9]+$' THEN (x->>'packAverageSalePriceCents')::numeric / 100 END,
         clock_timestamp(), p_pass
    FROM jsonb_array_elements(p_body -> 'distributions') x
   WHERE x->>'id' ~ '^[0-9]+$'
   ORDER BY x->>'id'
  ON CONFLICT (product, dist_id) DO UPDATE
     SET dist_uuid = EXCLUDED.dist_uuid, title = EXCLUDED.title, tier = EXCLUDED.tier,
         image_url = EXCLUDED.image_url, pack_type = EXCLUDED.pack_type, dist_type = EXCLUDED.dist_type,
         slots = EXCLUDED.slots, retail_usd = EXCLUDED.retail_usd, start_time = EXCLUDED.start_time,
         end_time = EXCLUDED.end_time, low_ask_usd = EXCLUDED.low_ask_usd, num_listed = EXCLUDED.num_listed,
         latest_listed_at = EXCLUDED.latest_listed_at, last_purchase_usd = EXCLUDED.last_purchase_usd,
         avg_sale_usd = EXCLUDED.avg_sale_usd, observed_at = EXCLUDED.observed_at,
         pass_started_at = EXCLUDED.pass_started_at
   -- A retried page from an OLDER pass landing late must not roll a newer observation back.
   WHERE EXCLUDED.pass_started_at >= t.pass_started_at;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$function$;

REVOKE ALL ON FUNCTION public.atlas_pack_market_ingest_page(text, jsonb, timestamptz) FROM PUBLIC, anon, authenticated;
