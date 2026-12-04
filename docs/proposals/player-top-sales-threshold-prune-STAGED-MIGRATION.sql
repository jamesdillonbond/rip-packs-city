-- ⏸ STAGED 2026-12-03 11:40 PM PT — NOT APPLIED. Tested and measured; the apply needs an operator.
--
-- Why it is staged: `apply_migration` asked the operator to confirm and nobody was there (the call
-- also dropped the scratch schema, and a DROP is held for confirmation). Nothing was applied: live
-- get_player_top_sales is still the 20261021134844 body (md5 d8060ecc153907cccd783b0a4c8c4a9c).
--
-- TO APPLY (attended, ~5 minutes):
--   1. Re-read the base: select md5(trim(regexp_replace(prosrc,'\s+',' ','g'))) from pg_proc
--      where proname='get_player_top_sales';  -- must be d8060ecc153907cccd783b0a4c8c4a9c
--   2. apply_migration, name `audit_20261204_player_top_sales_threshold_prune`, with everything
--      below the STAGED block (one CREATE OR REPLACE; no other statement).
--   3. Post-check: the same md5 query must return 8c977e47a1890fc5fe655d4df08437f5, and
--      has_function_privilege('anon', oid, 'EXECUTE') must still be false.
--   4. Copy this file (minus this STAGED block) to
--      supabase/migrations/<applied version>_audit_20261204_player_top_sales_threshold_prune.sql.
--   5. git apply docs/proposals/player-top-sales-threshold-prune-STAGED-pin.patch, replace
--      __VERSION__ in the pin header with the applied version, and repoint the
--      get_player_top_sales entry in __tests__/db-invariants-drift-guard.test.ts at the new file.
--   6. Run the pin (supabase/tests/get_player_top_sales.sql) and `npm run preflight`.
--   7. Clean up the scratch copy the A/B used (still on prod, no anon access):
--      DROP FUNCTION scratch_gpts_20261204.gpts_new(uuid, text, integer); DROP SCHEMA scratch_gpts_20261204;
--   8. Delete both STAGED files from docs/proposals/ and ledger it.
-- Falsifier after applying: Vercel group "player top sales get_player_top_sales failed after retries"
-- should fall well below its 31-in-7-days rate.
-- ─────────────────────────────── end of STAGED block ───────────────────────────────

-- audit_20261204_player_top_sales_threshold_prune
--
-- Written 2026-12-03 ~11:35 PM PT (Claude Code cloud, autonomous pass); dated 12-04 in the body because the apply is 12-04 or later.
--
-- WHAT WAS WRONG. A player page's "Top sales" panel (get_player_top_sales, standard path) was the
-- second most frequent live page failure: 31 statement timeouts across 30 visitors in 7 days, on
-- LeBron James (4), Nikola Jokić (4), Luka Dončić (3), Shai Gilgeous-Alexander (2) and ~19 others,
-- each rendering "Top sales couldn't be loaded". The per-edition LATERAL ran for EVERY edition of the
-- player and fetched ~10 full sale rows per edition from the heap to keep 10 overall.
--
-- WHAT CHANGES (standard path only; the two Pinnacle branches are byte-identical).
--   ed_max  each edition's HIGHEST price, read index-only from the per-partition
--           (edition_id, price_usd DESC) indexes that already exist — no heap.
--   cut.t   the p_limit-th highest of those maxima.
--   The LATERAL (unchanged) now runs only for editions whose best sale is >= cut.t.
-- Same answer by construction: at least p_limit sales (the maxima themselves) are priced >= cut.t, so
-- no sale of an edition whose best is below it can make the list. Ties at cut.t are kept. With fewer
-- than p_limit sold editions cut.t is NULL and every sold edition is read, as before.
--
-- MEASURED on production before applying (the new body installed in a scratch schema, dropped after):
--   Equivalence  old = new, jsonb-identical, on 462 of 462 comparisons: the 30 Top Shot players with
--                the most editions; 105 random Top Shot players; 59 more at each of p_limit 1, 3 and 50;
--                150 across All Day, Golazos, UFC Strike, Candy and Panini.
--   Cold cost    two matched groups of 20 Top Shot players (edition-count ranks 31-70, alternating):
--                old 12,250 disk reads / 21.4 s; new 3,948 reads / 2.7 s.
--
-- anon-exec: unchanged (get_player_top_sales) — CREATE OR REPLACE of the same signature keeps its ACL; has_function_privilege anon=false, authenticated=false read 2026-12-03 11:30 PM PT.
--
-- Base verified: live prosrc md5 (whitespace-normalised) d8060ecc153907cccd783b0a4c8c4a9c = the pin's
-- copy of 20261021134844, re-read immediately before this was written. New body md5 8c977e47a1890fc5fe655d4df08437f5.
--
-- REVERT: re-apply the get_player_top_sales block of
-- 20261021134844_audit_20261021_player_top_sales_and_related_editions_skip_another_persons_editions.sql.

