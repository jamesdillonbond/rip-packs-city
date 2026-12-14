-- audit_20261213_top_owned_moments_page_before_joins — 2026-12-13 ~9:12 PM PT (Cowork cloud, autonomous pass;
-- Trevor 8:55 PM PT: "Keep going and doing what you can").
--
-- THE DEFECT: the Trophy picker / profile showcase never loads for the largest holders. At 6:40 PM PT 12-13 mxtthxw
-- clicked the live Blazers Legends 3J Challenge banner and opened the picker three times; all three failed ("read
-- exceeded 8000ms", /api/profile/top-moments). Measured on prod: the opening load (no name filter) ranks every holding
-- and then joins editions / collections / pinnacle_editions for EVERY one of them before cutting the page — mxtthxw
-- (41,311 Moments) 55.3 s / 288k buffers; rigged (48,098 + a ~6,000-card Panini branch) 73.9 s / 479k buffers.
--
-- THE FIX: (1) with no name filter, every ordering key of the final page (fmv_usd, serial_number, moment_id,
-- collection_id) is the holding's own column, so the new wallet_top step keeps only the top offset+limit holdings by
-- that exact order BEFORE the joins (1:1 joins: editions unique on (external_id, collection_id), collections on id,
-- pinnacle_editions.edition_key 0 duplicates on 12-13). The name-filter path is unchanged (it reads the joined team
-- name). (2) statement_timeout 8s -> 30s (20261214045835 applied that alone as an ALTER at ~8:58 PM PT;
-- this file carries the full definition). Cold timings with (1): mxtthxw 21.1 s, alxo 33.1 s (was > 55 s) — the
-- remaining floor is the holdings heap read itself (31k cold blocks on 12-13's slow disk). The durable fix, a stored
-- per-user top list, is queued in docs/handoff-2026-12-13-cowork-evening-autonomous-pass.md.
--
-- VERIFIED before ship (self-aborting transaction, nothing persisted): 14 users × 7 parameter shapes (limit 24/60/12,
-- offsets 0/24/120, league NBA, collection Top Shot, name search 'a') = 98 comparisons, all non-empty, 0 differences
-- against the live function (exact jsonb, total order). Planted off-by-one in the cut: caught for 15 of 17 users (the
-- other two hold < 24).
--
-- anon-exec: intentional — get_user_top_owned_moments stays service_role-only; CREATE OR REPLACE keeps the ACL (get_user_top_owned_moments)
--
-- REVERT: re-apply the function block of 20261110221809 (8s, no wallet_top).

DO $guard$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.get_user_top_owned_moments(uuid,integer,text,uuid,text,integer)'::regprocedure)
     IS DISTINCT FROM 'e8dc08b9fbee894274996adbd7dc9a01' THEN
    RAISE EXCEPTION 'base drifted: get_user_top_owned_moments is not the 20261110221809 body';
  END IF;
END
$guard$;

SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public.get_user_top_owned_moments(p_user_id uuid, p_limit integer DEFAULT 24, p_league text DEFAULT NULL::text, p_collection_id uuid DEFAULT NULL::uuid, p_query text DEFAULT NULL::text, p_offset integer DEFAULT 0)
 RETURNS TABLE(moment_id text, collection_id uuid, collection_slug text, wallet_address text, player_name text, set_name text, tier text, serial_number integer, mint_count integer, fmv_usd numeric, image_url text, is_locked boolean, series_number integer, edition_key text, character_name text, edition_name text, league text, serial_fmv jsonb, team_name text, jersey_number integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '30s'
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
DECLARE
  v_panini constant uuid := 'd1a0a7f5-609a-49f4-a1a7-4eaac55b020b';
  -- A typed query is split into WORDS; EVERY word must appear (case-insensitive
  -- substring) somewhere in the row's searchable fields, in any field — so
  -- "Damian Lillard Extra Spice" finds the Lillard whose SET is Extra Spice
  -- (2026-11-08). % and _ in the input are literal characters, never wildcards.
  -- NULL / blank = no name filter.
  v_words text[] := CASE
    WHEN p_query IS NULL OR btrim(p_query) = '' THEN NULL
    ELSE ARRAY(
      SELECT '%' || replace(replace(replace(w, '\', '\\'), '%', '\%'), '_', '\_') || '%'
      FROM regexp_split_to_table(btrim(p_query), '\s+') AS w
    )
  END;
BEGIN
  IF auth.uid() IS NOT NULL AND auth.uid() <> p_user_id THEN
    RAISE EXCEPTION 'forbidden_cross_user' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  WITH user_wallets AS (
    SELECT DISTINCT wallet_addr FROM saved_wallets WHERE user_id = p_user_id
  ),
  filtered AS (
    SELECT wmc.*
    FROM wallet_moments_cache wmc
    JOIN user_wallets uw ON uw.wallet_addr = wmc.wallet_address
    WHERE wmc.fmv_usd IS NOT NULL AND wmc.fmv_usd > 0
      AND (p_league IS NULL OR wmc.league = p_league)
      AND (p_collection_id IS NULL OR wmc.collection_id = p_collection_id)
  ),
  ranked AS (
    SELECT
      f.*,
      ROW_NUMBER() OVER (
        PARTITION BY f.moment_id, f.collection_id
        ORDER BY f.fmv_usd DESC NULLS LAST, f.last_seen_at DESC
      ) AS rn
    FROM filtered f
  ),
  -- PAGE BEFORE THE JOINS (2026-12-13): with no name filter, every ordering key
  -- of the final page (fmv, serial, moment_id, collection_id) is the holding's
  -- own column, so a holding outside the top offset+limit by that order cannot
  -- reach the page. The joins below (editions, collections, Pinnacle) are 1:1
  -- (unique keys; pinnacle_editions.edition_key has no duplicates, 12-13) and
  -- only decorate, so cutting first returns the same rows. It turns a whale's
  -- 41k editions lookups into ~60: mxtthxw's opening load was 55 s / 288k
  -- buffers and failed at 8 s on the live 3J Challenge (6:40 PM PT 12-13).
  -- A name filter reads the joined team name, so that path still ranks it all.
  wallet_top AS MATERIALIZED (
    (SELECT r.*
       FROM ranked r
      WHERE r.rn = 1 AND v_words IS NULL
      ORDER BY r.fmv_usd DESC NULLS LAST, r.serial_number ASC NULLS LAST, r.moment_id, r.collection_id
      LIMIT (p_limit + GREATEST(COALESCE(p_offset, 0), 0)))
    UNION ALL
    SELECT r.*
      FROM ranked r
     WHERE r.rn = 1 AND v_words IS NOT NULL
  ),
  wallet_rows AS (
    SELECT
      r.moment_id AS o_moment_id, r.collection_id AS o_collection_id, c.slug::TEXT AS o_collection_slug,
      r.wallet_address AS o_wallet_address,
      r.player_name AS o_player_name, r.set_name AS o_set_name, r.tier AS o_tier,
      r.serial_number AS o_serial_number, r.mint_count AS o_mint_count,
      r.fmv_usd AS o_fmv_usd,
      CASE
        -- Top Shot: the per-Moment media URL serves for every Moment; the cached
        -- edition HERO asset is dead for all of Series 1 (2026-11-06).
        WHEN c.slug = 'nba_top_shot' THEN
          'https://assets.nbatopshot.com/media/' || r.moment_id || '/image?width=512'
        ELSE COALESCE(
          r.image_url,
          e.thumbnail_url,
          NULLIF(pe.thumbnail_url, 'https://assets.disneypinnacle.com/on-chain/pinnacle.jpg')
        )
      END AS o_image_url,
      r.is_locked AS o_is_locked, r.series_number AS o_series_number, r.edition_key AS o_edition_key,
      r.character_name AS o_character_name, r.edition_name AS o_edition_name, r.league AS o_league,
      e.team_name AS o_team_name,
      e.jersey_number::integer AS o_jersey_number,
      -- 2026-11-10: the serial-FMV inputs ride along; the estimate (and the latest-snapshot read it needs) is
      -- computed only for the returned page, below. Computed per row here it cost a whale's first load
      -- 47,625 laterals + estimates (517k buffers) to return 24 rows.
      'w'::text AS k_kind, e.id AS k_eid, r.tier AS k_tier, NULL::numeric AS k_sf_fmv, NULL::text AS k_sf_conf
    FROM wallet_top r
    LEFT JOIN collections c ON c.id = r.collection_id
    LEFT JOIN editions e
      ON e.collection_id = r.collection_id
     AND e.external_id = r.edition_key
    LEFT JOIN pinnacle_editions pe
      ON c.slug = 'disney_pinnacle'
     AND pe.edition_key = r.edition_key
    WHERE r.rn = 1
      AND (v_words IS NULL
           OR concat_ws(' ', r.player_name, r.set_name, e.team_name, r.character_name, r.edition_name) ILIKE ALL (v_words))
  ),
  panini_names AS (
    SELECT DISTINCT sci.identity_value AS username
    FROM saved_collector_identities sci
    WHERE sci.user_id = p_user_id
      AND sci.collection_id = v_panini
      AND sci.identity_kind = 'username'
      AND p_league IS NULL
      AND (p_collection_id IS NULL OR p_collection_id = v_panini)
  ),
  -- HOLDINGS NAMED FIRST (2026-11-09, #243): a held card's edition is its own psku
  -- (measured over all 43,182 holdings: psku never NULL, and panini_card_serials'
  -- edition_external_id never differs from it), so the words are matched on the
  -- psku's edition joins BEFORE the per-card panini_card_serials lookup — the
  -- cold cost of a big profile (6,023 index probes into a 9.3 GB table, ~10k
  -- blocks, ~14 s of rigged's 16 s "Damian Lillard" read). panini_named still
  -- applies the same filter on the final key, so a survivor's row is unchanged.
  panini_held AS MATERIALIZED (
    SELECT h.*
    FROM panini_names pn
    JOIN panini_user_holdings h ON h.username = pn.username
    LEFT JOIN editions e0
      ON e0.collection_id = v_panini
     AND e0.external_id = h.psku
    LEFT JOIN panini_editions pe0 ON pe0.external_id = h.psku
    WHERE (v_words IS NULL
           OR concat_ws(' ', COALESCE(e0.player_name, pe0.player_name, h.athlete),
                             COALESCE(e0.set_name, pe0.set_name, h.cardset),
                             e0.team_name) ILIKE ALL (v_words))
  ),
  panini_seen AS (
    -- (a) the walked public profile
    SELECT h.url_key AS sku, COALESCE(s.edition_external_id, h.psku) AS ed_key,
           COALESCE(h.serial_number, s.serial_number) AS serial, COALESCE(h.mint_cap, s.mint_cap) AS cap,
           h.athlete, h.cardset, h.image_url AS img, h.last_seen_at AS seen_at
    FROM panini_held h
    LEFT JOIN panini_card_serials s ON s.sku = h.url_key
    WHERE COALESCE(s.serial_state, '') <> 'BURNT'
    UNION ALL
    -- (b) serials seen under the username since its last complete walk
    SELECT s.sku, s.edition_external_id, s.serial_number, s.mint_cap,
           NULL::text, NULL::text, NULL::text, s.captured_at
    FROM panini_names pn
    JOIN panini_card_serials s ON s.owner <> '' AND lower(s.owner) = pn.username
    LEFT JOIN panini_collector_walks w ON w.username = pn.username
    WHERE COALESCE(s.serial_state, '') <> 'BURNT'
      AND (w.last_complete_at IS NULL OR s.captured_at > w.last_complete_at)
      AND NOT EXISTS (
        SELECT 1 FROM panini_user_holdings h2
        WHERE h2.username = pn.username AND h2.url_key = s.sku
      )
  ),
  panini_dedup AS (
    SELECT DISTINCT ON (ps.sku) ps.*
    FROM panini_seen ps
    ORDER BY ps.sku, ps.seen_at DESC NULLS LAST
  ),
  -- NAME FILTER FIRST (2026-11-08, Dame Time): the words are matched on the
  -- cheap edition joins BEFORE the per-card latest-FMV lateral and
  -- serial_fmv_estimate run. Filtering after them made a 6,023-card Panini
  -- profile (rigged) run 22-31 s for "Damian Lillard" -- past the route's 8 s
  -- read budget and this function's own 8 s statement_timeout -- so the picker
  -- answered "Couldn't load your Moments". MATERIALIZED keeps the filter from
  -- being planned after the lateral again.
  panini_named AS MATERIALIZED (
    SELECT
      d.sku, d.ed_key, d.serial, d.cap, d.img,
      e.id AS e_id, e.tier::text AS e_tier, e.circulation_count AS e_circ,
      e.thumbnail_url AS e_thumb, e.team_name AS e_team, e.jersey_number AS e_jersey,
      COALESCE(e.player_name, pe.player_name, d.athlete) AS n_player,
      COALESCE(e.set_name, pe.set_name, d.cardset) AS n_set,
      COALESCE(e.tier::text, pe.tier::text) AS n_tier,
      pe.thumbnail_url AS pe_thumb
    FROM panini_dedup d
    LEFT JOIN editions e
      ON e.collection_id = v_panini
     AND e.external_id = d.ed_key
    LEFT JOIN panini_editions pe ON pe.external_id = d.ed_key
    WHERE (v_words IS NULL
           OR concat_ws(' ', COALESCE(e.player_name, pe.player_name, d.athlete),
                             COALESCE(e.set_name, pe.set_name, d.cardset),
                             e.team_name) ILIKE ALL (v_words))
  ),
  panini_rows AS (
    SELECT
      n.sku AS o_moment_id, v_panini AS o_collection_id, c.slug::TEXT AS o_collection_slug,
      NULL::text AS o_wallet_address,
      n.n_player AS o_player_name,
      n.n_set AS o_set_name,
      n.n_tier AS o_tier,
      n.serial AS o_serial_number,
      COALESCE(n.cap, n.e_circ) AS o_mint_count,
      sf.fmv_usd AS o_fmv_usd,
      COALESCE(public.panini_asset_url(n.img), n.e_thumb, public.panini_asset_url(n.pe_thumb)) AS o_image_url,
      false AS o_is_locked, NULL::integer AS o_series_number, n.ed_key AS o_edition_key,
      NULL::text AS o_character_name, NULL::text AS o_edition_name, NULL::text AS o_league,
      n.e_team AS o_team_name,
      n.e_jersey::integer AS o_jersey_number,
      -- Panini's latest snapshot is already read here (it IS o_fmv_usd, the sort key); carried, not re-read.
      'p'::text AS k_kind, n.e_id AS k_eid, n.e_tier AS k_tier, sf.fmv_usd AS k_sf_fmv, sf.confidence::text AS k_sf_conf
    FROM panini_named n
    LEFT JOIN collections c ON c.id = v_panini
    LEFT JOIN LATERAL (
      SELECT fs.fmv_usd, fs.confidence
      FROM fmv_snapshots fs
      WHERE fs.edition_id = n.e_id
      ORDER BY fs.computed_at DESC
      LIMIT 1
    ) sf ON true
  ),
  all_rows AS (
    SELECT * FROM wallet_rows
    UNION ALL
    SELECT * FROM panini_rows
  ),
  -- collection_id breaks the last tie: a moment_id is unique only WITHIN a
  -- collection, and "Load more" pages with OFFSET, so the order must be total
  -- or a row can repeat on one page and vanish from the next (2026-11-08).
  -- 2026-11-10: the page is cut FIRST (MATERIALIZED, so the estimate below cannot be planned before it).
  page AS MATERIALIZED (
    SELECT a.*
    FROM all_rows a
    ORDER BY a.o_fmv_usd DESC NULLS LAST, a.o_serial_number ASC NULLS LAST, a.o_moment_id, a.o_collection_id
    LIMIT p_limit
    OFFSET GREATEST(COALESCE(p_offset, 0), 0)
  )
  SELECT
    a.o_moment_id, a.o_collection_id, a.o_collection_slug, a.o_wallet_address,
    a.o_player_name, a.o_set_name, a.o_tier, a.o_serial_number, a.o_mint_count,
    a.o_fmv_usd, a.o_image_url, a.o_is_locked, a.o_series_number, a.o_edition_key,
    a.o_character_name, a.o_edition_name, a.o_league,
    public.serial_fmv_estimate(a.o_collection_id, a.o_serial_number, a.o_mint_count, a.k_tier,
                               CASE WHEN a.k_kind = 'w' THEN sw.fmv_usd ELSE a.k_sf_fmv END,
                               CASE WHEN a.k_kind = 'w' THEN sw.confidence::text ELSE a.k_sf_conf END,
                               a.k_eid) AS o_serial_fmv,
    a.o_team_name, a.o_jersey_number
  FROM page a
  LEFT JOIN LATERAL (
    SELECT fs.fmv_usd, fs.confidence
    FROM fmv_snapshots fs
    WHERE a.k_kind = 'w' AND fs.edition_id = a.k_eid
    ORDER BY fs.computed_at DESC
    LIMIT 1
  ) sw ON true
  ORDER BY a.o_fmv_usd DESC NULLS LAST, a.o_serial_number ASC NULLS LAST, a.o_moment_id, a.o_collection_id;
END;
$function$;

DO $post$
DECLARE v_cfg text[];
BEGIN
  SELECT proconfig INTO v_cfg FROM pg_proc WHERE oid = 'public.get_user_top_owned_moments(uuid,integer,text,uuid,text,integer)'::regprocedure;
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.get_user_top_owned_moments(uuid,integer,text,uuid,text,integer)'::regprocedure)
     IS DISTINCT FROM '4651d1e3b09128c0ecd188a3e60f5730' THEN
    RAISE EXCEPTION 'post: get_user_top_owned_moments is not the body this file carries';
  END IF;
  IF NOT ('statement_timeout=30s' = ANY (v_cfg)) OR NOT ('plan_cache_mode=force_custom_plan' = ANY (v_cfg)) OR NOT ('search_path=public' = ANY (v_cfg)) THEN
    RAISE EXCEPTION 'post: proconfig is %', v_cfg;
  END IF;
  IF has_function_privilege('anon', 'public.get_user_top_owned_moments(uuid,integer,text,uuid,text,integer)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.get_user_top_owned_moments(uuid,integer,text,uuid,text,integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'post: get_user_top_owned_moments is executable by anon/authenticated';
  END IF;
END
$post$;
