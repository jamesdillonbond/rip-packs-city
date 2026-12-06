-- audit_20261206_ufc_market_cap_from_aptos_census — UFC Strike gets a market cap: FMV x Moments on Aptos in collectors' wallets.
--
-- 2026-12-06 1:27 PM PT (Cowork cloud; Trevor: "do all you can. Don't leave anything unresolved" — decided
-- under the standing delegation, flagged in the handoff as his to overturn).
-- Before: UFC was the one collection with no supply source, so every UFC page read "Market Cap: Unknown,
-- <= $2.45M on minted supply". The minted bound prices 1,990,001 Moments, 1.46M of which never left Flow,
-- where nothing has been tradable since 2026-05-13, at an FMV that is itself capped to live Aptos asks.
-- Now: with a holder census read to its end within 4 days (ufc_aptos_collections.census_read_at, written by
-- scripts/ufc-aptos-census.mjs), collector-held = Moments on Aptos minus UFC Strike's own wallets
-- (issuer_held) minus its own live listings (a listed Moment sits in a listing object, not in the wallet).
-- Measured after apply: $1,107,652 (collector-held 521,740 Moments; issuer stock 4,969; 590 of 625 editions with supply known; 551 priced).
--   · minted stays the edition's mint; burned stays NULL (unknown) — so minted - burned - issuer <> collector
--     for this source by design: the remainder is Moments still on Flow, counted nowhere.
--   · a census older than 4 days, or own stock above the Aptos supply, is no source: UNKNOWN, as before.
-- Only market_cap_edition_rows changes; get_market_cap_board / refresh_market_cap_current / get_market_cap_entity
-- read it unchanged. Pin: supabase/tests/get_market_cap_board.sql.
--
-- Applied through the MCP as the index plus a DO block replacing four anchors in the live function text; the
-- block itself raised unless the resulting body equals this file's literal body (whitespace-normalised md5
-- a6850f8d…), so production and this file are the same function.
--
-- Revert: re-apply market_cap_edition_rows from
--   supabase/migrations/20261003213500_audit_20261003_market_cap_current_daily_history_and_four_more_supply_sources.sql,
--   then SELECT refresh_market_cap_current();

CREATE INDEX IF NOT EXISTS ufc_aptos_collections_edition_idx ON public.ufc_aptos_collections (edition_id);

