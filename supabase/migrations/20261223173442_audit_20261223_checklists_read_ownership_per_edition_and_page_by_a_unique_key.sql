-- Checklist reads: ownership PER EDITION in the three functions that still read the whole wallet, and a unique
-- tiebreak on the two paged lists.
--
-- WHY (2026-12-23, follow-up to 20261223163656): get_team_series_checklists, get_team_checklist (generic arm)
-- and the player pair (get_player_checklist / get_player_checklist_progress) each built `owned_keys` from every
-- row a wallet holds in the collection. For a 20k-Moment wallet that is the whole holding on every call,
-- whatever the team or player: the same cost that made My Teams cards read "unavailable" on a cold first view.
--
-- CHANGE 1 (all four): `owned_keys` is gone; ownership is a LATERAL probe of wallet_moments_cache per edition
-- through (wallet_address, collection_id, edition_key). COUNT(*) with no GROUP BY always returns one row, so
-- COALESCE(ok.cnt, 0) and COALESCE(ok.any_locked, false) read exactly as before. The Pinnacle arms of
-- get_team_checklist are unchanged.
--
-- CHANGE 2 (get_team_checklist generic arm, get_player_checklist): the page order gains `s.route_slug` as a
-- unique last key. Without it equal-FMV rows had no fixed order, and a top-N sort orders ties differently for
-- each LIMIT+OFFSET, so "load more" could show one edition twice and never show another. Measured on the live
-- function before this change: Lakers, largest saved wallet, 200 a page: 534 rows returned, 533 distinct of
-- 534 (one $7.00 edition on two pages, another on none). The Pinnacle catalog arm already orders this way.
--
-- PROVED on production in self-aborting transactions (live function vs a renamed copy of the new body, both
-- read inside ONE statement so they share a snapshot): 340 checks across Top Shot and All Day, 0 failed.
--   teams:   84 checks (48 series reads; 36 full page walks, 7,839 list rows) — every row the live version
--            returns is in the new one unchanged, the new walk has no repeats and is in the stated order;
--            the live version repeated 4 rows across those walks.
--   players: 256 checks (128 full walks, 5,492 rows; 128 progress reads identical).
-- Blocks, largest saved Top Shot wallet (20k Moments), old -> new:
--   series 35,273 -> 9,974 · team list 52,784 -> 12,240 · player list 45,324 -> 3,541 · player progress 44,896 -> 3,113.
-- ⚠ The trade, measured: a SMALL wallet pays ~2,000 more block hits on the two team reads (series 7,302 -> 9,217,
--   list 8,983 -> 11,137) because each team edition is probed once; same milliseconds (25-33 ms), all index pages.
--
-- APPLIED as md5-asserted splices of the live bodies (base -> new, checked before and after):
--   get_team_series_checklists     3c2215a08a5dc8433e4d4cedb747805c -> 37efb8555164978262678e5a7e7d2223
--   get_team_checklist             44c864613b594ccada5011fbb616bab8 -> b1cea2bd9156873acbf6eb3daa16791c
--   get_player_checklist           273d6d273f904ae04455e0e7ea2b9576 -> 72f2c7b146df57fc29c786f013c4e79b
--   get_player_checklist_progress  f242e3f16e1404c244f92c5f53117ac3 -> 926be985ea4f94a247b6f80fbd6385e9
-- The DDL below is those bodies verbatim.
-- anon-exec: unchanged (get_team_series_checklists) — CREATE OR REPLACE keeps the ACL (postgres + service_role); read back after the apply.
-- anon-exec: unchanged (get_team_checklist) — CREATE OR REPLACE keeps the ACL (postgres + service_role); read back after the apply.
-- anon-exec: unchanged (get_player_checklist) — CREATE OR REPLACE keeps the ACL (postgres + service_role); read back after the apply.
-- anon-exec: unchanged (get_player_checklist_progress) — CREATE OR REPLACE keeps the ACL (postgres + service_role); read back after the apply.
-- REVERT: get_team_checklist -> its DDL in 20261028141531_audit_20261028_allday_play_season_opens_in_march.sql;
--   the player pair -> 20261031044056_audit_20261031_player_checklist.sql (both files match the pre-change bodies
--   by md5). get_team_series_checklists has no file that matches its pre-change body: put the `owned_keys` CTE
--   (edition_key, COUNT(*) over the wallet's rows in the collection) back in front of `base` and join it
--   `ON ok.ek = e.external_id` in place of the LATERAL.

CREATE OR REPLACE FUNCTION public.get_team_series_checklists(p_collection_id uuid, p_team_slug text, p_wallet text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '8s'
AS $function$
DECLARE
  v_pinnacle_uuid CONSTANT uuid := '7dd9dd11-e8b6-45c4-ac99-71331f959714';
  v_allday_uuid   CONSTANT uuid := 'dee28451-5d62-409e-a1ad-a83f763ac070';
  v_team_variants text[];
  v_wallet_cached boolean := false;
  result          jsonb;
BEGIN
  IF p_collection_id = v_pinnacle_uuid THEN
    RETURN jsonb_build_object('wallet_cached', NULL, 'series', '[]'::jsonb);
  END IF;

  SELECT array_agg(DISTINCT team_name) INTO v_team_variants
  FROM editions
  WHERE collection_id = p_collection_id
    AND team_name IS NOT NULL
    AND regexp_replace(lower(trim(team_name)), '[^a-z0-9]+', '-', 'g')
        = ANY (ARRAY(SELECT unnest(public.team_franchise_slugs(p_collection_id, p_team_slug))));
  IF v_team_variants IS NULL THEN
    RETURN jsonb_build_object('wallet_cached', NULL, 'series', '[]'::jsonb);
  END IF;

  IF p_wallet IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM wallet_moments_cache w
      WHERE w.wallet_address = p_wallet AND w.collection_id = p_collection_id
    ) INTO v_wallet_cached;
  END IF;

  -- 2026-12-23: ownership is read PER EDITION (the LATERAL below), not as one pass over the whole wallet.
  -- The whole-wallet pass cost a 20k-Moment wallet its full holding on every call; the probe uses the
  -- (wallet_address, collection_id, edition_key) index and reads only what is held among THESE editions.
  WITH base AS (
    SELECT
      e.series                                             AS series_num,
      COALESCE(e.player_id::text, 'name:' || lower(btrim(e.player_name))) AS player_key,
      btrim(e.player_name)                                 AS player_name,
      COALESCE(e.external_id, e.id::text)                  AS route_slug,
      e.name,
      e.thumbnail_url,
      COALESCE(ok.cnt, 0)                                  AS owned_count,
      ask.live_ask
    FROM editions e
    LEFT JOIN LATERAL (
      SELECT COUNT(*)::int AS cnt
      FROM wallet_moments_cache w
      WHERE p_wallet IS NOT NULL
        AND w.wallet_address = p_wallet
        AND w.collection_id = p_collection_id
        AND w.edition_key = e.external_id
    ) ok ON true
    LEFT JOIN LATERAL (
      SELECT fmv_usd FROM fmv_snapshots
      WHERE edition_id = e.id ORDER BY computed_at DESC LIMIT 1
    ) fmv ON true
    LEFT JOIN LATERAL (
      SELECT a.ask AS live_ask
      FROM (
        SELECT afa.floor_ask AS ask, 1 AS pri
        FROM allday_edition_floor_ask afa
        WHERE e.collection_id = v_allday_uuid
          AND afa.edition_id = e.id
        UNION ALL
        SELECT eo.low_ask, 2
        FROM edition_offers eo
        WHERE eo.collection_id = e.collection_id AND eo.external_id = e.external_id
          AND eo.low_ask > 0 AND eo.low_ask_confirmed_at > now() - interval '7 days'
        UNION ALL
        SELECT be.low_ask, 3
        FROM badge_editions be
        WHERE be.collection_id = e.collection_id AND be.external_id = e.external_id
          AND be.low_ask > 0 AND be.updated_at > now() - interval '7 days'
        ORDER BY pri
        LIMIT 1
      ) a
      WHERE fmv.fmv_usd IS NOT NULL AND a.ask <= fmv.fmv_usd * 3
    ) ask ON true
    WHERE e.collection_id = p_collection_id
      AND e.team_name = ANY (v_team_variants)
      AND e.thumbnail_url IS NOT NULL
      AND e.series IS NOT NULL
      AND e.player_name IS NOT NULL
      AND btrim(e.player_name) <> ''
      AND NOT (e.player_id IS NULL AND btrim(e.player_name) = ANY (v_team_variants))
  ),
  per_player AS (
    SELECT
      b.series_num,
      b.player_key,
      (array_agg(b.player_name ORDER BY b.owned_count DESC, b.route_slug))[1] AS player_name,
      COUNT(*)::int                                         AS edition_count,
      SUM(b.owned_count)::int                               AS owned_count,
      MIN(b.live_ask)                                       AS cheapest_ask_usd,
      (array_agg(b.route_slug    ORDER BY b.live_ask ASC NULLS LAST, b.route_slug))[1] AS cheapest_route_slug,
      (array_agg(b.name          ORDER BY b.live_ask ASC NULLS LAST, b.route_slug))[1] AS cheapest_name,
      (array_agg(b.thumbnail_url ORDER BY b.live_ask ASC NULLS LAST, b.route_slug))[1] AS thumbnail_url
    FROM base b
    GROUP BY b.series_num, b.player_key
  ),
  per_series AS (
    SELECT
      p.series_num,
      COUNT(*)::int                                                     AS players_total,
      COUNT(*) FILTER (WHERE p.owned_count > 0)::int                    AS players_owned,
      COUNT(*) FILTER (WHERE p.owned_count = 0)::int                    AS to_go,
      COALESCE(SUM(p.cheapest_ask_usd) FILTER (WHERE p.owned_count = 0), 0)::numeric(12,2) AS cost_to_go_usd,
      COUNT(*) FILTER (WHERE p.owned_count = 0 AND p.cheapest_ask_usd IS NULL)::int AS unlisted,
      jsonb_agg(jsonb_build_object(
        'player_key',          p.player_key,
        'player_name',         p.player_name,
        'owned',               CASE WHEN p_wallet IS NULL THEN NULL ELSE p.owned_count > 0 END,
        'owned_count',         p.owned_count,
        'cheapest_ask_usd',    p.cheapest_ask_usd,
        'cheapest_route_slug', p.cheapest_route_slug,
        'cheapest_name',       p.cheapest_name,
        'thumbnail_url',       p.thumbnail_url,
        'edition_count',       p.edition_count
      ) ORDER BY (p.owned_count > 0), p.cheapest_ask_usd ASC NULLS LAST, p.player_name) AS players
    FROM per_player p
    GROUP BY p.series_num
  )
  SELECT jsonb_build_object(
    'wallet_cached', CASE WHEN p_wallet IS NULL THEN NULL ELSE v_wallet_cached END,
    'series', COALESCE(jsonb_agg(jsonb_build_object(
      'series_num',     s.series_num,
      'players_total',  s.players_total,
      'players_owned',  CASE WHEN p_wallet IS NULL THEN NULL ELSE s.players_owned END,
      'to_go',          s.to_go,
      'cost_to_go_usd', s.cost_to_go_usd,
      'unlisted',       s.unlisted,
      'complete',       CASE WHEN p_wallet IS NULL THEN NULL ELSE s.to_go = 0 END,
      'players',        s.players
    ) ORDER BY s.series_num DESC), '[]'::jsonb))
  INTO result
  FROM per_series s;

  RETURN result;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_team_checklist(p_collection_id uuid, p_team_slug text, p_scope text DEFAULT 'all_time'::text, p_wallet text DEFAULT NULL::text, p_limit integer DEFAULT 60, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '8s'
AS $function$
DECLARE
  v_pinnacle_uuid CONSTANT uuid := '7dd9dd11-e8b6-45c4-ac99-71331f959714';
  v_safe_limit    int := LEAST(GREATEST(COALESCE(p_limit, 60), 1), 200);
  v_safe_offset   int := GREATEST(COALESCE(p_offset, 0), 0);
  v_series_filter int := NULL;
  v_team_variants text[];
  result          jsonb;
BEGIN
  -- series_<n> scope -> integer series filter (safe parse only)
  IF p_scope ~ '^series_[0-9]+$' THEN
    v_series_filter := substring(p_scope from 8)::int;
  END IF;

  IF p_collection_id = v_pinnacle_uuid THEN
    -- 2026-09-26: the render catalog, by each pin's own Franchises trait (™/®/©
    -- stripped) — the same pins get_team_top_editions lists — and ownership by
    -- the pin a wallet holds (wallet_moments_cache.render_id, set on every
    -- Pinnacle row). The old read joined ownership on pinnacle_editions.external_id,
    -- which matched NONE of the 431 keys wallets hold, so every wallet read 0
    -- owned. A franchise no catalog pin names falls through to that old read,
    -- its ownership join corrected to the legacy key (pe.id).
    SELECT array_agg(DISTINCT f.name)
    INTO v_team_variants
    FROM pinnacle_catalog pc
    CROSS JOIN LATERAL unnest(pc.franchises) AS u(fr)
    CROSS JOIN LATERAL (SELECT btrim(regexp_replace(u.fr, '[™®©]', '', 'g')) AS name) f
    WHERE f.name <> ''
      AND regexp_replace(lower(f.name), '[^a-z0-9]+', '-', 'g') = p_team_slug;

    IF v_team_variants IS NOT NULL THEN
      WITH owned_renders AS (
        SELECT w.render_id AS rid, COUNT(*)::int AS cnt, bool_or(w.is_locked) AS any_locked
        FROM wallet_moments_cache w
        WHERE p_wallet IS NOT NULL
          AND w.wallet_address = p_wallet
          AND w.collection_id = p_collection_id
          AND w.render_id IS NOT NULL
        GROUP BY w.render_id
      ),
      scoped AS (
        SELECT
          pc.render_id                                        AS route_slug,
          btrim(pc.characters[1])                             AS player_name,
          btrim(pc.character_name)                            AS pin_name,
          btrim(pc.character_name) || ' (' || pc.variant || ')' AS name,
          btrim(pc.set_name)                                  AS set_name,
          regexp_replace(lower(btrim(pc.set_name)), '[^a-z0-9]+', '-', 'g') AS set_slug,
          pc.variant                                          AS tier,
          99                                                  AS tier_rank,
          pc.series_name                                      AS series_label,
          CASE WHEN pc.series_name ~ '^[0-9]{4}$' THEN pc.series_name::int END AS series_num,
          pc.total_minted                                     AS circulation_count,
          pc.thumbnail_url,
          v_team_variants[1]                                  AS team_name,
          pc.fmv_usd,
          pc.floor_ask                                        AS floor_usd,
          pc.fmv_confidence::text                             AS fmv_confidence,
          pc.fmv_computed_at
        FROM pinnacle_catalog pc
        WHERE EXISTS (
            SELECT 1 FROM unnest(pc.franchises) AS u(fr)
            WHERE btrim(regexp_replace(u.fr, '[™®©]', '', 'g')) = ANY (v_team_variants))
          AND (v_series_filter IS NULL OR pc.series_name = v_series_filter::text)
      ),
      ed AS (
        SELECT
          s.route_slug, s.player_name, s.pin_name, s.name, s.set_name, s.set_slug, s.tier, s.tier_rank,
          s.series_label, s.series_num, s.circulation_count, s.thumbnail_url, s.team_name,
          s.fmv_usd, s.floor_usd, s.fmv_confidence, s.fmv_computed_at,
          CASE WHEN p_wallet IS NULL THEN NULL ELSE COALESCE(ok.cnt, 0) > 0 END AS owned,
          COALESCE(ok.cnt, 0) AS owned_count,
          CASE WHEN p_wallet IS NULL THEN NULL
               ELSE (COALESCE(ok.cnt, 0) > 0 AND COALESCE(ok.any_locked, false)) END AS owned_locked
        FROM scoped s
        LEFT JOIN owned_renders ok ON ok.rid = s.route_slug
        ORDER BY
          CASE WHEN p_wallet IS NULL THEN NULL ELSE (COALESCE(ok.cnt, 0) > 0) END ASC NULLS FIRST,
          s.fmv_usd DESC NULLS LAST, s.route_slug
        LIMIT v_safe_limit OFFSET v_safe_offset
      )
      SELECT COALESCE(jsonb_agg(to_jsonb(ed.*)), '[]'::jsonb) INTO result FROM ed;
      RETURN result;
    END IF;

    SELECT array_agg(DISTINCT franchise) INTO v_team_variants
    FROM pinnacle_editions
    WHERE franchise IS NOT NULL
      AND regexp_replace(lower(trim(franchise)), '[^a-z0-9]+', '-', 'g') = p_team_slug;
    IF v_team_variants IS NULL THEN RETURN '[]'::jsonb; END IF;

    WITH owned_keys AS (
      SELECT w.edition_key AS ek, COUNT(*)::int AS cnt, bool_or(w.is_locked) AS any_locked
      FROM wallet_moments_cache w
      WHERE p_wallet IS NOT NULL
        AND w.wallet_address = p_wallet
        AND w.collection_id = p_collection_id
      GROUP BY w.edition_key
    ),
    -- NOTE: Pinnacle has no game_date/series-season concept, so 'contemporary'
    -- degrades to all_time here; only series_<n> (series_year) and all_time apply.
    scoped AS (
      SELECT
        pe.id                                              AS route_slug,
        pe.id                                              AS ext_key,  -- 2026-09-26: wmc keys Pinnacle by the legacy key (= id); external_id matched none
        pe.character_name                                  AS player_name,
        pe.character_name || ' (' || pe.variant_type || ')' AS name,
        pe.set_name,
        regexp_replace(lower(pe.set_name), '[^a-z0-9]+', '-', 'g') AS set_slug,
        pe.variant_type                                    AS tier,
        99                                                 AS tier_rank,
        pe.series_year::text                               AS series_label,
        pe.series_year                                     AS series_num,
        pe.mint_count                                      AS circulation_count,
        pe.thumbnail_url,
        pe.franchise                                       AS team_name,
        fmv.fmv_usd,
        fmv.floor_usd                                      AS floor_usd,
        fmv.confidence::text                               AS fmv_confidence,
        fmv.computed_at                                    AS fmv_computed_at
      FROM pinnacle_editions pe
      -- PIN-FMV-REKEY Wave 2: per-render FMV via the collapse helper.
      LEFT JOIN LATERAL public.get_pinnacle_edition_fmv_collapsed(pe.id) fmv ON true
      WHERE pe.franchise = ANY(v_team_variants)
        AND pe.thumbnail_url IS NOT NULL
        AND (v_series_filter IS NULL OR pe.series_year = v_series_filter)
    ),
    ed AS (
      SELECT
        s.route_slug, s.player_name, s.name, s.set_name, s.set_slug, s.tier, s.tier_rank,
        s.series_label, s.series_num, s.circulation_count, s.thumbnail_url, s.team_name,
        s.fmv_usd, s.floor_usd, s.fmv_confidence, s.fmv_computed_at,
        CASE WHEN p_wallet IS NULL THEN NULL ELSE COALESCE(ok.cnt, 0) > 0 END AS owned,
        COALESCE(ok.cnt, 0) AS owned_count,
        CASE WHEN p_wallet IS NULL THEN NULL
             ELSE (COALESCE(ok.cnt, 0) > 0 AND COALESCE(ok.any_locked, false)) END AS owned_locked
      FROM scoped s
      LEFT JOIN owned_keys ok ON ok.ek = s.ext_key
      ORDER BY
        CASE WHEN p_wallet IS NULL THEN NULL ELSE (COALESCE(ok.cnt, 0) > 0) END ASC NULLS FIRST,
        s.fmv_usd DESC NULLS LAST
      LIMIT v_safe_limit OFFSET v_safe_offset
    )
    SELECT COALESCE(jsonb_agg(to_jsonb(ed.*)), '[]'::jsonb) INTO result FROM ed;

  ELSE
    SELECT array_agg(DISTINCT team_name) INTO v_team_variants
    FROM editions
    WHERE collection_id = p_collection_id
      AND team_name IS NOT NULL
      AND regexp_replace(lower(trim(team_name)), '[^a-z0-9]+', '-', 'g') = ANY (ARRAY(SELECT unnest(public.team_franchise_slugs(p_collection_id, p_team_slug))));  -- 2026-09-25 (batch 62): the whole franchise, historic labels included; ARRAY(SELECT …) is an InitPlan (the helper runs once)
    IF v_team_variants IS NULL THEN RETURN '[]'::jsonb; END IF;

    -- 2026-12-23: ownership is read PER EDITION (the LATERAL below), not as one pass over the whole wallet.
    -- The whole-wallet pass cost a 20k-Moment wallet its full holding on every call; the probe uses the
    -- (wallet_address, collection_id, edition_key) index and reads only what is held among THESE editions.
    WITH base AS (
      SELECT
        COALESCE(e.external_id, e.id::text)                AS route_slug,
        e.external_id                                      AS ext_key,
        e.player_name,
        e.name,
        e.set_name,
        CASE WHEN e.set_name IS NULL THEN NULL
             ELSE regexp_replace(lower(e.set_name), '[^a-z0-9]+', '-', 'g') END AS set_slug,
        e.tier::text                                       AS tier,
        CASE e.tier::text
          WHEN 'ULTIMATE'   THEN 1 WHEN 'LEGENDARY'  THEN 2 WHEN 'CHAMPION'   THEN 3
          WHEN 'CHALLENGER' THEN 4 WHEN 'CONTENDER'  THEN 5 WHEN 'RARE'       THEN 6
          WHEN 'UNCOMMON'   THEN 7 WHEN 'FANDOM'     THEN 8 WHEN 'COMMON'     THEN 9
          ELSE 99
        END                                                AS tier_rank,
        e.series::text                                     AS series_label,
        e.series                                           AS series_num,
        e.circulation_count,
        e.thumbnail_url,
        e.video_url,
        e.team_name,
        e.play_type,
        (CASE WHEN p_collection_id = 'dee28451-5d62-409e-a1ad-a83f763ac070'::uuid THEN
          -- NFL All Day (2026-10-27): its own season map — collection_series pairs a season series with that
          -- season's historical series, so a historical moment (old game_date) is never contemporary.
          (SELECT NULLIF(regexp_replace(cs.season, '[^0-9]', '', 'g'), '')::int
             FROM collection_series cs
            WHERE cs.collection_id = p_collection_id AND cs.series_number = e.series)
        ELSE (CASE e.series
          WHEN 0 THEN 2019 WHEN 1 THEN 2019 WHEN 2 THEN 2020 WHEN 3 THEN 2021
          WHEN 4 THEN 2021 WHEN 5 THEN 2022 WHEN 6 THEN 2023 WHEN 7 THEN 2024
          WHEN 8 THEN 2025 WHEN 9 THEN 2026 ELSE NULL END) END)                  AS series_season,
        (CASE WHEN e.game_date IS NULL THEN NULL
              -- NFL All Day (2026-10-28): its season opens in MARCH — the draft (late April) and Rookie Debut / preseason
              -- (July–August) belong to the season that follows; January–February (playoffs, Super Bowl) close the one
              -- before. Top Shot's August cutoff put 2025's NFL Draft + Rookie Debut (136 editions) in season 2024.
              WHEN EXTRACT(month FROM e.game_date) >= (CASE WHEN p_collection_id = 'dee28451-5d62-409e-a1ad-a83f763ac070'::uuid THEN 3 ELSE 8 END)
                THEN EXTRACT(year FROM e.game_date)::int
              ELSE EXTRACT(year FROM e.game_date)::int - 1 END) AS play_season,
        fmv.fmv_usd,
        ask.live_ask                                       AS floor_usd,
        -- 2026-10-03 (beta feedback 10235): the standing high offer, so a tile
        -- can show ask + offer without a click-through. Same marketplace row as
        -- the ask, <= 7 d; NULL when none. Not gated on FMV — an offer is a bid,
        -- not a price claim, and the tile labels it OFFER.
        hi.high_offer_usd,
        fmv.confidence::text                               AS fmv_confidence,
        fmv.computed_at                                    AS fmv_computed_at
      FROM editions e
      LEFT JOIN LATERAL (
        SELECT fmv_usd, confidence, computed_at FROM fmv_snapshots
        WHERE edition_id = e.id ORDER BY computed_at DESC LIMIT 1
      ) fmv ON true
      -- 2026-10-03: floor_usd is the LIVE low ask (what a buyer pays now), never
      -- the snapshot's historical floor column — for a sales-priced row that is the minimum
      -- HISTORICAL sale (schema-truth.md), and it understated cost-to-add on
      -- 90 % of Top Shot editions (live ask 1.49x it at the median; All Day 2.0x).
      -- Same source order as get_edition_high_offer's base-edition rule: the All
      -- Day live floor, then the GQL marketplace row, then badge_editions (both
      -- <= 7 d old), and only when CONNECTED to FMV (<= 3x, the estate's
      -- disconnected-ask multiple) — a troll ask falls through to FMV via the
      -- COALESCE(floor_usd, fmv_usd) the readers already apply. No live ask ->
      -- NULL -> FMV, never the historical minimum. No FMV at all -> NULL too: a
      -- lone ask on an unpriced edition is the troll shape (a $100,000 ask on a
      -- STALE Lakers Legendary tripled one team's cost-to-complete in the first
      -- cut of this rule), so it stays unpriced, as it was.
      LEFT JOIN LATERAL (
        SELECT a.ask AS live_ask
        FROM (
          SELECT afa.floor_ask AS ask, 1 AS pri
          FROM allday_edition_floor_ask afa
          WHERE e.collection_id = 'dee28451-5d62-409e-a1ad-a83f763ac070'::uuid
            AND afa.edition_id = e.id
          UNION ALL
          SELECT eo.low_ask, 2
          FROM edition_offers eo
          WHERE eo.collection_id = e.collection_id AND eo.external_id = e.external_id
            AND eo.low_ask > 0 AND eo.low_ask_confirmed_at > now() - interval '7 days'
          UNION ALL
          SELECT be.low_ask, 3
          FROM badge_editions be
          WHERE be.collection_id = e.collection_id AND be.external_id = e.external_id
            AND be.low_ask > 0 AND be.updated_at > now() - interval '7 days'
          ORDER BY pri
          LIMIT 1
        ) a
        WHERE fmv.fmv_usd IS NOT NULL AND a.ask <= fmv.fmv_usd * 3
      ) ask ON true
      LEFT JOIN LATERAL (
        SELECT eo.highest_offer AS high_offer_usd
        FROM edition_offers eo
        WHERE eo.collection_id = e.collection_id AND eo.external_id = e.external_id
          AND eo.highest_offer > 0 AND eo.updated_at > now() - interval '7 days'
      ) hi ON true
      WHERE e.collection_id = p_collection_id
        AND e.team_name = ANY(v_team_variants)
        AND e.thumbnail_url IS NOT NULL
    ),
    scoped AS (
      SELECT * FROM base
      WHERE CASE
        WHEN p_scope = 'contemporary' THEN (play_season IS NOT NULL AND play_season = series_season)
        WHEN v_series_filter IS NOT NULL THEN series_num = v_series_filter
        ELSE TRUE
      END
    ),
    ed AS (
      SELECT
        s.route_slug, s.player_name, s.name, s.set_name, s.set_slug, s.tier, s.tier_rank,
        s.series_label, s.series_num, s.circulation_count, s.thumbnail_url, s.video_url, s.team_name, s.play_type,
        s.fmv_usd, s.floor_usd, s.high_offer_usd, s.fmv_confidence, s.fmv_computed_at,
        -- Per-wallet ownership + lock state from wmc (is_locked). owned_locked
        -- drives the green (owned+locked) vs white (owned) tile parity with TS.
        CASE WHEN p_wallet IS NULL THEN NULL ELSE COALESCE(ok.cnt, 0) > 0 END AS owned,
        COALESCE(ok.cnt, 0) AS owned_count,
        CASE WHEN p_wallet IS NULL THEN NULL
             ELSE (COALESCE(ok.cnt, 0) > 0 AND COALESCE(ok.any_locked, false)) END AS owned_locked
      FROM scoped s
      LEFT JOIN LATERAL (
        SELECT COUNT(*)::int AS cnt, bool_or(w.is_locked) AS any_locked
        FROM wallet_moments_cache w
        WHERE p_wallet IS NOT NULL
          AND w.wallet_address = p_wallet
          AND w.collection_id = p_collection_id
          AND w.edition_key = s.ext_key
      ) ok ON true
      ORDER BY
        CASE WHEN p_wallet IS NULL THEN NULL ELSE (COALESCE(ok.cnt, 0) > 0) END ASC NULLS FIRST,
        s.fmv_usd DESC NULLS LAST,
        s.route_slug  -- 2026-12-23: unique tiebreak, so equal-FMV rows keep one order across pages
      LIMIT v_safe_limit OFFSET v_safe_offset
    )
    SELECT COALESCE(jsonb_agg(to_jsonb(ed.*)), '[]'::jsonb) INTO result FROM ed;
  END IF;

  RETURN result;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_player_checklist(p_collection_id uuid, p_player_slug text, p_scope text DEFAULT 'all_time'::text, p_wallet text DEFAULT NULL::text, p_limit integer DEFAULT 60, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '8s'
AS $function$
DECLARE
  v_pinnacle_uuid CONSTANT uuid := '7dd9dd11-e8b6-45c4-ac99-71331f959714';
  v_safe_limit    int := LEAST(GREATEST(COALESCE(p_limit, 60), 1), 200);
  v_safe_offset   int := GREATEST(COALESCE(p_offset, 0), 0);
  v_series_filter int := NULL;
  v_player        RECORD;
  result          jsonb;
BEGIN
  IF p_scope ~ '^series_[0-9]+$' THEN
    v_series_filter := substring(p_scope from 8)::int;
  END IF;

  -- Pinnacle "players" are characters on a render catalog (no series / season); no player checklist there.
  IF p_collection_id = v_pinnacle_uuid THEN RETURN '[]'::jsonb; END IF;

  -- The PERSON, the way get_player_editions resolves it (slug, accent-folded).
  SELECT p.* INTO v_player
  FROM players p
  WHERE p.collection_id = p_collection_id
    AND (regexp_replace(lower(trim(p.name)), '[^a-z0-9]+', '-', 'g') = p_player_slug
           OR regexp_replace(lower(trim(extensions.unaccent(p.name))), '[^a-z0-9]+', '-', 'g') = p_player_slug)
  LIMIT 1;
  IF v_player IS NULL THEN RETURN '[]'::jsonb; END IF;

  -- 2026-12-23: ownership is read PER EDITION (the LATERAL below), not as one pass over the whole wallet.
  -- The whole-wallet pass cost a 20k-Moment wallet its full holding on every call; the probe uses the
  -- (wallet_address, collection_id, edition_key) index and reads only what is held among THESE editions.
  WITH base AS (
    SELECT
      COALESCE(e.external_id, e.id::text)                AS route_slug,
      e.external_id                                      AS ext_key,
      e.player_name,
      e.name,
      e.set_name,
      CASE WHEN e.set_name IS NULL THEN NULL
           ELSE regexp_replace(lower(e.set_name), '[^a-z0-9]+', '-', 'g') END AS set_slug,
      e.tier::text                                       AS tier,
      CASE e.tier::text
        WHEN 'ULTIMATE'   THEN 1 WHEN 'LEGENDARY'  THEN 2 WHEN 'CHAMPION'   THEN 3
        WHEN 'CHALLENGER' THEN 4 WHEN 'CONTENDER'  THEN 5 WHEN 'RARE'       THEN 6
        WHEN 'UNCOMMON'   THEN 7 WHEN 'FANDOM'     THEN 8 WHEN 'COMMON'     THEN 9
        ELSE 99
      END                                                AS tier_rank,
      e.series::text                                     AS series_label,
      e.series                                           AS series_num,
      e.circulation_count,
      e.thumbnail_url,
      e.video_url,
      e.team_name,
      e.play_type,
      (CASE WHEN p_collection_id = 'dee28451-5d62-409e-a1ad-a83f763ac070'::uuid THEN
        (SELECT NULLIF(regexp_replace(cs.season, '[^0-9]', '', 'g'), '')::int
           FROM collection_series cs
          WHERE cs.collection_id = p_collection_id AND cs.series_number = e.series)
      ELSE (CASE e.series
        WHEN 0 THEN 2019 WHEN 1 THEN 2019 WHEN 2 THEN 2020 WHEN 3 THEN 2021
        WHEN 4 THEN 2021 WHEN 5 THEN 2022 WHEN 6 THEN 2023 WHEN 7 THEN 2024
        WHEN 8 THEN 2025 WHEN 9 THEN 2026 ELSE NULL END) END)                  AS series_season,
      (CASE WHEN e.game_date IS NULL THEN NULL
            WHEN EXTRACT(month FROM e.game_date) >= (CASE WHEN p_collection_id = 'dee28451-5d62-409e-a1ad-a83f763ac070'::uuid THEN 3 ELSE 8 END)
              THEN EXTRACT(year FROM e.game_date)::int
            ELSE EXTRACT(year FROM e.game_date)::int - 1 END) AS play_season,
      fmv.fmv_usd,
      ask.live_ask                                       AS floor_usd,
      hi.high_offer_usd,
      fmv.confidence::text                               AS fmv_confidence,
      fmv.computed_at                                    AS fmv_computed_at
    FROM editions e
    LEFT JOIN LATERAL (
      SELECT fmv_usd, confidence, computed_at FROM fmv_snapshots
      WHERE edition_id = e.id ORDER BY computed_at DESC LIMIT 1
    ) fmv ON true
    LEFT JOIN LATERAL (
      SELECT a.ask AS live_ask
      FROM (
        SELECT afa.floor_ask AS ask, 1 AS pri
        FROM allday_edition_floor_ask afa
        WHERE e.collection_id = 'dee28451-5d62-409e-a1ad-a83f763ac070'::uuid
          AND afa.edition_id = e.id
        UNION ALL
        SELECT eo.low_ask, 2
        FROM edition_offers eo
        WHERE eo.collection_id = e.collection_id AND eo.external_id = e.external_id
          AND eo.low_ask > 0 AND eo.low_ask_confirmed_at > now() - interval '7 days'
        UNION ALL
        SELECT be.low_ask, 3
        FROM badge_editions be
        WHERE be.collection_id = e.collection_id AND be.external_id = e.external_id
          AND be.low_ask > 0 AND be.updated_at > now() - interval '7 days'
        ORDER BY pri
        LIMIT 1
      ) a
      WHERE fmv.fmv_usd IS NOT NULL AND a.ask <= fmv.fmv_usd * 3
    ) ask ON true
    LEFT JOIN LATERAL (
      SELECT eo.highest_offer AS high_offer_usd
      FROM edition_offers eo
      WHERE eo.collection_id = e.collection_id AND eo.external_id = e.external_id
        AND eo.highest_offer > 0 AND eo.updated_at > now() - interval '7 days'
    ) hi ON true
    WHERE e.collection_id = p_collection_id
      AND (e.player_id = v_player.id OR (e.player_name = v_player.name AND NOT public.edition_player_is_other_person(e.player_id, v_player.id)))
      AND e.thumbnail_url IS NOT NULL
  ),
  scoped AS (
    SELECT * FROM base
    WHERE CASE
      WHEN p_scope = 'contemporary' THEN (play_season IS NOT NULL AND play_season = series_season)
      WHEN v_series_filter IS NOT NULL THEN series_num = v_series_filter
      ELSE TRUE
    END
  ),
  ed AS (
    SELECT
      s.route_slug, s.player_name, s.name, s.set_name, s.set_slug, s.tier, s.tier_rank,
      s.series_label, s.series_num, s.circulation_count, s.thumbnail_url, s.video_url, s.team_name, s.play_type,
      s.fmv_usd, s.floor_usd, s.high_offer_usd, s.fmv_confidence, s.fmv_computed_at,
      CASE WHEN p_wallet IS NULL THEN NULL ELSE COALESCE(ok.cnt, 0) > 0 END AS owned,
      COALESCE(ok.cnt, 0) AS owned_count,
      CASE WHEN p_wallet IS NULL THEN NULL
           ELSE (COALESCE(ok.cnt, 0) > 0 AND COALESCE(ok.any_locked, false)) END AS owned_locked
    FROM scoped s
    LEFT JOIN LATERAL (
      SELECT COUNT(*)::int AS cnt, bool_or(w.is_locked) AS any_locked
      FROM wallet_moments_cache w
      WHERE p_wallet IS NOT NULL
        AND w.wallet_address = p_wallet
        AND w.collection_id = p_collection_id
        AND w.edition_key = s.ext_key
    ) ok ON true
    ORDER BY
      CASE WHEN p_wallet IS NULL THEN NULL ELSE (COALESCE(ok.cnt, 0) > 0) END ASC NULLS FIRST,
      s.fmv_usd DESC NULLS LAST,
      s.route_slug  -- 2026-12-23: unique tiebreak, so equal-FMV rows keep one order across pages
    LIMIT v_safe_limit OFFSET v_safe_offset
  )
  SELECT COALESCE(jsonb_agg(to_jsonb(ed.*)), '[]'::jsonb) INTO result FROM ed;

  RETURN result;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_player_checklist_progress(p_collection_id uuid, p_player_slug text, p_scope text DEFAULT 'all_time'::text, p_wallet text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '8s'
AS $function$
DECLARE
  v_pinnacle_uuid CONSTANT uuid := '7dd9dd11-e8b6-45c4-ac99-71331f959714';
  v_series_filter int := NULL;
  v_player        RECORD;
  v_wallet_cached boolean := false;
  result          jsonb;
BEGIN
  IF p_scope ~ '^series_[0-9]+$' THEN
    v_series_filter := substring(p_scope from 8)::int;
  END IF;

  IF p_wallet IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM wallet_moments_cache w
      WHERE w.wallet_address = p_wallet AND w.collection_id = p_collection_id
    ) INTO v_wallet_cached;
  END IF;

  IF p_collection_id <> v_pinnacle_uuid THEN
    SELECT p.* INTO v_player
    FROM players p
    WHERE p.collection_id = p_collection_id
      AND (regexp_replace(lower(trim(p.name)), '[^a-z0-9]+', '-', 'g') = p_player_slug
             OR regexp_replace(lower(trim(extensions.unaccent(p.name))), '[^a-z0-9]+', '-', 'g') = p_player_slug)
    LIMIT 1;
  END IF;
  IF v_player IS NULL THEN
    RETURN jsonb_build_object('total',0,'owned',0,'locked_owned',0,'missing_count',0,'completion_pct',0,
      'cost_to_complete_usd',0,'stale_missing_pct',0,'wallet_cached',v_wallet_cached,
      'scope',p_scope,'by_tier','[]'::jsonb);
  END IF;

  -- 2026-12-23: ownership is read PER EDITION (the LATERAL below), not as one pass over the whole wallet.
  -- The whole-wallet pass cost a 20k-Moment wallet its full holding on every call; the probe uses the
  -- (wallet_address, collection_id, edition_key) index and reads only what is held among THESE editions.
  WITH base AS (
    SELECT
      e.external_id AS ext_key,
      e.tier::text AS tier,
      CASE e.tier::text
        WHEN 'ULTIMATE'   THEN 1 WHEN 'LEGENDARY'  THEN 2 WHEN 'CHAMPION'   THEN 3
        WHEN 'CHALLENGER' THEN 4 WHEN 'CONTENDER'  THEN 5 WHEN 'RARE'       THEN 6
        WHEN 'UNCOMMON'   THEN 7 WHEN 'FANDOM'     THEN 8 WHEN 'COMMON'     THEN 9
        ELSE 99 END AS tier_rank,
      e.series AS series_num,
      (CASE WHEN p_collection_id = 'dee28451-5d62-409e-a1ad-a83f763ac070'::uuid THEN
        (SELECT NULLIF(regexp_replace(cs.season, '[^0-9]', '', 'g'), '')::int
           FROM collection_series cs
          WHERE cs.collection_id = p_collection_id AND cs.series_number = e.series)
      ELSE (CASE e.series
        WHEN 0 THEN 2019 WHEN 1 THEN 2019 WHEN 2 THEN 2020 WHEN 3 THEN 2021
        WHEN 4 THEN 2021 WHEN 5 THEN 2022 WHEN 6 THEN 2023 WHEN 7 THEN 2024
        WHEN 8 THEN 2025 WHEN 9 THEN 2026 ELSE NULL END) END) AS series_season,
      (CASE WHEN e.game_date IS NULL THEN NULL
            WHEN EXTRACT(month FROM e.game_date) >= (CASE WHEN p_collection_id = 'dee28451-5d62-409e-a1ad-a83f763ac070'::uuid THEN 3 ELSE 8 END)
              THEN EXTRACT(year FROM e.game_date)::int
            ELSE EXTRACT(year FROM e.game_date)::int - 1 END) AS play_season,
      fmv.fmv_usd,
      ask.live_ask AS floor_usd,
      fmv.confidence::text AS fmv_confidence
    FROM editions e
    LEFT JOIN LATERAL (
      SELECT fmv_usd, confidence FROM fmv_snapshots
      WHERE edition_id = e.id ORDER BY computed_at DESC LIMIT 1
    ) fmv ON true
    LEFT JOIN LATERAL (
      SELECT a.ask AS live_ask
      FROM (
        SELECT afa.floor_ask AS ask, 1 AS pri
        FROM allday_edition_floor_ask afa
        WHERE e.collection_id = 'dee28451-5d62-409e-a1ad-a83f763ac070'::uuid
          AND afa.edition_id = e.id
        UNION ALL
        SELECT eo.low_ask, 2
        FROM edition_offers eo
        WHERE eo.collection_id = e.collection_id AND eo.external_id = e.external_id
          AND eo.low_ask > 0 AND eo.low_ask_confirmed_at > now() - interval '7 days'
        UNION ALL
        SELECT be.low_ask, 3
        FROM badge_editions be
        WHERE be.collection_id = e.collection_id AND be.external_id = e.external_id
          AND be.low_ask > 0 AND be.updated_at > now() - interval '7 days'
        ORDER BY pri
        LIMIT 1
      ) a
      WHERE fmv.fmv_usd IS NOT NULL AND a.ask <= fmv.fmv_usd * 3
    ) ask ON true
    WHERE e.collection_id = p_collection_id
      AND (e.player_id = v_player.id OR (e.player_name = v_player.name AND NOT public.edition_player_is_other_person(e.player_id, v_player.id)))
      AND e.thumbnail_url IS NOT NULL
  ),
  scoped AS (
    SELECT * FROM base
    WHERE CASE
      WHEN p_scope = 'contemporary' THEN (play_season IS NOT NULL AND play_season = series_season)
      WHEN v_series_filter IS NOT NULL THEN series_num = v_series_filter
      ELSE TRUE
    END
  ),
  joined AS (
    SELECT s.tier, s.tier_rank, s.fmv_usd, s.floor_usd, s.fmv_confidence,
      CASE WHEN p_wallet IS NULL THEN false ELSE COALESCE(ok.cnt,0) > 0 END AS owned,
      CASE WHEN p_wallet IS NULL THEN false ELSE (COALESCE(ok.cnt,0) > 0 AND COALESCE(ok.any_locked,false)) END AS owned_locked
    FROM scoped s
    LEFT JOIN LATERAL (
      SELECT COUNT(*)::int AS cnt, bool_or(w.is_locked) AS any_locked
      FROM wallet_moments_cache w
      WHERE p_wallet IS NOT NULL
        AND w.wallet_address = p_wallet
        AND w.collection_id = p_collection_id
        AND w.edition_key = s.ext_key
    ) ok ON true
  ),
  agg AS (
    SELECT
      COUNT(*) AS total,
      COUNT(*) FILTER (WHERE owned) AS owned_n,
      COUNT(*) FILTER (WHERE owned_locked) AS locked_owned_n,
      SUM(COALESCE(floor_usd, fmv_usd)) FILTER (WHERE NOT owned) AS cost,
      COUNT(*) FILTER (WHERE NOT owned AND fmv_confidence IN ('STALE','LOW','NO_DATA')) AS stale_n,
      COUNT(*) FILTER (WHERE NOT owned) AS missing_n
    FROM joined
  ),
  tiers AS (
    SELECT tier, MIN(tier_rank) AS rnk, COUNT(*) AS total,
      COUNT(*) FILTER (WHERE owned) AS owned_n,
      SUM(COALESCE(floor_usd, fmv_usd)) FILTER (WHERE NOT owned) AS cost_usd
    FROM joined GROUP BY tier
  )
  SELECT jsonb_build_object(
    'total', a.total,
    'owned', a.owned_n,
    'locked_owned', a.locked_owned_n,
    'missing_count', a.total - a.owned_n,
    'completion_pct', round(100.0 * a.owned_n / NULLIF(a.total,0), 1),
    'cost_to_complete_usd', round(COALESCE(a.cost,0)::numeric, 2),
    'stale_missing_pct', round(100.0 * a.stale_n / NULLIF(a.missing_n,0), 0),
    'wallet_cached', v_wallet_cached,
    'scope', p_scope,
    'by_tier', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('tier', t.tier, 'total', t.total, 'owned', t.owned_n, 'cost_usd', round(COALESCE(t.cost_usd,0)::numeric,2)) ORDER BY t.rnk, t.total DESC)
      FROM tiers t), '[]'::jsonb)
  ) INTO result FROM agg a;

  RETURN result;
END;
$function$;
