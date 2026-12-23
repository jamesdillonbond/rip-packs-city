-- DB invariant: public.get_team_checklist + public.get_team_checklist_progress —
-- the Pinnacle branch (the franchise checklist and its progress bar). Added
-- 2026-09-26: ownership was joined on pinnacle_editions.external_id, which
-- matched none of the keys wallets hold, so every wallet read 0 owned. Claims:
--
--   1. The checklist lists the franchise's catalog pins (™ stripped, every
--      franchise a pin names), ownership by the PIN held (render_id) — owning
--      one pin of a set-level key does not mark its siblings owned.
--   2. owned / owned_count / owned_locked per pin; no wallet -> owned NULL.
--   3. Progress counts the same pins: owned, locked, completion, cost to
--      complete over the pins NOT held (floor, else FMV), per tier.
--   4. series_<year> scopes to the pin's own series.
--   5. A franchise no catalog pin names falls through to the legacy read, and
--      its ownership now matches the legacy key the wallet holds.
--
-- The function DDL below is VERBATIM from the committed migration
-- (get_team_activity / get_team_checklist / get_team_top_editions / get_series_editions:
-- supabase/migrations/20260929055624_audit_20260928_pinnacle_tiles_named_by_pin.sql; the rest:)
-- (supabase/migrations/20260926211121_audit_20260926_pinnacle_franchise_checklist_sees_what_a_wallet_holds.sql);
-- generic-arm floor_usd re-pinned 2026-10-03 to the LIVE low ask by
-- supabase/migrations/20261003180606_audit_20261003_team_checklist_cost_live_ask_needs_an_fmv_to_check_it_against.sql
-- (get_team_checklist_progress, verbatim from that file); get_team_checklist's
-- rows also carry high_offer_usd since
-- supabase/migrations/20261003182955_audit_20261003_team_checklist_rows_carry_the_high_offer.sql
-- (verbatim from that file).
-- get_team_checklist_progress re-pinned 2026-12-23 (generic arm reads ownership per team edition) to
-- supabase/migrations/20261223163656_audit_20261223_team_checklist_progress_reads_ownership_per_team_edition.sql
-- (verbatim from that file).
-- Both functions' DDL re-pinned 2026-10-27 to
-- supabase/migrations/20261028022241_audit_20261027_allday_team_checklist_contemporary.sql (series_season reads
-- collection_series on NFL All Day; every other collection keeps the Top Shot CASE).
-- get_team_checklist re-pinned 2026-12-23 (generic arm: ownership per team edition + a unique tiebreak on the
-- page order) to supabase/migrations/20261223173442_audit_20261223_checklists_read_ownership_per_edition_and_page_by_a_unique_key.sql (verbatim from that file).
--
--   6. (2026-12-23) THE GENERIC ARM, which this pin never exercised: a Top Shot team's editions, ownership +
--      lock state per edition for a wallet (collection-scoped), missing rows first, equal-FMV rows in ONE
--      order (route_slug) so walking pages never repeats or skips a row, and progress over the same rows
--      with cost = a connected live ask, else FMV, else nothing.
-- __tests__/db-invariants-drift-guard.test.ts fails CI on drift.
--
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE TABLE public.pinnacle_catalog (
  render_id text PRIMARY KEY, franchises text[], characters text[], character_name text,
  set_name text, variant text, series_name text, total_minted int, thumbnail_url text,
  fmv_usd numeric, floor_ask numeric, fmv_confidence text, fmv_computed_at timestamptz);
CREATE TABLE public.wallet_moments_cache (
  wallet_address text, collection_id uuid, edition_key text, render_id text, is_locked boolean);
CREATE TABLE public.pinnacle_editions (
  id text PRIMARY KEY, external_id text, franchise text, character_name text, variant_type text,
  set_name text, series_year int, mint_count int, thumbnail_url text);
