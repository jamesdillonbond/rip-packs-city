-- 2026-12-31: the pack-drops board prices its cards by joining on the name, not by trying a pattern on every edition.
--
-- get_pack_drop_pricing() matched player and set with ILIKE, which cannot be hashed: each card of a drop was tried
-- against all 10,197 Top Shot editions. 300 cards: 1,454 ms and 93,000 blocks; now 54 ms and 8,100. The insights refresh
-- calls it four times every 15 minutes (about 3.1 s each in the edge log), inside the minutes visitor reads are slowest.
--
-- Same rows: 3,504 inputs (every third player name upper-cased, nulls and an unknown player included), EXCEPT both ways
-- empty. No edition name holds %, _ or a backslash, so no pattern was ever in use.
-- anon-exec: unchanged (get_pack_drop_pricing) — CREATE OR REPLACE of an existing fn; read back postgres + service_role only.
-- REVERT: the same statement with "e.player_name ILIKE d.player AND e.set_name ILIKE d.setname" in place of the two lower() lines.

DO $g$ BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.get_pack_drop_pricing(jsonb)'::regprocedure) <> 'e72bb4f36e0bab9cc176b2bf5d1e910a' THEN
    RAISE EXCEPTION 'get_pack_drop_pricing changed since it was read';
  END IF;
END $g$;

CREATE OR REPLACE FUNCTION public.get_pack_drop_pricing(p_eds jsonb)
RETURNS TABLE(player text, setname text, series integer, edition_matches bigint, rpc_fmv_avg numeric, rpc_fmv_min numeric, rpc_fmv_max numeric, confidence text)
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT d.player,
         d.setname,
         d.series,
         COUNT(e.id)              AS edition_matches,
         AVG(lf.fmv_usd)          AS rpc_fmv_avg,
         MIN(lf.fmv_usd)          AS rpc_fmv_min,
         MAX(lf.fmv_usd)          AS rpc_fmv_max,
         MAX(lf.confidence::text) AS confidence
  FROM jsonb_to_recordset(p_eds) AS d(player text, setname text, series int)
  -- lower() = lower(), never ILIKE: an equality can be hashed, a pattern is tried on every edition for every card.
  LEFT JOIN editions e
    ON e.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
   AND e.external_id ~ '^[0-9]+:[0-9]+$'
   AND lower(e.player_name) = lower(d.player)
   AND lower(e.set_name)    = lower(d.setname)
   AND e.series      = d.series
  LEFT JOIN LATERAL (
    SELECT fs.fmv_usd, fs.confidence
    FROM fmv_snapshots fs
    WHERE fs.edition_id = e.id
    ORDER BY fs.computed_at DESC
    LIMIT 1
  ) lf ON true
  GROUP BY d.player, d.setname, d.series;
$function$;
