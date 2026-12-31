-- The trophy and avatar pickers choose the page from an index, then open only those holdings.
--
-- WHY. get_user_top_owned_moments ("your Moments, dearest first") opened every row a collector holds to rank them. Between
-- 10:50 and 11:01 AM PT 12-31 it took 12.6-28.4 s on six calls and hit its 30 s limit on two. The largest wallet (48,452
-- Moments), cold: 22,302 blocks from disk, 34 s for the ranking alone.
-- WHAT. idx_wmc_wallet_coll_ek_fmv_tier already holds wallet, collection, edition key and FMV. The function first finds, from
-- that index, the FMV below which nothing can reach the page, then opens the holdings at or above it. The rule and the cases
-- that still run the full read (league filter, typed name, a holding with no edition key, fewer holdings than the page) are in
-- the comment above the read. No index was added.
-- MEASURED. Five collectors, three page shapes each: 15 of 15 answers identical. First, cold, call: 44 blocks from disk against
-- 158; 60 against 275; 694 against 761 (a wallet whose rows changed recently). Warm calls read up to about 340 blocks more and
-- stay under 80 ms. The two largest collectors after the change: 1.3 s, and 16.9 s.
-- NOT COVERED. The 16.9 s is the Panini half: a collector with 15,315 linked cards has each card's serial row looked up (22,555
-- blocks from disk, 16.7 s) before the page is cut.
--
-- Applied as a splice of the live body that raised unless the result had the md5 of the body below
-- (7fcfa79d5eecce8702d60b7c564de3a4).
--
-- anon-exec: unchanged (get_user_top_owned_moments) — CREATE OR REPLACE of an existing function, same signature; ACL preserved, read after the apply: postgres and service_role only.
--
-- REVERT: the function block in 20261214051221_audit_20261213_top_owned_moments_page_before_joins.sql.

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
  -- 2026-12-31: the holdings that can reach the page, named by (wallet, collection, edition key) from an
  -- index alone; see the read below.
  v_wallets text[];
  v_need    integer := p_limit + GREATEST(COALESCE(p_offset, 0), 0);
  v_floor   numeric;
  v_kw text[]; v_kc uuid[]; v_ke text[]; v_nokey boolean;
BEGIN
  IF auth.uid() IS NOT NULL AND auth.uid() <> p_user_id THEN
    RAISE EXCEPTION 'forbidden_cross_user' USING ERRCODE = '42501';
  END IF;

  -- CHOOSE FROM THE INDEX, THEN OPEN (2026-12-31). The ranking below opened every row a collector holds: 48,452
  -- Moments, 22,302 blocks from disk, 34 s, past this function's own limit. idx_wmc_wallet_coll_ek_fmv_tier has
  -- the FMV beside the wallet, collection and edition key. A Moment has at most one row per wallet, so the
  -- (page end x wallets) dearest rows hold at least a page end of distinct Moments, and nothing below the last
  -- of them (v_floor) can reach the page. Ties AT the floor are kept, so the order below still decides them.
  -- A league filter or a typed name reads columns the index lacks; a holding with no edition key cannot be
  -- looked up this way; fewer rows than asked for leave the arrays NULL. Each of those runs the full read.
  IF v_words IS NULL AND p_league IS NULL AND v_need > 0 THEN
    v_wallets := ARRAY(SELECT DISTINCT sw.wallet_addr FROM saved_wallets sw
                       WHERE sw.user_id = p_user_id AND sw.wallet_addr IS NOT NULL);
    IF cardinality(v_wallets) > 0 THEN
      WITH held AS MATERIALIZED (
        SELECT m.wallet_address AS w, m.collection_id AS c, m.edition_key AS e, m.fmv_usd AS f
        FROM wallet_moments_cache m
        WHERE m.wallet_address = ANY (v_wallets)
          AND m.fmv_usd > 0
          AND (p_collection_id IS NULL OR m.collection_id = p_collection_id)
      ), floor_ AS MATERIALIZED (
        SELECT held.f FROM held ORDER BY held.f DESC OFFSET (v_need::bigint * cardinality(v_wallets) - 1) LIMIT 1
      )
      SELECT array_agg(k.w), array_agg(k.c), array_agg(k.e), bool_or(k.e IS NULL OR k.c IS NULL), (SELECT floor_.f FROM floor_)
        INTO v_kw, v_kc, v_ke, v_nokey, v_floor
      FROM (SELECT DISTINCT held.w, held.c, held.e FROM held WHERE held.f >= (SELECT floor_.f FROM floor_)) k;
      IF v_nokey THEN
        v_kw := NULL; v_kc := NULL; v_ke := NULL;
      END IF;
    END IF;
  END IF;

  RETURN QUERY
  WITH user_wallets AS (
    SELECT DISTINCT wallet_addr FROM saved_wallets WHERE user_id = p_user_id
  ),
  filtered AS (
    SELECT wmc.*
    FROM wallet_moments_cache wmc
    JOIN user_wallets uw ON uw.wallet_addr = wmc.wallet_address
    WHERE v_ke IS NULL
      AND wmc.fmv_usd IS NOT NULL AND wmc.fmv_usd > 0
      AND (p_league IS NULL OR wmc.league = p_league)
      AND (p_collection_id IS NULL OR wmc.collection_id = p_collection_id)
    UNION ALL
    SELECT h.*
    FROM unnest(v_kw, v_kc, v_ke) AS k(w, c, e)
    CROSS JOIN LATERAL (
      SELECT m.*
      FROM wallet_moments_cache m
      WHERE m.wallet_address = k.w AND m.collection_id = k.c AND m.edition_key = k.e
        AND m.fmv_usd >= v_floor
      OFFSET 0
    ) h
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
