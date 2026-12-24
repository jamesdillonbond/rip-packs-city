-- 2026-12-23 ~9:45 PM PT (Claude Code cloud, evening full-audit pass).
-- get_team_activity: a bounded recent-first probe ahead of the per-edition path.
--
-- anon-exec: unchanged (get_team_activity) — CREATE OR REPLACE of an existing function, same signature; ACL preserved, read with has_function_privilege before the apply: anon=false, authenticated=false, service_role=true.
--
-- WHY
--   Vercel's 7-day error groups for the team pages carry about 15 groups of "get_team_activity ... canceling
--   statement due to statement timeout" and "read exceeded 10000ms", most of them NFL All Day teams
--   (carolina-panthers, new-england-patriots, philadelphia-eagles, tennessee-titans, san-francisco-49ers). The
--   section degrades to empty, so a team hub shows no recent sales for a team that sold an hour ago.
--   Every All Day team sits under the 09-01 gate (editions x window <= 2000), so each takes the per-edition
--   path. Measured about 9:27 PM PT for carolina-panthers (153 editions, limit 6): that path fetches 744 rows to
--   return 6, 2,314 buffers warm and 906 disk reads cold through the function. The newest-first walk the
--   09-01 migration moved AWAY from needs 139 rows and 195 buffers for the same team, because an NFL team
--   sells every day. The per-edition path was the right answer for a RARE team (detroit-shock: 78,291
--   buffers by the walk); it is the wrong one for a team with few editions that sells often, and the gate
--   cannot tell the two apart.
--
-- WHAT
--   For a team of 60+ editions under the gate, read the collection's newest 500 sales first and keep the
--   team's. If that holds at least limit+offset of them, they are the team's newest limit+offset and the
--   function returns. Otherwise it falls through to the per-edition path, which is unchanged, as is the
--   wide path and the Disney Pinnacle lane.
--
-- EXACT, NOT APPROXIMATE
--   A team sale inside the collection's newest 500 is newer than every sale outside them, so once
--   limit+offset team sales are found there no older row can belong in the answer. Fewer than that proves
--   nothing and the probe's rows are discarded. Sales with an identical sold_at are unordered in every
--   lane of this function (none has a tiebreak), before and after.
--   Proven on production at about 9:31 PM PT with the probe as a temporary function beside the live one: 72
--   served calls across nfl_all_day, candy_mlb and laliga_golazos at (limit, offset) = (6,0), (6,6), (12,0)
--   and (30,0): the same rows in all 72, byte-identical in 62, and the other 10 differ only in the order
--   of two sales sharing a timestamp.
--
-- COST (buffers through the function, the session's catalogs warmed first; 9:32 PM PT before)
--   five All Day teams at limit 6:              16,635 before (1,859 of them disk reads)
--   three Top Shot WNBA teams (probe misses):    8,399 before; a miss adds 388 buffers of the newest pages
--   controls (lakers wide, supersonics under 60 editions, carolina at limit 30 = wide): 2,067 before
--   The after figures are in the ledger entry for this migration.
--   The probe's inner LIMIT is the literal 500: a parameter there is planned as 10 % of the table in a
--   generic plan. Under 60 editions the per-edition path costs less than a missed probe, so it is skipped.
--
-- NOT FIXED HERE
--   A team the probe misses (the 15 Top Shot teams of 60 to 333 editions, all WNBA or expansion, out of
--   season in December) still takes the per-edition path and its cold reads.
--
-- REVERT
--   Re-apply the CREATE OR REPLACE FUNCTION public.get_team_activity block from
--   supabase/migrations/20260929055624_audit_20260928_pinnacle_tiles_named_by_pin.sql (body md5, whitespace
--   normalised: ea3dcf43da8b68aacdede6e8bb23d418) and point the drift-guard registration back at that file.
--   Signature, ACL, volatility and settings are the same in both, so no GRANT or REVOKE either way.

CREATE OR REPLACE FUNCTION public.get_team_activity(p_collection_id uuid, p_team_slug text, p_limit integer DEFAULT 30, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '8s'
AS $function$
DECLARE
  v_variants    text[];
  v_safe_limit  int := LEAST(GREATEST(COALESCE(p_limit, 30), 1), 100);
  v_safe_offset int := GREATEST(COALESCE(p_offset, 0), 0);
  v_edition_ids uuid[];
  v_n_eds       int;
  v_window      int;
  v_found       int;
  result        jsonb;
BEGIN
  -- 2026-09-26: Disney Pinnacle has no `editions` rows, so this section read
  -- [] and the franchise page hid it. Its sales are pinnacle_sales of the
  -- franchise's catalog pins (each pin's Franchises trait, ™/®/© stripped) by
  -- render_id, newest first. Same two shapes as the Top Shot lanes below: a
  -- per-pin window on idx_pinnacle_sales_render_id for a narrow franchise, a
  -- newest-first walk for a wide one (measured: Moana 4 pins 779 buffers,
  -- Star Wars 723 pins 719 buffers).
  IF p_collection_id = '7dd9dd11-e8b6-45c4-ac99-71331f959714'::uuid THEN
    DECLARE
      v_render_ids text[];
    BEGIN
      SELECT array_agg(DISTINCT f.name) INTO v_variants
      FROM pinnacle_catalog pc
      CROSS JOIN LATERAL unnest(pc.franchises) AS u(fr)
      CROSS JOIN LATERAL (SELECT btrim(regexp_replace(u.fr, '[™®©]', '', 'g')) AS name) f
      WHERE f.name <> ''
        AND regexp_replace(lower(f.name), '[^a-z0-9]+', '-', 'g') = p_team_slug;
      IF v_variants IS NULL THEN RETURN '[]'::jsonb; END IF;

      SELECT array_agg(pc.render_id) INTO v_render_ids
      FROM pinnacle_catalog pc
      WHERE EXISTS (
            SELECT 1 FROM unnest(pc.franchises) AS u(fr)
            WHERE btrim(regexp_replace(u.fr, '[™®©]', '', 'g')) = ANY (v_variants));
      IF v_render_ids IS NULL THEN RETURN '[]'::jsonb; END IF;

      v_window := v_safe_limit + v_safe_offset;

      SELECT COALESCE(jsonb_agg(to_jsonb(t.*)), '[]'::jsonb) INTO result FROM (
        SELECT
          pc.render_id                        AS route_slug,
          btrim(pc.characters[1])             AS player_name,
          btrim(pc.character_name)            AS pin_name,
          btrim(pc.set_name)                  AS set_name,
          v_variants[1]                       AS team_name,
          NULL::text                          AS play_type,
          pc.variant                          AS tier,
          pc.thumbnail_url,
          ts.serial_number,
          ts.price_usd,
          ts.sold_at,
          ts.marketplace
        FROM (
          SELECT cand.render_id, cand.serial_number, cand.price_usd, cand.sold_at, cand.marketplace, cand.id
          FROM (
            SELECT s.render_id, s.serial_number, s.price_usd, s.sold_at, s.marketplace, s.id
            FROM unnest(v_render_ids) AS r(id)
            CROSS JOIN LATERAL (
              SELECT ps.render_id, ps.serial_number, ps.sale_price_usd AS price_usd, ps.sold_at,
                     NULL::text AS marketplace, ps.id
              FROM pinnacle_sales ps
              WHERE ps.render_id = r.id
              ORDER BY ps.sold_at DESC NULLS LAST, ps.id DESC
              LIMIT v_window
            ) s
            WHERE array_length(v_render_ids, 1)::bigint * v_window::bigint <= 2000
            UNION ALL
            SELECT ps.render_id, ps.serial_number, ps.sale_price_usd, ps.sold_at, NULL::text, ps.id
            FROM (
              SELECT ps0.* FROM pinnacle_sales ps0
              WHERE array_length(v_render_ids, 1)::bigint * v_window::bigint > 2000
                AND ps0.render_id = ANY (v_render_ids)
              ORDER BY ps0.sold_at DESC NULLS LAST, ps0.id DESC
              LIMIT v_window
            ) ps
          ) cand
          ORDER BY cand.sold_at DESC NULLS LAST, cand.id DESC
          LIMIT v_safe_limit OFFSET v_safe_offset
        ) ts
        JOIN pinnacle_catalog pc ON pc.render_id = ts.render_id
        ORDER BY ts.sold_at DESC NULLS LAST, ts.id DESC
      ) t;
      RETURN result;
    END;
  END IF;

  SELECT array_agg(DISTINCT team_name) INTO v_variants
  FROM editions
  WHERE collection_id = p_collection_id
    AND team_name IS NOT NULL
    AND regexp_replace(lower(trim(team_name)), '[^a-z0-9]+', '-', 'g') = ANY (ARRAY(SELECT unnest(public.team_franchise_slugs(p_collection_id, p_team_slug))));  -- 2026-09-25 (batch 62): the whole franchise, historic labels included; ARRAY(SELECT …) is an InitPlan (the helper runs once)
  IF v_variants IS NULL THEN RETURN '[]'::jsonb; END IF;

  SELECT array_agg(id) INTO v_edition_ids
  FROM editions
  WHERE collection_id = p_collection_id
    AND team_name = ANY(v_variants);
  IF v_edition_ids IS NULL THEN RETURN '[]'::jsonb; END IF;

  v_n_eds  := COALESCE(array_length(v_edition_ids, 1), 0);
  v_window := v_safe_limit + v_safe_offset;

  IF v_n_eds >= 60 AND (v_n_eds::bigint * v_window::bigint) <= 2000 THEN
    -- 2026-12-23: RECENT-FIRST PROBE, ahead of the per-edition path below. That path reads every
    -- edition's own newest rows (carolina-panthers, 153 editions: 744 rows, 2,314 buffers, ~900 disk
    -- reads cold) to return 6, and under a storage stall those scattered reads blew the 8 s budget on
    -- team hubs. A team that sells every day has its newest rows among the collection's newest 500,
    -- which are the pages every writer and reader keeps in memory (same team: 139 rows, 195 buffers).
    -- EXACT, never approximate: if the collection's newest 500 sales hold at least limit+offset of the
    -- team's, those ARE the team's newest limit+offset (ties on sold_at are unordered in every lane).
    -- Fewer than that proves nothing, so the per-edition path below runs as before.
    -- The inner LIMIT is a literal on purpose (a parameter there is planned as 10 % of the table in a
    -- generic plan). Under 60 editions the per-edition path is cheaper than a missed probe, so it is
    -- skipped. Measured 12-23: serves 31 of 32 All Day teams of 60+ editions, 0 of 15 on Top Shot,
    -- where a miss adds 388 buffers of the newest pages.
    WITH probe AS MATERIALIZED (
      SELECT w.edition_id, w.serial_number, w.price_usd, w.sold_at, w.marketplace
      FROM (
        SELECT s.edition_id, s.serial_number, s.price_usd, s.sold_at, s.marketplace
        FROM sales s
        WHERE s.collection_id = p_collection_id
        ORDER BY s.sold_at DESC
        LIMIT 500
      ) w
      WHERE w.edition_id = ANY (v_edition_ids)
      ORDER BY w.sold_at DESC
      LIMIT v_window
    )
    SELECT (SELECT count(*) FROM probe),
           (SELECT COALESCE(jsonb_agg(to_jsonb(t.*)), '[]'::jsonb) FROM (
              SELECT
                COALESCE(e.external_id, e.id::text) AS route_slug,
                e.player_name,
                e.set_name,
                e.team_name,
                e.play_type,
                e.tier::text                        AS tier,
                e.thumbnail_url,
                ts.serial_number,
                ts.price_usd,
                ts.sold_at,
                ts.marketplace
              FROM (
                SELECT p.edition_id, p.serial_number, p.price_usd, p.sold_at, p.marketplace
                FROM probe p
                ORDER BY p.sold_at DESC
                LIMIT v_safe_limit OFFSET v_safe_offset
              ) ts
              JOIN editions e ON e.id = ts.edition_id
              ORDER BY ts.sold_at DESC
            ) t)
    INTO v_found, result;
    IF v_found >= v_window THEN
      RETURN result;
    END IF;
  END IF;

  IF v_n_eds > 0 AND (v_n_eds::bigint * v_window::bigint) <= 2000 THEN
    -- NARROW TEAM: take each edition's own most-recent window via
    -- sales_YYYY_edition_id_sold_at_idx, then merge. Bounded by the gate above.
    SELECT COALESCE(jsonb_agg(to_jsonb(t.*)), '[]'::jsonb) INTO result FROM (
      SELECT
        COALESCE(e.external_id, e.id::text) AS route_slug,
        e.player_name,
        e.set_name,
        e.team_name,
        e.play_type,
        e.tier::text                        AS tier,
        e.thumbnail_url,
        ts.serial_number,
        ts.price_usd,
        ts.sold_at,
        ts.marketplace
      FROM (
        SELECT cand.edition_id, cand.serial_number, cand.price_usd, cand.sold_at, cand.marketplace
        FROM unnest(v_edition_ids) AS ed(id)
        CROSS JOIN LATERAL (
          SELECT s.edition_id, s.serial_number, s.price_usd, s.sold_at, s.marketplace
          FROM sales s
          WHERE s.collection_id = p_collection_id
            AND s.edition_id = ed.id
          ORDER BY s.sold_at DESC
          LIMIT v_window
        ) cand
        ORDER BY cand.sold_at DESC
        LIMIT v_safe_limit OFFSET v_safe_offset
      ) ts
      JOIN editions e ON e.id = ts.edition_id
      ORDER BY ts.sold_at DESC
    ) t;
  ELSE
    -- WIDE TEAM: unchanged from the pre-2026-09-01 body. Do not "simplify" this away.
    SELECT COALESCE(jsonb_agg(to_jsonb(t.*)), '[]'::jsonb) INTO result FROM (
      SELECT
        COALESCE(e.external_id, e.id::text) AS route_slug,
        e.player_name,
        e.set_name,
        e.team_name,
        e.play_type,
        e.tier::text                        AS tier,
        e.thumbnail_url,
        ts.serial_number,
        ts.price_usd,
        ts.sold_at,
        ts.marketplace
      FROM (
        SELECT s.edition_id, s.serial_number, s.price_usd, s.sold_at, s.marketplace
        FROM sales s
        WHERE s.collection_id = p_collection_id
          AND s.edition_id = ANY(v_edition_ids)
        ORDER BY s.sold_at DESC
        LIMIT v_safe_limit OFFSET v_safe_offset
      ) ts
      JOIN editions e ON e.id = ts.edition_id
      ORDER BY ts.sold_at DESC
    ) t;
  END IF;

  RETURN result;
END;
$function$;

-- Post-conditions: the settings and the ACL are what they were.
DO $$
DECLARE
  f regprocedure := 'public.get_team_activity(uuid,text,integer,integer)'::regprocedure;
  cfg text[];
BEGIN
  SELECT proconfig INTO cfg FROM pg_proc WHERE oid = f;
  IF cfg IS DISTINCT FROM ARRAY['search_path=public', 'statement_timeout=8s'] THEN
    RAISE EXCEPTION 'get_team_activity settings changed: %', cfg;
  END IF;
  IF has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE') THEN
    RAISE EXCEPTION 'anon or authenticated can execute get_team_activity';
  END IF;
  IF NOT has_function_privilege('service_role', f, 'EXECUTE') THEN
    RAISE EXCEPTION 'service_role cannot execute get_team_activity';
  END IF;
  IF (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'get_team_activity') <> 1 THEN
    RAISE EXCEPTION 'get_team_activity has more than one overload';
  END IF;
END $$;
