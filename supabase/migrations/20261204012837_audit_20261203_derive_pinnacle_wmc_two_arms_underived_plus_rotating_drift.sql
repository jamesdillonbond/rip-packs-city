-- audit_20261203_derive_pinnacle_wmc_two_arms_underived_plus_rotating_drift
--
-- 2026-12-03 ~5:30 PM PT (Claude Code, laptop; Trevor: "keep going"). Closes inbox
-- 2026-12-04T0110Z-rpc-daytime-monitor-pinnacle-wmc-render-id-derive-runtime-ramp (filed 5:10 PM PT).
--
-- WHY. pinnacle-wmc-render-id (hourly :37) has failed ~1 run in 3 since 12-02 3 PM PT with
-- "derive: canceling statement due to statement timeout" (90 s, 20261124055144) or a lock timeout.
-- Measured 12-03, not inferred:
--   * The lane went from resolving 0-354 rows/tick to a capped 1,000/tick at 12-02 3 PM PT: 114,238 Pinnacle
--     wmc rows have no render_id (of 205,335), so every tick adds ~1,000 rows to the derive's join.
--   * The derive is a full differential sweep: 91,097 joined rows to update 1,009. Its read alone,
--     EXPLAIN (ANALYZE, BUFFERS): 87.1 s, 83.8k buffers (37k cold reads). pgss: 131k blocks/call mean.
--     It grows by 1,000 rows/hour for ~4.8 more days, so it would soon fail nearly every hour.
--   * Of the 1,009 rows it would change: 998 have character_name NULL (resolved, never derived); 11 are
--     catalog drift (every catalog row was rewritten 12-03 1:38 PM PT; pinnacle_catalog.updated_at moves
--     on all 3,046 rows in a bulk refresh, so it cannot select changed pins).
-- WHAT. Two arms, same SET, same player_name rule:
--   A: rows with render_id set and character_name NULL, via the new partial index
--      idx_wmc_pinnacle_render_set_underived (built CONCURRENTLY via execute_sql 12-03 ~5:22 PM PT,
--      48 kB, indisvalid). Read: 27.8 ms, 2.7k buffers, finds exactly the 998.
--   B: the original drift predicate, limited to catalog render_ids with abs(hashtext(render_id)) % 24 =
--      this UTC hour. Read of one slot: 6.3 s cold, 4.8k buffers (vs 87 s / 83.8k).
-- BEHAVIOUR CHANGE (deliberate, stated): a freshly resolved row is still derived within the hour (arm A).
-- Catalog drift and a row ANOTHER writer named wrongly now heal within 24 h instead of the next
-- successful hourly run. A slot whose hour fails waits a day. Before this, the full sweep was failing
-- 1 run in 3 and trending to always.
-- statement_timeout = 90s is RESTATED in the definition: CREATE OR REPLACE replaces the SET clauses,
-- so omitting it would silently drop the 20261124055144 budget.
-- anon-exec: intentional — unchanged; CREATE OR REPLACE with the same signature keeps the existing grants (postgres + service_role only) (derive_pinnacle_wmc_from_catalog)
-- Pin: supabase/tests/derive_pinnacle_wmc_from_catalog.sql (repointed here; drift-slot cases added).
-- REVERT: re-apply the function from 20261019010856_audit_20261018_derive_pinnacle_wmc_fills_player_name.sql,
--   then ALTER FUNCTION public.derive_pinnacle_wmc_from_catalog() SET statement_timeout = '90s';
--   the index can stay (48 kB) or go: DROP INDEX CONCURRENTLY idx_wmc_pinnacle_render_set_underived (one statement).

CREATE INDEX IF NOT EXISTS idx_wmc_pinnacle_render_set_underived ON public.wallet_moments_cache (render_id)
  WHERE collection_id = '7dd9dd11-e8b6-45c4-ac99-71331f959714'::uuid AND render_id IS NOT NULL AND character_name IS NULL;

CREATE OR REPLACE FUNCTION public.derive_pinnacle_wmc_from_catalog()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '90s'
AS $function$
DECLARE
  v_count integer;
  v_drift integer;
  v_slot  integer := extract(hour FROM (now() AT TIME ZONE 'UTC'))::integer;
