-- Pulls feed (2026-12-20, Trevor: "Figure those out"): name LaLiga Golazos pulls. Both readers had no
-- Golazos branch, so a Golazos rip showed "Pulls not named yet" and the rip page listed no pulls.
-- Golazos pulls live in golazos_pack_open_pulls (edition external id + serial), the same rows
-- price_golazos_pack_opens() values, joined to editions and the latest fmv_snapshots row.
-- Everything else in both bodies is unchanged from 20261220205204 (rip page) and
-- 20261220233600 (board).
-- Revert: re-apply get_public_pack_rip from 20261220205204 and refresh_public_pulls_board from
-- 20261220233600.

-- anon-exec: unchanged (get_public_pack_rip) — CREATE OR REPLACE of an existing fn; ACL preserved (anon EXECUTE false, verified 2026-12-20).
-- anon-exec: unchanged (refresh_public_pulls_board) — CREATE OR REPLACE of an existing fn; ACL preserved (anon EXECUTE false, verified 2026-12-20).
CREATE OR REPLACE FUNCTION public.get_public_pack_rip(p_collection_slug text, p_pack_nft_id text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
SET statement_timeout TO '10s'
AS $function$
DECLARE
  v_coll uuid;
  v_slug text;
  r record;
  v_q record;
  v_d record;
  v_pulls jsonb;
  v_user text;
BEGIN
  SELECT id, slug INTO v_coll, v_slug FROM collections WHERE slug = replace(coalesce(p_collection_slug, ''), '-', '_');
  IF v_coll IS NULL OR coalesce(p_pack_nft_id, '') = '' THEN
    RETURN jsonb_build_object('found', false);
  END IF;

  IF v_slug IN ('nba_top_shot', 'nfl_all_day') THEN
    SELECT pr.id AS rip_id, pr.dist_id, pr.opener_address AS opener, pr.sealed_at AS opened_at,
           pr.pull_value_usd AS v, pr.moments_pulled AS n_pulls
      INTO r FROM pack_rips pr
     WHERE pr.collection_id = v_coll AND pr.pack_nft_id = p_pack_nft_id
     ORDER BY pr.sealed_at DESC LIMIT 1;
  ELSIF v_slug = 'disney_pinnacle' THEN
    SELECT NULL::uuid AS rip_id, o.dist_id, o.opener_address AS opener, o.opened_at,
           o.pull_value_usd AS v, o.moments_pulled AS n_pulls
      INTO r FROM pinnacle_pack_opens o WHERE o.pack_nft_id = p_pack_nft_id LIMIT 1;
  ELSIF v_slug = 'laliga_golazos' THEN
    SELECT NULL::uuid AS rip_id, o.dist_id, o.opener_address AS opener, o.opened_at,
           o.pull_value_usd AS v, o.moments_pulled AS n_pulls
      INTO r FROM golazos_pack_opens o WHERE o.pack_nft_id = p_pack_nft_id LIMIT 1;
  ELSE
    RETURN jsonb_build_object('found', false);
  END IF;
  IF NOT FOUND OR r.opened_at IS NULL THEN
    RETURN jsonb_build_object('found', false);
  END IF;

  SELECT n, q INTO v_q FROM pack_rip_value_quantiles WHERE collection_id = v_coll AND dist_id = r.dist_id;
  SELECT t.title, t.image_url,
         CASE WHEN t.retail_price_usd > 0 THEN t.retail_price_usd WHEN t.ev_pack_price > 0 THEN t.ev_pack_price END AS price,
         CASE WHEN t.retail_price_usd > 0 THEN 'drop' WHEN t.ev_pack_price > 0 THEN 'market' END AS price_kind
    INTO v_d FROM pack_table_rows t WHERE t.collection_id = v_coll AND t.dist_id = r.dist_id LIMIT 1;
  IF r.opener IS NOT NULL THEN
    SELECT w.username INTO v_user FROM wallet_usernames w WHERE w.wallet_addr = r.opener AND w.username IS NOT NULL LIMIT 1;
  END IF;

  SELECT coalesce(jsonb_agg(x.j ORDER BY x.fmv DESC NULLS LAST), '[]'::jsonb) INTO v_pulls FROM (
    SELECT f.fmv_usd AS fmv, jsonb_build_object('name', e.player_name, 'set', e.set_name, 'tier', e.tier::text,
             'serial', m.serial_number, 'circ', e.circulation_count, 'thumb', e.thumbnail_url,
             'link_key', e.external_id, 'fmv_usd', round(f.fmv_usd, 2)) j
      FROM moment_acquisitions ma
      JOIN moments m ON m.nft_id = ma.nft_id AND m.collection_id = v_coll
      JOIN editions e ON e.id = m.edition_id
      LEFT JOIN LATERAL (SELECT s.fmv_usd FROM fmv_snapshots s WHERE s.collection_id = v_coll AND s.edition_id = e.id
                          ORDER BY s.computed_at DESC LIMIT 1) f ON true
     WHERE v_slug = 'nba_top_shot' AND ma.source_pack_rip_id = r.rip_id
    UNION ALL
    SELECT coalesce(f.fmv_usd, ap.fmv_usd), jsonb_build_object('name', e.player_name, 'set', e.set_name, 'tier', e.tier::text,
             'serial', m.serial_number, 'circ', e.circulation_count, 'thumb', e.thumbnail_url,
             'link_key', e.external_id, 'fmv_usd', round(coalesce(f.fmv_usd, ap.fmv_usd), 2))
      FROM allday_pack_pull ap
      JOIN editions e ON e.id = ap.edition_id
      LEFT JOIN moments m ON m.nft_id = ap.moment_nft_id AND m.collection_id = v_coll
      LEFT JOIN LATERAL (SELECT s.fmv_usd FROM fmv_snapshots s WHERE s.collection_id = v_coll AND s.edition_id = e.id
                          ORDER BY s.computed_at DESC LIMIT 1) f ON true
     WHERE v_slug = 'nfl_all_day' AND ap.pack_nft_id = p_pack_nft_id
    UNION ALL
    SELECT pc.fmv_usd, jsonb_build_object('name', pc.character_name, 'set', pc.set_name, 'tier', pc.edition_type,
             'serial', NULL, 'circ', pc.total_minted, 'thumb', pc.thumbnail_url,
             'link_key', pc.render_id, 'fmv_usd', round(pc.fmv_usd, 2))
      FROM pinnacle_pack_opens o
      CROSS JOIN LATERAL unnest(o.nft_ids) AS u(nft_id)
      JOIN pinnacle_catalog pc ON pc.render_id = public._pinnacle_pull_render(u.nft_id)
     WHERE v_slug = 'disney_pinnacle' AND o.pack_nft_id = p_pack_nft_id
    UNION ALL
    SELECT f.fmv_usd, jsonb_build_object('name', e.player_name, 'set', e.set_name, 'tier', e.tier::text,
             'serial', gp.serial_number, 'circ', e.circulation_count, 'thumb', e.thumbnail_url,
             'link_key', e.external_id, 'fmv_usd', round(f.fmv_usd, 2))
      FROM golazos_pack_open_pulls gp
      JOIN editions e ON e.collection_id = v_coll AND e.external_id = gp.edition_external_id
      LEFT JOIN LATERAL (SELECT s.fmv_usd FROM fmv_snapshots s WHERE s.collection_id = v_coll AND s.edition_id = e.id
                          ORDER BY s.computed_at DESC LIMIT 1) f ON true
     WHERE v_slug = 'laliga_golazos' AND gp.pack_nft_id = p_pack_nft_id
  ) x;

  RETURN jsonb_build_object(
    'found', true, 'source', 'onchain', 'collection', v_slug, 'pack_nft_id', p_pack_nft_id, 'dist_id', r.dist_id,
    'pack', v_d.title, 'pack_image', v_d.image_url, 'price_usd', v_d.price, 'price_kind', v_d.price_kind,
    'opened_at', r.opened_at, 'username', v_user, 'wallet', CASE WHEN v_user IS NULL THEN r.opener END,
    'value_usd', round(r.v, 2), 'pulls_count', r.n_pulls,
    'pct', public._pulls_pct(r.v, v_q.q, v_q.n), 'drop_opens', v_q.n,
    'mult', CASE WHEN v_d.price > 0 AND r.v IS NOT NULL THEN round(r.v / v_d.price, 2) END,
    'pulls', v_pulls);
END
$function$;

CREATE OR REPLACE FUNCTION public.refresh_public_pulls_board()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
SET statement_timeout TO '120s'
AS $function$
DECLARE
  v_since    timestamptz := now() - interval '7 days';
  v_topshot  uuid := (SELECT id FROM collections WHERE slug = 'nba_top_shot');
  v_allday   uuid := (SELECT id FROM collections WHERE slug = 'nfl_all_day');
  v_pinnacle uuid := (SELECT id FROM collections WHERE slug = 'disney_pinnacle');
  v_golazos  uuid := (SELECT id FROM collections WHERE slug = 'laliga_golazos');
  v_panini   uuid := (SELECT id FROM collections WHERE slug = 'panini_blockchain');
  v_board jsonb;
  v_n int;
BEGIN
  -- (1) Every valued open of the last 7 days, scored against its drop.
  CREATE TEMP TABLE _pp ON COMMIT DROP AS
  WITH raw AS (
    SELECT r.id AS rip_id, r.collection_id, r.pack_nft_id, r.dist_id, r.opener_address AS opener,
           r.sealed_at AS opened_at, r.pull_value_usd AS v, r.moments_pulled AS n_pulls
      FROM collections c
      CROSS JOIN LATERAL (
        SELECT * FROM pack_rips pr
         WHERE pr.collection_id = c.id AND pr.sealed_at > v_since AND pr.pull_value_usd IS NOT NULL
      ) r
     WHERE c.id IN (v_topshot, v_allday)
    UNION ALL
    SELECT NULL::uuid, v_pinnacle, o.pack_nft_id, o.dist_id, o.opener_address, o.opened_at, o.pull_value_usd, o.moments_pulled
      FROM pinnacle_pack_opens o WHERE o.opened_at > v_since AND o.pull_value_usd IS NOT NULL
    UNION ALL
    SELECT NULL::uuid, v_golazos, o.pack_nft_id, o.dist_id, o.opener_address, o.opened_at, o.pull_value_usd, o.moments_pulled
      FROM golazos_pack_opens o WHERE o.opened_at > v_since AND o.pull_value_usd IS NOT NULL
  )
  SELECT raw.*, q.n AS n_drop, public._pulls_pct(raw.v, q.q, q.n) AS pct
    FROM raw
    LEFT JOIN pack_rip_value_quantiles q ON q.collection_id = raw.collection_id AND q.dist_id = raw.dist_id
   WHERE raw.v > 0
     AND (raw.opener IS NULL OR NOT EXISTS (SELECT 1 FROM flowty_excluded_addresses fe WHERE lower(fe.address) = raw.opener));
  GET DIAGNOSTICS v_n = ROW_COUNT;

  -- (2) Drop name, art and price for the drops in play only.
  CREATE TEMP TABLE _ppd ON COMMIT DROP AS
  SELECT DISTINCT ON (t.collection_id, t.dist_id)
         t.collection_id, t.dist_id, t.title, t.image_url,
         CASE WHEN t.retail_price_usd > 0 THEN t.retail_price_usd
              WHEN t.ev_pack_price > 0 THEN t.ev_pack_price END AS price,
         CASE WHEN t.retail_price_usd > 0 THEN 'drop'
              WHEN t.ev_pack_price > 0 THEN 'market' END AS price_kind
    FROM pack_table_rows t
   WHERE (t.collection_id, t.dist_id) IN (SELECT DISTINCT collection_id, dist_id FROM _pp);

  -- (3) The rips the board shows, PER COLLECTION (Top Shot opens ~10x the rest): the latest notable
  -- ones (top 5 % of their drop or >= 3x the pack price, and >= $5), the 7-day biggest, the 24-hour best-ranked.
  CREATE TEMP TABLE _pps ON COMMIT DROP AS
  WITH s AS (
    SELECT p.*, d.title, d.image_url, d.price, d.price_kind,
           CASE WHEN d.price > 0 THEN round(p.v / d.price, 2) END AS mult
      FROM _pp p LEFT JOIN _ppd d ON d.collection_id = p.collection_id AND d.dist_id = p.dist_id
  ), latest AS (
    SELECT s.*, 'latest'::text AS list, row_number() OVER (PARTITION BY collection_id ORDER BY opened_at DESC) AS rn FROM s
     WHERE (pct >= 0.95 OR mult >= 3) AND v >= 5
  ), biggest AS (
    SELECT s.*, 'biggest'::text AS list, row_number() OVER (PARTITION BY collection_id ORDER BY v DESC, opened_at DESC) AS rn FROM s
  ), best AS (
    SELECT s.*, 'best_24h'::text AS list, row_number() OVER (PARTITION BY collection_id ORDER BY pct DESC NULLS LAST, v DESC, opened_at DESC) AS rn FROM s
     WHERE opened_at > now() - interval '24 hours' AND pct IS NOT NULL
  )
  SELECT l.* FROM latest l WHERE l.rn <= 60
  UNION ALL SELECT b.* FROM biggest b WHERE b.rn <= 30
  UNION ALL SELECT t.* FROM best t WHERE t.rn <= 30;

  -- (4) Each shown rip's best pull, by current FMV.
  CREATE TEMP TABLE _pph ON COMMIT DROP AS
  SELECT DISTINCT ON (k.collection_id, k.pack_nft_id) k.collection_id, k.pack_nft_id, h.*
    FROM (SELECT DISTINCT collection_id, pack_nft_id, rip_id FROM _pps) k
    CROSS JOIN LATERAL (
      SELECT e.player_name AS name, e.set_name, e.tier::text AS tier, m.serial_number AS serial,
             e.circulation_count AS circ, e.thumbnail_url AS thumb, e.external_id AS link_key, f.fmv_usd AS fmv
        FROM moment_acquisitions ma
        JOIN moments m ON m.nft_id = ma.nft_id AND m.collection_id = k.collection_id
        JOIN editions e ON e.id = m.edition_id
        LEFT JOIN LATERAL (SELECT s.fmv_usd FROM fmv_snapshots s
                            WHERE s.collection_id = k.collection_id AND s.edition_id = e.id
                            ORDER BY s.computed_at DESC LIMIT 1) f ON true
       WHERE k.collection_id = v_topshot AND ma.source_pack_rip_id = k.rip_id
      UNION ALL
      SELECT e.player_name, e.set_name, e.tier::text, m.serial_number, e.circulation_count, e.thumbnail_url,
             e.external_id, coalesce(f.fmv_usd, ap.fmv_usd)
        FROM allday_pack_pull ap
        JOIN editions e ON e.id = ap.edition_id
        LEFT JOIN moments m ON m.nft_id = ap.moment_nft_id AND m.collection_id = k.collection_id
        LEFT JOIN LATERAL (SELECT s.fmv_usd FROM fmv_snapshots s
                            WHERE s.collection_id = k.collection_id AND s.edition_id = e.id
                            ORDER BY s.computed_at DESC LIMIT 1) f ON true
       WHERE k.collection_id = v_allday AND ap.pack_nft_id = k.pack_nft_id
      UNION ALL
      SELECT pc.character_name, pc.set_name, pc.edition_type, NULL::int, pc.total_minted, pc.thumbnail_url,
             pc.render_id, pc.fmv_usd
        FROM pinnacle_pack_opens o
        CROSS JOIN LATERAL unnest(o.nft_ids) AS u(nft_id)
        JOIN pinnacle_catalog pc ON pc.render_id = public._pinnacle_pull_render(u.nft_id)
       WHERE k.collection_id = v_pinnacle AND o.pack_nft_id = k.pack_nft_id
      UNION ALL
      SELECT e.player_name, e.set_name, e.tier::text, gp.serial_number, e.circulation_count, e.thumbnail_url,
             e.external_id, f.fmv_usd
        FROM golazos_pack_open_pulls gp
        JOIN editions e ON e.collection_id = k.collection_id AND e.external_id = gp.edition_external_id
        LEFT JOIN LATERAL (SELECT s.fmv_usd FROM fmv_snapshots s
                            WHERE s.collection_id = k.collection_id AND s.edition_id = e.id
                            ORDER BY s.computed_at DESC LIMIT 1) f ON true
       WHERE k.collection_id = v_golazos AND gp.pack_nft_id = k.pack_nft_id
    ) h
   ORDER BY k.collection_id, k.pack_nft_id, h.fmv DESC NULLS LAST;

  -- (5) Panini: Panini publishes no per-pack open record, so there is no rip to rank. What it does
  -- publish is each card's pulled count; panini_edition_supply_obs records it at every walk, so a rise
  -- between two readings is a card pulled from a pack in that window (no opener, no pack, and the
  -- window is as wide as the walk gap — the board carries both ends). Last 7 days, valued at FMV now.
  CREATE TEMP TABLE _ppn ON COMMIT DROP AS
  WITH o AS (
    SELECT x.external_id, x.observed_at, x.pulled_count,
           lag(x.pulled_count) OVER w AS prev, lag(x.observed_at) OVER w AS prev_at
      FROM panini_edition_supply_obs x
     WHERE x.observed_at > now() - interval '21 days'
    WINDOW w AS (PARTITION BY x.external_id ORDER BY x.observed_at)
  ), d AS (
    SELECT o.external_id, sum(o.pulled_count - o.prev)::int AS n, min(o.prev_at) AS since, max(o.observed_at) AS seen
      FROM o
     WHERE o.prev IS NOT NULL AND o.pulled_count > o.prev AND o.observed_at > v_since
     GROUP BY o.external_id
  )
  SELECT d.external_id, d.n, d.since, d.seen, e.player_name AS name, e.set_name, e.tier::text AS tier,
         e.circulation_count AS circ, e.thumbnail_url AS thumb, split_part(st.name, ' · ', 1) AS product,
         f.fmv_usd AS fmv
    FROM d
    JOIN editions e ON e.collection_id = v_panini AND e.external_id = d.external_id
    LEFT JOIN sets st ON st.id = e.set_id
    LEFT JOIN edition_fmv_current f ON f.edition_id = e.id AND f.fmv_usd > 0;

  SELECT jsonb_build_object(
    'computed_at', now(),
    'window_days', 7,
    'panini', (SELECT jsonb_build_object(
                 'cards_7d', coalesce(sum(n.n), 0),
                 'editions_7d', count(*),
                 'value_7d_usd', round(coalesce(sum(n.n * n.fmv), 0), 2),
                 'valued_editions_7d', count(n.fmv),
                 'hits', coalesce((SELECT jsonb_agg(jsonb_build_object(
                            'name', h.name, 'set', h.set_name, 'product', h.product, 'tier', h.tier,
                            'circ', h.circ, 'pulled', h.n, 'fmv_usd', round(h.fmv, 2),
                            'since', h.since, 'seen', h.seen, 'thumb', h.thumb, 'link_key', h.external_id
                          ) ORDER BY h.fmv DESC, h.seen DESC)
                     FROM (SELECT * FROM _ppn WHERE fmv IS NOT NULL ORDER BY fmv DESC, seen DESC LIMIT 40) h), '[]'::jsonb))
                 FROM _ppn n),
    'stats', (SELECT coalesce(jsonb_object_agg(slug, st), '{}'::jsonb) FROM (
                SELECT c.slug, jsonb_build_object(
                         'rips_24h', count(*) FILTER (WHERE p.opened_at > now() - interval '24 hours'),
                         'rips_7d', count(*),
                         'value_7d_usd', round(sum(p.v), 2),
                         'best_usd', max(p.v)) st
                  FROM _pp p JOIN collections c ON c.id = p.collection_id GROUP BY c.slug) z),
    'lists', (SELECT coalesce(jsonb_object_agg(list, rows), '{}'::jsonb) FROM (
                SELECT s.list, jsonb_agg(jsonb_build_object(
                         'source', 'onchain',
                         'collection', c.slug,
                         'pack_nft_id', s.pack_nft_id,
                         'dist_id', s.dist_id,
                         'pack', s.title,
                         'pack_image', s.image_url,
                         'price_usd', s.price,
                         'price_kind', s.price_kind,
                         'opened_at', s.opened_at,
                         'username', wu.username,
                         'wallet', CASE WHEN wu.username IS NULL THEN s.opener END,
                         'value_usd', round(s.v, 2),
                         'pulls', s.n_pulls,
                         'pct', s.pct,
                         'drop_opens', s.n_drop,
                         'mult', s.mult,
                         'hit', CASE WHEN h.name IS NULL THEN NULL ELSE jsonb_build_object(
                                  'name', h.name, 'set', h.set_name, 'tier', h.tier, 'serial', h.serial,
                                  'circ', h.circ, 'thumb', h.thumb, 'link_key', h.link_key,
                                  'fmv_usd', round(h.fmv, 2)) END
                       ) ORDER BY s.rn) rows
                  FROM _pps s
                  JOIN collections c ON c.id = s.collection_id
                  LEFT JOIN _pph h ON h.collection_id = s.collection_id AND h.pack_nft_id = s.pack_nft_id
                  LEFT JOIN LATERAL (SELECT w.username FROM wallet_usernames w
                                      WHERE s.opener IS NOT NULL AND w.wallet_addr = s.opener
                                        AND w.username IS NOT NULL LIMIT 1) wu ON true
                 GROUP BY s.list) z)
  ) INTO v_board;

  INSERT INTO public_pulls_board (id, board, computed_at) VALUES (1, v_board, now())
  ON CONFLICT (id) DO UPDATE SET board = EXCLUDED.board, computed_at = EXCLUDED.computed_at;

  RETURN jsonb_build_object('ok', true, 'rips_7d', v_n);
END
$function$;
