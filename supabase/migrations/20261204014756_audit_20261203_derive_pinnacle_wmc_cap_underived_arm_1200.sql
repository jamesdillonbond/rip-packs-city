-- audit_20261203_derive_pinnacle_wmc_cap_underived_arm_1200
--
-- 2026-12-03 ~6:00 PM PT (Claude Code, laptop; Trevor: "keep going"). Follow-up to 20261204012837
-- (two arms), which did NOT stop pinnacle-wmc-render-id failing: the 5:37 PM PT tick still died with
-- "derive: canceling statement due to statement timeout".
--
-- WHY (measured 12-03, correcting 20261204012837's diagnosis). The derive's cost is the WRITE, not the read.
--   * Both arms' READS are cheap: arm A merge-joins the partial index; arm B (one slot) 1.4 s, 0 rows.
--   * A direct call on 1,998 underived rows took 112 s (5:41-5:43 PM PT) with no lock holder in
--     pg_stat_activity. Nulling 300 rows in a rolled-back probe took 7.7 s: each derived row is a non-HOT
--     update (character_name, image_url and mint_count are all indexed; table HOT rate 3.5 %) through 22
--     indexes / 7.1 GB, ~45-56 ms/row cold.
--   * pipeline_runs shows the feedback loop: every tick with 1,000 fresh rows succeeds (97-139 s total);
--     a failed tick leaves its 1,000 underived, the next derive faces ~2,000, passes 90 s, fails again
--     (2:37 fail, 3:37 ok at 2,185, 4:37 + 5:37 fail).
-- WHAT. Arm A updates at most 1,200 rows per call (~67 s worst case cold at 56 ms/row; under the 90 s
--   budget), choosing only rows with a NAMED catalog match, so every chosen row is updated and leaves
--   idx_wmc_pinnacle_render_set_underived: the cap cannot jam on unmatchable rows. Inflow is <= 1,000/tick,
--   so a backlog drains at >= 200/tick instead of compounding. Arm B unchanged.
-- The 1,998-row backlog was cleared by the direct call above (returned 1998), so the cap starts at zero.
-- statement_timeout = 90s RESTATED (CREATE OR REPLACE replaces the SET clauses).
-- anon-exec: intentional — unchanged; CREATE OR REPLACE with the same signature keeps the existing grants (postgres + service_role only) (derive_pinnacle_wmc_from_catalog)
-- Pin: supabase/tests/derive_pinnacle_wmc_from_catalog.sql (repointed here; cap cases added).
-- REVERT: re-apply the function from 20261204012837_audit_20261203_derive_pinnacle_wmc_two_arms_underived_plus_rotating_drift.sql
--   (uncapped arm A; restates its own statement_timeout).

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
  -- 2026-12-03 (later): ARM A is CAPPED at 1,200 rows per call. The cost is the WRITE, not the read:
  --   every derived row is a non-HOT update through wallet_moments_cache's 22 indexes (~45-56 ms/row
  --   cold), so an uncapped arm A facing a failed tick's leftovers (~2,000 rows) ran past 90 s, failed,
  --   and doubled the next tick's backlog. The cap picks only rows WITH a named catalog match, so every
  --   picked row is updated and leaves the partial index: the head can never jam on unmatchable rows.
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
    AND c.character_name IS NOT NULL
    AND w.id IN (
      SELECT u.id
        FROM wallet_moments_cache u
        JOIN pinnacle_catalog uc ON uc.render_id = u.render_id
       WHERE u.collection_id = '7dd9dd11-e8b6-45c4-ac99-71331f959714'
         AND u.render_id IS NOT NULL
         AND u.character_name IS NULL
         AND uc.character_name IS NOT NULL
       LIMIT 1200
    );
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