-- Generic-arm relations (claim 6). The same shapes supabase/tests/get_player_checklist.sql builds.
CREATE TABLE public.editions (id uuid PRIMARY KEY, collection_id uuid, external_id text, player_id uuid, player_name text, name text, set_name text,
  tier text, series int, circulation_count int, thumbnail_url text, video_url text, team_name text, play_type text, game_date date);
CREATE TABLE public.fmv_snapshots (edition_id uuid, fmv_usd numeric, confidence text, computed_at timestamptz);
CREATE TABLE public.allday_edition_floor_ask (edition_id uuid, floor_ask numeric);
CREATE TABLE public.edition_offers (collection_id uuid, external_id text, low_ask numeric, low_ask_confirmed_at timestamptz, highest_offer numeric, updated_at timestamptz);
CREATE TABLE public.badge_editions (collection_id uuid, external_id text, low_ask numeric, updated_at timestamptz);
CREATE TABLE public.collection_series (collection_id uuid, series_number int, season text);
-- Stub (the real helper adds a franchise's historic labels; not itself pinned here).
CREATE FUNCTION public.team_franchise_slugs(p_collection_id uuid, p_team_slug text) RETURNS text[]
 LANGUAGE sql STABLE AS $$ SELECT ARRAY[p_team_slug] $$;
CREATE FUNCTION public.get_pinnacle_edition_fmv_collapsed(p_id text)
 RETURNS TABLE(fmv_usd numeric, floor_usd numeric, confidence text, computed_at timestamptz)
 LANGUAGE sql STABLE AS $$ SELECT 3::numeric, 2::numeric, 'LOW', now() WHERE p_id IS NOT NULL $$;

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
CREATE OR REPLACE FUNCTION public.get_team_checklist_progress(p_collection_id uuid, p_team_slug text, p_scope text DEFAULT 'all_time'::text, p_wallet text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '8s'
AS $function$
DECLARE
  v_pinnacle_uuid CONSTANT uuid := '7dd9dd11-e8b6-45c4-ac99-71331f959714';
  v_series_filter int := NULL;
  v_team_variants text[];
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
      joined AS (
        SELECT
          pc.variant AS tier,
          99 AS tier_rank,
          pc.fmv_usd,
          -- 2026-11-23: a live ask counts toward cost only within 3x the pin's FMV (the generic arm's rule since
          -- 2026-10-03, and what the checklist's copy already promised). A raw ask put a never-sold $1,000,000
          -- 1/1 listing into Mickey & Friends' cost ($1.83M); past 3x -> its FMV; no FMV -> unpriced (no cost).
          CASE WHEN pc.fmv_usd > 0 AND pc.floor_ask <= pc.fmv_usd * 3 THEN pc.floor_ask END AS floor_usd,
          pc.fmv_confidence::text AS fmv_confidence,
          CASE WHEN p_wallet IS NULL THEN false ELSE COALESCE(ok.cnt,0) > 0 END AS owned,
          CASE WHEN p_wallet IS NULL THEN false ELSE (COALESCE(ok.cnt,0) > 0 AND COALESCE(ok.any_locked,false)) END AS owned_locked
        FROM pinnacle_catalog pc
        LEFT JOIN owned_renders ok ON ok.rid = pc.render_id
        WHERE EXISTS (
            SELECT 1 FROM unnest(pc.franchises) AS u(fr)
            WHERE btrim(regexp_replace(u.fr, '[™®©]', '', 'g')) = ANY (v_team_variants))
          AND (v_series_filter IS NULL OR pc.series_name = v_series_filter::text)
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
    END IF;

    SELECT array_agg(DISTINCT franchise) INTO v_team_variants
    FROM pinnacle_editions
    WHERE franchise IS NOT NULL
      AND regexp_replace(lower(trim(franchise)), '[^a-z0-9]+', '-', 'g') = p_team_slug;
    IF v_team_variants IS NULL THEN
      RETURN jsonb_build_object('total',0,'owned',0,'locked_owned',0,'missing_count',0,'completion_pct',0,
        'cost_to_complete_usd',0,'stale_missing_pct',0,'wallet_cached',v_wallet_cached,
        'scope',p_scope,'by_tier','[]'::jsonb);
    END IF;

    WITH owned_keys AS (
      SELECT w.edition_key AS ek, COUNT(*)::int AS cnt, bool_or(w.is_locked) AS any_locked
      FROM wallet_moments_cache w
      WHERE p_wallet IS NOT NULL AND w.wallet_address = p_wallet AND w.collection_id = p_collection_id
      GROUP BY w.edition_key
    ),
    joined AS (
      SELECT
        pe.variant_type AS tier,
        99 AS tier_rank,
        fmv.fmv_usd,
        fmv.floor_usd,
        fmv.confidence::text AS fmv_confidence,
        CASE WHEN p_wallet IS NULL THEN false ELSE COALESCE(ok.cnt,0) > 0 END AS owned,
        CASE WHEN p_wallet IS NULL THEN false ELSE (COALESCE(ok.cnt,0) > 0 AND COALESCE(ok.any_locked,false)) END AS owned_locked
      FROM pinnacle_editions pe
      -- PIN-FMV-REKEY Wave 2: per-render FMV via the collapse helper.
      LEFT JOIN LATERAL public.get_pinnacle_edition_fmv_collapsed(pe.id) fmv ON true
      LEFT JOIN owned_keys ok ON ok.ek = pe.id  -- 2026-09-26: wmc keys Pinnacle by the legacy key (= id); external_id matched none
      WHERE pe.franchise = ANY(v_team_variants)
        AND pe.thumbnail_url IS NOT NULL
        AND (v_series_filter IS NULL OR pe.series_year = v_series_filter)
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

  ELSE
    SELECT array_agg(DISTINCT team_name) INTO v_team_variants
    FROM editions
    WHERE collection_id = p_collection_id
      AND team_name IS NOT NULL
      AND regexp_replace(lower(trim(team_name)), '[^a-z0-9]+', '-', 'g') = ANY (ARRAY(SELECT unnest(public.team_franchise_slugs(p_collection_id, p_team_slug))));  -- 2026-09-25 (batch 62): the whole franchise, historic labels included; ARRAY(SELECT …) is an InitPlan (the helper runs once)
    IF v_team_variants IS NULL THEN
      RETURN jsonb_build_object('total',0,'owned',0,'locked_owned',0,'missing_count',0,'completion_pct',0,
        'cost_to_complete_usd',0,'stale_missing_pct',0,'wallet_cached',v_wallet_cached,
        'scope',p_scope,'by_tier','[]'::jsonb);
    END IF;

    -- 2026-12-23: ownership is read PER TEAM EDITION (the LATERAL in `joined`), not as one pass over the
    -- whole wallet. The whole-wallet pass needed is_locked from the heap for every held row: 44,600 blocks
    -- for a 20k-Moment wallet on every team card, 9 s cold. The probe uses the
    -- (wallet_address, collection_id, edition_key) index and touches the heap only for rows held in THIS team.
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
          -- NFL All Day (2026-10-27): its own season map — collection_series pairs a season series with that
          -- season's historical series, so a historical moment (old game_date) is never contemporary.
          (SELECT NULLIF(regexp_replace(cs.season, '[^0-9]', '', 'g'), '')::int
             FROM collection_series cs
            WHERE cs.collection_id = p_collection_id AND cs.series_number = e.series)
        ELSE (CASE e.series
          WHEN 0 THEN 2019 WHEN 1 THEN 2019 WHEN 2 THEN 2020 WHEN 3 THEN 2021
          WHEN 4 THEN 2021 WHEN 5 THEN 2022 WHEN 6 THEN 2023 WHEN 7 THEN 2024
          WHEN 8 THEN 2025 WHEN 9 THEN 2026 ELSE NULL END) END) AS series_season,
        (CASE WHEN e.game_date IS NULL THEN NULL
              -- NFL All Day (2026-10-28): its season opens in MARCH — the draft (late April) and Rookie Debut / preseason
              -- (July–August) belong to the season that follows; January–February (playoffs, Super Bowl) close the one
              -- before. Top Shot's August cutoff put 2025's NFL Draft + Rookie Debut (136 editions) in season 2024.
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
    joined AS (
      SELECT s.tier, s.tier_rank, s.fmv_usd, s.floor_usd, s.fmv_confidence,
        CASE WHEN p_wallet IS NULL THEN false ELSE COALESCE(ok.cnt,0) > 0 END AS owned,
        CASE WHEN p_wallet IS NULL THEN false ELSE (COALESCE(ok.cnt,0) > 0 AND COALESCE(ok.any_locked,false)) END AS owned_locked
      FROM scoped s
      LEFT JOIN LATERAL (
        SELECT COUNT(*)::int AS cnt, bool_or(w.is_locked) AS any_locked
        FROM wallet_moments_cache w
        WHERE p_wallet IS NOT NULL AND w.wallet_address = p_wallet AND w.collection_id = p_collection_id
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
  END IF;

  RETURN result;
END;
$function$;

\set pin '''7dd9dd11-e8b6-45c4-ac99-71331f959714'''
\set w '''0xabc'''

-- r1 + r2 share the legacy key SW-A:Standard:1 (two pins of one set-level key).
INSERT INTO public.pinnacle_catalog (render_id, franchises, characters, character_name, set_name, variant, series_name, total_minted, thumbnail_url, fmv_usd, floor_ask, fmv_confidence) VALUES
  ('r1', ARRAY['Star Wars™'], ARRAY['Luke Skywalker'], 'Luke Skywalker', 'Set A', 'Standard', '2024', 100, '/img/r1', 10, 8,    'HIGH'),
  ('r2', ARRAY['Star Wars'],  ARRAY['Leia'],           'Leia',           'Set A', 'Standard', '2024',  50, '/img/r2', 5,  NULL, 'LOW'),
  ('r3', ARRAY['Star Wars'],  ARRAY['Han Solo'],       'Han Solo',       'Set B', 'Golden',   '2025',  10, '/img/r3', 20, 15,   'MEDIUM'),
  ('r4', ARRAY['Moana'],      ARRAY['Moana'],          'Moana',          'Set C', 'Standard', '2025',  25, '/img/r4', 7,  6,    'MEDIUM');
-- The wallet holds r1 twice (one locked) and r4 (another franchise).
INSERT INTO public.wallet_moments_cache (wallet_address, collection_id, edition_key, render_id, is_locked) VALUES
  (:w, :pin::uuid, 'SW-A:Standard:1', 'r1', true),
  (:w, :pin::uuid, 'SW-A:Standard:1', 'r1', false),
  (:w, :pin::uuid, 'MOA-C:Standard:1', 'r4', false),
  (:w, :pin::uuid, 'MRV:Standard:1', NULL, false);
-- Marvel exists ONLY in pinnacle_editions (the legacy fallback); external_id is NOT the key wallets hold.
INSERT INTO public.pinnacle_editions (id, external_id, franchise, character_name, variant_type, set_name, series_year, mint_count, thumbnail_url) VALUES
  ('MRV:Standard:1', '12345', 'Marvel', 'Iron Man', 'Standard', 'Marvel Set', 2024, 500, '/img/m1');

-- ── 1+2. checklist: every Star Wars pin; ownership by the PIN held ───────────
SELECT _assert_eq(jsonb_array_length(public.get_team_checklist(:pin::uuid, 'star-wars', 'all_time', NULL, 60, 0))::text, '3', 'lists every pin naming Star Wars, ™ or not');
SELECT _assert(public.get_team_checklist(:pin::uuid, 'star-wars', 'all_time', NULL, 60, 0) -> 0 -> 'owned' = 'null'::jsonb, 'no wallet -> owned is null, never false');
SELECT _assert_eq((SELECT string_agg((x->>'route_slug') || ':' || (x->>'owned') || ':' || (x->>'owned_count') || ':' || (x->>'owned_locked'), ',')
                   FROM jsonb_array_elements(public.get_team_checklist(:pin::uuid, 'star-wars', 'all_time', :w, 60, 0)) x),
  'r3:false:0:false,r2:false:0:false,r1:true:2:true',
  'missing first by FMV, then held; r1 held twice and locked; r2 shares r1''s legacy key but is NOT held');
SELECT _assert_eq((SELECT string_agg(x->>'route_slug', ',') FROM jsonb_array_elements(public.get_team_checklist(:pin::uuid, 'star-wars', 'series_2025', NULL, 60, 0)) x),
  'r3', 'series_<year> scopes to the pin''s own series');

-- ── 3. progress over the same pins ────────────────────────────────────────────
-- #23 (2026-09-28): the tile TITLE is the pin's own name, never its first character.
UPDATE public.pinnacle_catalog SET character_name = 'Rebel Salute' WHERE render_id = 'r2';
SELECT _assert_eq((SELECT x->>'pin_name' || '|' || (x->>'player_name') FROM jsonb_array_elements(public.get_team_checklist(:pin::uuid, 'star-wars', 'all_time', :w, 60, 0)) x WHERE x->>'route_slug' = 'r2'),
  'Rebel Salute|Leia', 'pin_name = the pin''s own name; player_name stays the character');
SELECT _assert_eq((public.get_team_checklist_progress(:pin::uuid, 'star-wars', 'all_time', :w) ->> 'total'), '3', 'progress total = the checklist''s pins');
SELECT _assert_eq((public.get_team_checklist_progress(:pin::uuid, 'star-wars', 'all_time', :w) ->> 'owned'), '1', 'owned = pins held (r1), not keys');
SELECT _assert_eq((public.get_team_checklist_progress(:pin::uuid, 'star-wars', 'all_time', :w) ->> 'locked_owned'), '1', 'r1 has a locked copy');
SELECT _assert_eq((public.get_team_checklist_progress(:pin::uuid, 'star-wars', 'all_time', :w) ->> 'cost_to_complete_usd'), '20.00', 'cost = r3 floor 15 + r2 FMV 5 (no floor)');
SELECT _assert_eq((public.get_team_checklist_progress(:pin::uuid, 'star-wars', 'all_time', :w) ->> 'completion_pct'), '33.3', 'completion 1 of 3');
-- 2026-11-23: an ask above 3x FMV counts at FMV; an ask on a pin with no FMV adds nothing (was the raw ask).
UPDATE public.pinnacle_catalog SET floor_ask = 1000000 WHERE render_id = 'r3';
SELECT _assert_eq((public.get_team_checklist_progress(:pin::uuid, 'star-wars', 'all_time', :w) ->> 'cost_to_complete_usd'), '25.00', 'r3 ask 1,000,000 > 3x FMV 20 -> counts at FMV 20; + r2 FMV 5');
UPDATE public.pinnacle_catalog SET fmv_usd = NULL, floor_ask = 1000000 WHERE render_id = 'r3';
SELECT _assert_eq((public.get_team_checklist_progress(:pin::uuid, 'star-wars', 'all_time', :w) ->> 'cost_to_complete_usd'), '5.00', 'a never-priced pin''s ask adds nothing to the cost');
UPDATE public.pinnacle_catalog SET fmv_usd = 20, floor_ask = 15 WHERE render_id = 'r3';
SELECT _assert_eq((public.get_team_checklist_progress(:pin::uuid, 'star-wars', 'all_time', :w) ->> 'wallet_cached'), 'true', 'wallet_cached true for a cached wallet');
SELECT _assert_eq((public.get_team_checklist_progress(:pin::uuid, 'star-wars', 'series_2025', :w) ->> 'total'), '1', 'series scope in progress too');
SELECT _assert_eq((public.get_team_checklist_progress(:pin::uuid, 'moana', 'all_time', :w) ->> 'owned'), '1', 'a catalog-only franchise sees the held pin');

-- ── 5. legacy fallback, ownership by the legacy key ───────────────────────────
SELECT _assert_eq((public.get_team_checklist(:pin::uuid, 'marvel', 'all_time', :w, 60, 0) -> 0 ->> 'owned'), 'true', 'fallback: ownership matches the legacy key the wallet holds (was external_id: never)');
SELECT _assert_eq((public.get_team_checklist_progress(:pin::uuid, 'marvel', 'all_time', :w) ->> 'owned'), '1', 'fallback progress owned 1');
SELECT _assert_eq(public.get_team_checklist(:pin::uuid, 'no-such-franchise', 'all_time', :w, 60, 0)::text, '[]', 'unknown slug -> []');
SELECT _assert_eq((public.get_team_checklist_progress(:pin::uuid, 'no-such-franchise', 'all_time', :w) ->> 'total'), '0', 'unknown slug -> total 0');

-- ── 6. the generic arm (Top Shot): ownership per edition, one page order, progress over the same rows ──
\set ts '''95f28a17-224a-4025-96ad-adf8a4c63bfd'''
INSERT INTO public.editions (id, collection_id, external_id, player_name, name, set_name, tier, series, circulation_count, thumbnail_url, team_name) VALUES
  -- three COMMONs priced the SAME ($7), inserted in REVERSE key order: only a tiebreak lists them 8:2, 8:3, 8:4
  ('e6000000-0000-4000-8000-000000000004', :ts, '8:4', 'D', 'd', 'Base Set', 'COMMON', 8, 9000, 't', 'Portland Trail Blazers'),
  ('e6000000-0000-4000-8000-000000000003', :ts, '8:3', 'C', 'c', 'Base Set', 'COMMON', 8, 9000, 't', 'Portland Trail Blazers'),
  ('e6000000-0000-4000-8000-000000000002', :ts, '8:2', 'B', 'b', 'Base Set', 'COMMON', 8, 9000, 't', 'Portland Trail Blazers'),
  -- priced $100 with a connected live ask of $120
  ('e6000000-0000-4000-8000-000000000001', :ts, '8:1', 'A', 'a', 'Holo Icon', 'LEGENDARY', 8, 99, 't', 'Portland Trail Blazers'),
  -- never priced, another series
  ('e6000000-0000-4000-8000-000000000005', :ts, '2:5', 'E', 'e', 'Base Set', 'RARE', 2, 400, 't', 'Portland Trail Blazers'),
  -- another team: never on this checklist
  ('e6000000-0000-4000-8000-000000000006', :ts, '8:6', 'F', 'f', 'Base Set', 'COMMON', 8, 9000, 't', 'Los Angeles Lakers'),
  -- no thumbnail: excluded
  ('e6000000-0000-4000-8000-000000000007', :ts, '8:7', 'G', 'g', 'Base Set', 'COMMON', 8, 9000, NULL, 'Portland Trail Blazers');
INSERT INTO public.fmv_snapshots VALUES
  ('e6000000-0000-4000-8000-000000000001', 100, 'HIGH', now() - interval '1 hour'),
  ('e6000000-0000-4000-8000-000000000002', 7, 'HIGH', now() - interval '1 hour'),
  ('e6000000-0000-4000-8000-000000000003', 7, 'HIGH', now() - interval '1 hour'),
  ('e6000000-0000-4000-8000-000000000004', 7, 'HIGH', now() - interval '1 hour'),
  ('e6000000-0000-4000-8000-000000000006', 3, 'HIGH', now() - interval '1 hour');
INSERT INTO public.edition_offers VALUES (:ts, '8:1', 120, now() - interval '1 day', 90, now() - interval '1 day');
-- the wallet holds 8:4 twice (one locked); the same key in ANOTHER collection must not count
INSERT INTO public.wallet_moments_cache (wallet_address, collection_id, edition_key, render_id, is_locked) VALUES
  ('0xgen', :ts, '8:4', NULL, true), ('0xgen', :ts, '8:4', NULL, false),
  ('0xgen', 'dee28451-5d62-409e-a1ad-a83f763ac070', '8:1', NULL, false);

SELECT _assert_eq(
  (SELECT string_agg(e->>'route_slug', ',' ORDER BY ord) FROM jsonb_array_elements(public.get_team_checklist(:ts::uuid, 'portland-trail-blazers', 'all_time', NULL, 60, 0)) WITH ORDINALITY t(e, ord)),
  '8:1,8:2,8:3,8:4,2:5', 'generic arm: the team''s five editions, highest FMV first, EQUAL FMV in route_slug order, unpriced last; never the Lakers row or the thumbnail-less one');
SELECT _assert_eq(
  (SELECT string_agg(public.get_team_checklist(:ts::uuid, 'portland-trail-blazers', 'all_time', NULL, 1, o) -> 0 ->> 'route_slug', ',' ORDER BY o) FROM generate_series(0, 4) o),
  '8:1,8:2,8:3,8:4,2:5', 'walking one row a page never repeats or skips an equal-FMV row');
SELECT _assert_eq(
  (SELECT string_agg(e->>'route_slug' || ':' || (e->>'owned') || ':' || (e->>'owned_count') || ':' || (e->>'owned_locked'), ',' ORDER BY ord)
     FROM jsonb_array_elements(public.get_team_checklist(:ts::uuid, 'portland-trail-blazers', 'all_time', '0xgen', 60, 0)) WITH ORDINALITY t(e, ord)),
  '8:1:false:0:false,8:2:false:0:false,8:3:false:0:false,2:5:false:0:false,8:4:true:2:true',
  'generic arm: owned / owned_count / owned_locked per edition, missing first; the All Day 8:1 row does not count');
SELECT _assert_eq(
  (SELECT string_agg(COALESCE(e->>'owned', 'null'), ',') FROM jsonb_array_elements(public.get_team_checklist(:ts::uuid, 'portland-trail-blazers', 'all_time', NULL, 60, 0)) e),
  'null,null,null,null,null', 'generic arm: no wallet -> owned is null, never false');
SELECT _assert_eq(
  (SELECT p->>'total' || '|' || (p->>'owned') || '|' || (p->>'locked_owned') || '|' || (p->>'missing_count') || '|' || (p->>'completion_pct') || '|' || (p->>'cost_to_complete_usd') || '|' || (p->>'wallet_cached')
     FROM public.get_team_checklist_progress(:ts::uuid, 'portland-trail-blazers', 'all_time', '0xgen') p),
  '5|1|1|4|20.0|134.00|true', 'generic progress: owned + locked counted per edition; cost = ask 120 + FMV 7 + FMV 7 + nothing for the unpriced row');
SELECT _assert_eq(
  (SELECT p->>'total' || '|' || (p->>'owned') || '|' || (p->>'cost_to_complete_usd') || '|' || (p->>'wallet_cached')
     FROM public.get_team_checklist_progress(:ts::uuid, 'portland-trail-blazers', 'all_time', NULL) p),
  '5|0|141.00|false', 'generic progress with no wallet: nothing owned, cost over all five');
SELECT _assert_eq(
  (SELECT string_agg(e->>'route_slug', ',') FROM jsonb_array_elements(public.get_team_checklist(:ts::uuid, 'portland-trail-blazers', 'series_2', '0xgen', 60, 0)) e)
    || '|' || (public.get_team_checklist_progress(:ts::uuid, 'portland-trail-blazers', 'series_2', '0xgen') ->> 'total'),
  '2:5|1', 'generic arm: series scope narrows both reads the same way');

SELECT '✓ get_team_checklist + get_team_checklist_progress: all assertions passed' AS result;

ROLLBACK;