BEGIN
  -- 2026-12-03: TWO ARMS instead of one full sweep (the full sweep read 91k joined rows to update ~1k,
  -- 87 s cold, and timed out at 90 s on 1 run in 3 once owner discovery grew the backlog).
  -- ARM A (every call): rows that HAVE a render_id but were never derived (character_name IS NULL),
  --   read through idx_wmc_pinnacle_render_set_underived. This is the hourly lane's own output and
  --   any other writer's render_id; 998 of the 1,009 rows the full sweep would have changed on 12-03.
  -- ARM B (rotating): the full drift check, but only for catalog render_ids in this UTC hour's slot
  --   (abs(hashtext(render_id)) % 24). Every (row, catalog) pair is still checked once a day; catalog
  --   drift (a renamed pin) and a row another writer named wrongly now heal within 24 h, not 1 h.
  -- player_name is FILLED (NULL or the literal 'Unknown' only, never rewritten) in both arms, from the
  -- pin's `characters` trait formatted as backfill_pinnacle_wmc_metadata_from_editions formats it.
  UPDATE wallet_moments_cache w
  SET character_name = c.character_name,
      set_name       = c.set_name,
      mint_count     = COALESCE(c.total_minted, w.mint_count),
      image_url      = c.thumbnail_url,
      player_name    = CASE
                         WHEN w.player_name IS NULL OR w.player_name = 'Unknown'
                         THEN COALESCE(ch.player, w.player_name)
                         ELSE w.player_name
                       END
  FROM pinnacle_catalog c
  CROSS JOIN LATERAL (
    SELECT COALESCE(
             CASE cardinality(a.arr)
               WHEN 0 THEN NULL
               WHEN 1 THEN a.arr[1]
               ELSE array_to_string(a.arr[1:cardinality(a.arr) - 1], ', ')
                    || ' & ' || a.arr[cardinality(a.arr)]
             END,
             NULLIF(btrim(c.character_name), '')
           ) AS player
      FROM (
        SELECT ARRAY(
          SELECT btrim(u.x)
            FROM unnest(c.characters) WITH ORDINALITY AS u(x, o)
           WHERE btrim(u.x) <> ''
           ORDER BY u.o
        ) AS arr
      ) a
  ) ch
  WHERE w.render_id = c.render_id
    AND w.collection_id = '7dd9dd11-e8b6-45c4-ac99-71331f959714'
    AND w.render_id IS NOT NULL
    AND w.character_name IS NULL
    AND c.character_name IS NOT NULL;
  GET DIAGNOSTICS v_count = ROW_COUNT;

  UPDATE wallet_moments_cache w
  SET character_name = c.character_name,
      set_name       = c.set_name,
      mint_count     = COALESCE(c.total_minted, w.mint_count),
      image_url      = c.thumbnail_url,
      player_name    = CASE
                         WHEN w.player_name IS NULL OR w.player_name = 'Unknown'
                         THEN COALESCE(ch.player, w.player_name)
                         ELSE w.player_name
                       END
  FROM pinnacle_catalog c
  CROSS JOIN LATERAL (
    SELECT COALESCE(
             CASE cardinality(a.arr)
               WHEN 0 THEN NULL
               WHEN 1 THEN a.arr[1]
               ELSE array_to_string(a.arr[1:cardinality(a.arr) - 1], ', ')
                    || ' & ' || a.arr[cardinality(a.arr)]
             END,
             NULLIF(btrim(c.character_name), '')
           ) AS player
      FROM (
        SELECT ARRAY(
          SELECT btrim(u.x)
            FROM unnest(c.characters) WITH ORDINALITY AS u(x, o)
           WHERE btrim(u.x) <> ''
           ORDER BY u.o
        ) AS arr
      ) a
  ) ch
  WHERE w.render_id = c.render_id
    AND w.collection_id = '7dd9dd11-e8b6-45c4-ac99-71331f959714'
    AND c.character_name IS NOT NULL
    AND abs(hashtext(c.render_id)) % 24 = v_slot
    AND (
      w.character_name IS DISTINCT FROM c.character_name
      OR w.set_name IS DISTINCT FROM c.set_name
      OR w.image_url IS DISTINCT FROM c.thumbnail_url
      OR w.mint_count IS DISTINCT FROM COALESCE(c.total_minted, w.mint_count)
      OR ((w.player_name IS NULL OR w.player_name = 'Unknown') AND ch.player IS NOT NULL)
    );
  GET DIAGNOSTICS v_drift = ROW_COUNT;
  RETURN v_count + v_drift;
END;
$function$;
