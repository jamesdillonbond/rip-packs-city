-- Fix (2026-12-20): refresh_public_pulls_board's biggest/best CTEs left the list and row-number columns
-- unnamed, so the board's UNION could not filter on rn (42703 on first run). Names them; body otherwise
-- identical to audit_20261220_public_pulls_feed except: each list is ranked PER COLLECTION (60/30/30),
-- and a 'latest' rip must be top 5 % of its drop or >= 3x the pack price, and worth >= $5 (the first
-- run's 10 % / 2x / $1 bar filled 120 rows with ~$4 Forge pulls inside a few hours).
-- Revert: re-apply the function block of audit_20261220_public_pulls_feed (it errors at run time).

-- anon-exec: unchanged (refresh_public_pulls_board) — CREATE OR REPLACE of the fn created in audit_20261220_public_pulls_feed; ACL preserved (revoked: postgres/service_role only).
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
        JOIN pinnacle_mint_events me ON me.nft_id = u.nft_id
        JOIN pinnacle_catalog pc ON pc.render_id = me.render_id
       WHERE k.collection_id = v_pinnacle AND o.pack_nft_id = k.pack_nft_id
    ) h
   ORDER BY k.collection_id, k.pack_nft_id, h.fmv DESC NULLS LAST;

  SELECT jsonb_build_object(
    'computed_at', now(),
    'window_days', 7,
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