CREATE OR REPLACE FUNCTION public.market_cap_edition_rows(p_collection text, p_badges boolean)
 RETURNS TABLE(coll text, ext_id text, player_key text, player_name text, team_name text, set_name text, set_slug text, tier text, series_num integer, series_name text, is_team_moment boolean, badges text[], minted bigint, burned bigint, issuer_held bigint, collector_held bigint, fmv_usd numeric, confidence text, supply_source text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
    SELECT c.slug::text AS coll,
           e.external_id::text AS ext_id,
           coalesce(e.player_id::text, lower(btrim(e.player_name))) AS player_key,
           btrim(e.player_name) AS player_name,
           btrim(e.team_name) AS team_name,
           btrim(e.set_name) AS set_name,
           regexp_replace(lower(e.set_name), '[^a-z0-9]+', '-', 'g') AS set_slug,
           e.tier::text AS tier,
           e.series::integer AS series_num,
           NULL::text AS series_name,
           (btrim(e.player_name) = btrim(e.team_name) OR btrim(e.team_name) LIKE btrim(e.player_name) || ' %') AS is_team_moment,
           CASE WHEN p_badges THEN ARRAY(
             SELECT DISTINCT CASE WHEN regexp_replace(lower(t.title), '[^a-z0-9]+', '', 'g') = 'codenamemercury'
                                  THEN 'Leaderboard Reward' ELSE btrim(t.title) END
             FROM (
               SELECT x->>'title' AS title
               FROM jsonb_array_elements(CASE WHEN jsonb_typeof(b.play_tags) = 'array' THEN b.play_tags ELSE '[]'::jsonb END) x
               WHERE regexp_replace(lower(coalesce(x->>'title', x->>'id', '')), '[^a-z0-9]+', '', 'g') = ANY (ARRAY[
                 'topshotdebut','rookieyear','rookiemint','rookiepremiere',
                 'mvpyear','championshipyear','rookieoftheyear','allstar','threestarrookie'])
               UNION ALL
               SELECT x->>'title'
               FROM jsonb_array_elements(CASE WHEN jsonb_typeof(b.set_play_tags) = 'array' THEN b.set_play_tags ELSE '[]'::jsonb END) x
               UNION ALL SELECT 'Rookie Mint' WHERE b.has_rookie_mint IS TRUE
               UNION ALL SELECT 'Three-Star Rookie' WHERE b.is_three_star_rookie IS TRUE
               UNION ALL SELECT unnest(coalesce(e.badges, '{}'::text[]))
             ) t
             WHERE btrim(coalesce(t.title, '')) <> ''
           ) END AS badges,
           s.minted, s.burned, s.issuer_held, s.collector_held,
           f.fmv_usd,
           f.confidence::text AS confidence,
           k.src AS supply_source
    FROM editions e
    JOIN collections c ON c.id = e.collection_id
    LEFT JOIN badge_editions b
      ON b.collection_id = e.collection_id AND b.external_id = e.external_id
     AND c.slug IN ('nba_top_shot','nfl_all_day')
    LEFT JOIN atlas_edition_supply g
      ON c.slug = 'laliga_golazos' AND g.product = 'laliga' AND g.edition_id = e.external_id
     AND g.fetched_at > now() - interval '3 days'
    LEFT JOIN panini_editions p
      ON p.collection_id = e.collection_id AND p.external_id = e.external_id
     AND c.slug = 'panini_blockchain'
    LEFT JOIN mv_candy_scarcity_board cs
      ON c.slug = 'candy_mlb' AND cs.external_id = e.external_id
    -- UFC Strike (2026-12-06): the Aptos holder census. Fresh = read to its end within 4 days.
    LEFT JOIN ufc_aptos_collections ua
      ON c.slug = 'ufc_strike' AND ua.edition_id = e.id
     AND ua.census_read_at > now() - interval '4 days'
    -- UFC Strike's own live listings sit in listing objects, not in its wallets: still issuer stock.
    LEFT JOIN (
      SELECT l.edition_id, count(*) AS n
        FROM ufc_aptos_listings l
       WHERE l.seller IN ('0x8a94446716e60160571b930bd1097b31c7788decbe4d375802bebfc79d928e7f',
                          '0x80f686c7bba12a0fce839ff160cb69774715497288996b861528727ccd256cdb')
         AND l.last_checked_at > now() - interval '3 days'
       GROUP BY l.edition_id
    ) uo ON c.slug = 'ufc_strike' AND uo.edition_id = e.id
    LEFT JOIN edition_fmv_current f ON f.edition_id = e.id
    CROSS JOIN LATERAL (
      SELECT CASE
        WHEN b.circulation_count > 0 AND b.burned IS NOT NULL AND b.hidden_in_packs IS NOT NULL
             AND b.circulation_count - b.burned - b.hidden_in_packs >= 0 THEN 'atlas_badge'
        WHEN g.minted > 0 AND g.minted - g.burned - g.hidden >= 0 THEN 'atlas_supply'
        WHEN p.mint_cap IS NOT NULL THEN 'panini'
        WHEN cs.circulation_count > 0 AND cs.sealed IS NOT NULL AND cs.circulating IS NOT NULL
             AND cs.circulation_count - cs.sealed - cs.circulating >= 0 THEN 'candy'
        WHEN ua.current_supply IS NOT NULL AND ua.issuer_held IS NOT NULL
             AND ua.current_supply - ua.issuer_held - coalesce(uo.n, 0) >= 0 THEN 'aptos_census'
      END AS src
    ) k
    CROSS JOIN LATERAL (
      SELECT
        CASE k.src WHEN 'atlas_badge'  THEN b.circulation_count
                   WHEN 'atlas_supply' THEN g.minted
                   WHEN 'panini'       THEN p.mint_cap
                   WHEN 'candy'        THEN cs.circulation_count
                   ELSE e.circulation_count END::bigint AS minted,
        CASE k.src WHEN 'atlas_badge'  THEN b.burned
                   WHEN 'atlas_supply' THEN g.burned
                   WHEN 'panini'       THEN p.burned_count
                   WHEN 'candy'        THEN cs.circulation_count - cs.sealed - cs.circulating END::bigint AS burned,
        CASE k.src WHEN 'atlas_badge'  THEN b.hidden_in_packs
                   WHEN 'atlas_supply' THEN g.hidden
                   WHEN 'panini'       THEN p.still_in_packs
                   WHEN 'candy'        THEN cs.sealed
                   WHEN 'aptos_census' THEN ua.issuer_held + coalesce(uo.n, 0) END::bigint AS issuer_held,
        CASE k.src WHEN 'atlas_badge'  THEN b.circulation_count - b.burned - b.hidden_in_packs
                   WHEN 'atlas_supply' THEN g.minted - g.burned - g.hidden
                   WHEN 'panini'       THEN p.pulled_count
                   WHEN 'candy'        THEN cs.circulating
                   -- Moments on Aptos in collectors' wallets. A Moment that never left Flow is neither
                   -- burned nor issuer-held nor counted here: it cannot be bought or sold anywhere.
                   WHEN 'aptos_census' THEN ua.current_supply - ua.issuer_held - coalesce(uo.n, 0) END::bigint AS collector_held
    ) s
    WHERE p_collection IS NULL OR c.slug = p_collection

    UNION ALL

    SELECT 'disney_pinnacle', pc.render_id::text, NULL, NULL, NULL,
           btrim(pc.set_name), regexp_replace(lower(btrim(pc.set_name)), '[^a-z0-9]+', '-', 'g'),
           pc.edition_type, NULL::integer, btrim(pc.series_name), false,
           NULL::text[],
           CASE WHEN dk.ok THEN d.minted ELSE pc.total_minted::bigint END,
           CASE WHEN dk.ok THEN d.burned END,
           CASE WHEN dk.ok THEN d.hidden END,
           CASE WHEN dk.ok THEN d.minted - d.burned - d.hidden END,
           pc.fmv_usd, pc.fmv_confidence::text,
           CASE WHEN dk.ok THEN 'atlas_supply' END
    FROM pinnacle_catalog pc
    LEFT JOIN atlas_edition_supply d
      ON d.product = 'disney' AND d.edition_id = pc.edition_id
     AND d.fetched_at > now() - interval '3 days'
    CROSS JOIN LATERAL (SELECT coalesce(d.minted > 0 AND d.minted - d.burned - d.hidden >= 0, false) AS ok) dk
    WHERE p_collection IS NULL OR p_collection = 'disney_pinnacle';
$function$;
-- anon-exec: unchanged (market_cap_edition_rows) — CREATE OR REPLACE of an existing fn; ACL preserved, verified has_function_privilege('anon')=false on 2026-12-06.