CREATE OR REPLACE FUNCTION public.get_player_top_sales(p_collection_id uuid, p_player_slug text, p_limit integer DEFAULT 10)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '8s'
AS $function$
DECLARE
  v_pinnacle_uuid CONSTANT uuid := '7dd9dd11-e8b6-45c4-ac99-71331f959714';
  v_safe_limit    int := LEAST(GREATEST(COALESCE(p_limit, 10), 1), 50);
  v_player        RECORD;
  result          jsonb;
BEGIN
  SELECT p.* INTO v_player
  FROM players p
  WHERE p.collection_id = p_collection_id
    AND (regexp_replace(lower(trim(p.name)), '[^a-z0-9]+', '-', 'g') = p_player_slug
           OR regexp_replace(lower(trim(extensions.unaccent(p.name))), '[^a-z0-9]+', '-', 'g') = p_player_slug)
  LIMIT 1;

  IF v_player IS NULL THEN RETURN '[]'::jsonb; END IF;

  IF p_collection_id = v_pinnacle_uuid THEN
    -- 2026-09-26: the character's PINS from the render catalog — the same
    -- Characters-trait match get_player_editions uses (duos by joined name) —
    -- and their sales by pinnacle_sales.render_id (set on 200,205 of 200,214).
    -- The old read matched pinnacle_editions.character_name, which names ONE
    -- character per set-level key, so a character the catalog names but no
    -- legacy row does (265 pages since 20260926193316) read "No recorded sales
    -- yet" over real sales. Per-pin LATERAL on idx_pinnacle_sales_render_id:
    -- measured 2,088 buffers for Mickey Mouse (54 pins) against 7,578 for a
    -- join that seq-scans the table. A character the catalog does not name
    -- falls through to the old read, unchanged.
    IF EXISTS (
      SELECT 1 FROM pinnacle_catalog pc
      WHERE (EXISTS (SELECT 1 FROM unnest(pc.characters) c WHERE lower(btrim(c)) = lower(btrim(v_player.name)))
             OR (cardinality(pc.characters) > 1
                 AND lower(btrim(v_player.name)) IN (lower(array_to_string(pc.characters, ' & ')),
                                                     lower(array_to_string(pc.characters, ' ')))))
    ) THEN
      WITH pins AS (
        SELECT pc.render_id, pc.character_name, pc.set_name, pc.variant, pc.thumbnail_url, pc.limited_edition
        FROM pinnacle_catalog pc
        WHERE (EXISTS (SELECT 1 FROM unnest(pc.characters) c WHERE lower(btrim(c)) = lower(btrim(v_player.name)))
             OR (cardinality(pc.characters) > 1
                 AND lower(btrim(v_player.name)) IN (lower(array_to_string(pc.characters, ' & ')),
                                                     lower(array_to_string(pc.characters, ' ')))))
      ),
      top_sales AS (
        SELECT
          s.id::text                 AS sale_id,
          s.edition_id               AS edition_id,
          p.render_id                AS route_slug,
          v_player.name              AS player_name,
          btrim(p.character_name) || ' (' || p.variant || ')' AS edition_name,
          btrim(p.set_name)          AS set_name,
          p.variant                  AS tier,
          p.thumbnail_url,
          s.serial_number,
          p.limited_edition          AS serial_numbered,
          s.sale_price_usd           AS price_usd,
          NULL::text                 AS marketplace,
          s.source                   AS source,
          s.buyer_address::text      AS buyer_address,
          s.seller_address::text     AS seller_address,
          s.nft_id::text             AS nft_id,
          NULL::text                 AS transaction_hash,
          s.sold_at
        FROM pins p
        CROSS JOIN LATERAL (
          SELECT ps.id, ps.edition_id, ps.serial_number, ps.sale_price_usd, ps.source,
                 ps.buyer_address, ps.seller_address, ps.nft_id, ps.sold_at
          FROM pinnacle_sales ps
          WHERE ps.render_id = p.render_id
          ORDER BY ps.sale_price_usd DESC NULLS LAST, ps.sold_at DESC, ps.id
          LIMIT v_safe_limit
        ) s
        ORDER BY s.sale_price_usd DESC NULLS LAST, s.sold_at DESC, s.id
        LIMIT v_safe_limit
      )
      SELECT COALESCE(jsonb_agg(to_jsonb(top_sales.*)), '[]'::jsonb) INTO result FROM top_sales;
      RETURN result;
    END IF;

    -- Pinnacle path: pinnacle_sales joined to pinnacle_editions on text edition_id
    WITH player_editions AS (
      SELECT id, character_name, set_name, variant_type, thumbnail_url
      FROM pinnacle_editions
      WHERE character_name = v_player.name
    ),
    top_sales AS (
      SELECT
        ps.id::text                AS sale_id,
        pe.id                      AS edition_id,
        pe.id                      AS route_slug,
        pe.character_name          AS player_name,
        pe.set_name,
        pe.variant_type            AS tier,
        pe.thumbnail_url,
        ps.serial_number,
        ps.sale_price_usd          AS price_usd,
        NULL::text                 AS marketplace,
        ps.source                  AS source,
        ps.buyer_address::text     AS buyer_address,
        ps.seller_address::text    AS seller_address,
        ps.nft_id::text            AS nft_id,
        NULL::text                 AS transaction_hash,
        ps.sold_at
      FROM pinnacle_sales ps
      JOIN player_editions pe ON pe.id = ps.edition_id
      ORDER BY ps.sale_price_usd DESC NULLS LAST, ps.sold_at DESC
      LIMIT v_safe_limit
    )
    SELECT COALESCE(jsonb_agg(to_jsonb(top_sales.*)), '[]'::jsonb) INTO result FROM top_sales;
  ELSE
    -- Standard path. 2026-08-31: the per-edition LATERAL is LOAD-BEARING — it is
    -- what lets `sales_<year>_edition_id_price_usd_idx` supply the ordering as a
    -- Merge Append of ordered index scans. The `sold_at DESC` tiebreak INSIDE the
    -- LATERAL is equally load-bearing: without it, an edition whose sales tie at
    -- the cut price truncates arbitrarily and the result set changes.
    -- 2026-12-04: THRESHOLD PRUNE. The LATERAL used to run for EVERY edition of the player, so a
    -- star's page (LeBron: 146 editions) fetched ~10 full sale rows per edition from the heap to keep
    -- 10 overall — 10,028 buffers for Shai Gilgeous-Alexander, and an 8 s timeout when cold. Now
    -- ed_max reads each edition's HIGHEST price index-only (the same per-partition price indexes,
    -- no heap), cut.t is the p_limit-th highest of those, and the LATERAL runs only for editions whose
    -- best sale reaches cut.t. That is the same answer: at least p_limit sales (those maxima) are
    -- priced >= cut.t, so no sale of an edition whose best is below it can make the list. Ties AT
    -- cut.t are kept (>=). With fewer than p_limit editions sold, cut.t is NULL and every sold edition
    -- is read, as before. MATERIALIZED is load-bearing: ed_max must be computed once, not per reference.
    WITH player_editions AS (
      SELECT id, name, external_id, set_name, tier::text AS tier, thumbnail_url
      FROM editions
      WHERE collection_id = p_collection_id
        -- 2026-10-21: the name fallback skips an edition linked to ANOTHER PERSON per player_relations
        -- (get_player_detail's rule, 20261021034822): Marvin Harrison Sr.'s page listed Jr.'s Rookie
        -- Revelation sales, labelled "Marvin Harrison" on chain.
        AND (player_id = v_player.id OR (player_name = v_player.name AND NOT public.edition_player_is_other_person(player_id, v_player.id)))
    ),
    ed_max AS MATERIALIZED (
      SELECT pe.id, pe.name, pe.external_id, pe.set_name, pe.tier, pe.thumbnail_url,
             (SELECT s.price_usd FROM sales s WHERE s.edition_id = pe.id
               ORDER BY s.price_usd DESC LIMIT 1) AS mx
      FROM player_editions pe
    ),
    cut AS (
      SELECT (SELECT em.mx FROM ed_max em WHERE em.mx IS NOT NULL
               ORDER BY em.mx DESC OFFSET v_safe_limit - 1 LIMIT 1) AS t
    ),
    top_sales AS (
      SELECT
        sa.id::text                          AS sale_id,
        sa.edition_id::text                  AS edition_id,
        COALESCE(pe.external_id, pe.id::text) AS route_slug,
        v_player.name                        AS player_name,
        pe.name                              AS edition_name,
        pe.set_name,
        pe.tier,
        pe.thumbnail_url,
        sa.serial_number,
        sa.price_usd,
        sa.marketplace::text                 AS marketplace,
        sa.source                            AS source,
        sa.buyer_address::text               AS buyer_address,
        sa.seller_address::text              AS seller_address,
        sa.nft_id::text                      AS nft_id,
        sa.transaction_hash::text            AS transaction_hash,
        sa.sold_at
      FROM ed_max pe
      CROSS JOIN cut
      JOIN LATERAL (
        SELECT s.id, s.edition_id, s.serial_number, s.price_usd, s.marketplace,
               s.source, s.buyer_address, s.seller_address, s.nft_id,
               s.transaction_hash, s.sold_at
        FROM sales s
        WHERE s.edition_id = pe.id
        ORDER BY s.price_usd DESC, s.sold_at DESC
        LIMIT v_safe_limit
      ) sa ON true
      WHERE pe.mx IS NOT NULL
        AND (cut.t IS NULL OR pe.mx >= cut.t)
      ORDER BY sa.price_usd DESC NULLS LAST, sa.sold_at DESC
      LIMIT v_safe_limit
    )
    SELECT COALESCE(jsonb_agg(to_jsonb(top_sales.*)), '[]'::jsonb) INTO result FROM top_sales;
  END IF;

  RETURN result;
END;
$function$;
