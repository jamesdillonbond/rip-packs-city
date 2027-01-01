-- DB invariant: get_pack_drop_pricing (2026-12-31). Body VERBATIM from 20270101032819.
--
-- THE PROPERTIES:
--   1. A card matches its editions whatever the case of its name, on player AND set AND series, base editions only.
--   2. The price is each edition's LATEST snapshot; average, lowest and highest are over the matched editions.
--   3. A card nothing matches comes back with 0 matches and no price, never missing and never $0.
--   4. A % or _ in a name is a character, not a pattern.
-- Runs inside a rolled-back transaction.
BEGIN;
CREATE TABLE public.editions (id uuid PRIMARY KEY, collection_id uuid, external_id text, player_name text, set_name text, series int);
CREATE TABLE public.fmv_snapshots (edition_id uuid, fmv_usd numeric, confidence text, computed_at timestamptz);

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

INSERT INTO public.editions VALUES
  ('00000000-0000-0000-0000-000000000001', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '1:1',     'Test Player', 'Base Set', 2),
  ('00000000-0000-0000-0000-000000000002', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '1:2',     'Test Player', 'Base Set', 2),
  ('00000000-0000-0000-0000-000000000003', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '1:1::5',  'Test Player', 'Base Set', 2),
  ('00000000-0000-0000-0000-000000000004', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '9:1',     'Test Player', 'Base Set', 3),
  ('00000000-0000-0000-0000-000000000005', 'dee28451-5d62-409e-a1ad-a83f763ac070', '1:9',     'Test Player', 'Base Set', 2);
INSERT INTO public.fmv_snapshots VALUES
  ('00000000-0000-0000-0000-000000000001', 99, 'LOW',  '2026-12-01Z'), ('00000000-0000-0000-0000-000000000001', 2, 'HIGH', '2026-12-02Z'),
  ('00000000-0000-0000-0000-000000000002', 4, 'HIGH', '2026-12-02Z'), ('00000000-0000-0000-0000-000000000003', 500, 'HIGH', '2026-12-02Z'),
  ('00000000-0000-0000-0000-000000000004', 700, 'HIGH', '2026-12-02Z'), ('00000000-0000-0000-0000-000000000005', 900, 'HIGH', '2026-12-02Z');

DO $$
DECLARE r record;
BEGIN
  SELECT * INTO r FROM get_pack_drop_pricing('[{"player":"TEST player","setname":"base SET","series":2}]');
  IF r.edition_matches <> 2 OR r.rpc_fmv_avg <> 3 OR r.rpc_fmv_min <> 2 OR r.rpc_fmv_max <> 4 THEN
    RAISE EXCEPTION 'expected two base editions at their latest price, got %', r;
  END IF;
  IF (SELECT count(*) FROM get_pack_drop_pricing('[{"player":"Nobody","setname":"Base Set","series":2},{"player":null,"setname":"Base Set","series":2}]')
       WHERE edition_matches = 0 AND rpc_fmv_avg IS NULL) <> 2 THEN
    RAISE EXCEPTION 'an unmatched card must come back with no price';
  END IF;
  SELECT * INTO r FROM get_pack_drop_pricing('[{"player":"Test%","setname":"Base_Set","series":2}]');
  IF r.edition_matches <> 0 THEN RAISE EXCEPTION 'a name was read as a pattern'; END IF;
END $$;
SELECT ' ✓ pack drop pricing: by name in any case, latest price, unmatched is not $0' AS ok;
ROLLBACK;
