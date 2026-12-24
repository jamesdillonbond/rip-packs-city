-- audit_20261224: get_pinnacle_burn_board returns chain_height, so a lane still reading history says so (2026-12-24).
--
-- WHY. The lane starts at 12-10 and reads 100,000 blocks a tick, so for its first hours (or after any outage) read_at is
-- "now" while the burns it holds stop days ago: the page would print a wrong total and "0 in the last 24 hours".
-- WHAT. One added key: the highest height any Pinnacle event cursor has reached (the listings cursor runs in the same
-- route every 15 min). The app compares it with read_to_height. Everything else in the body is unchanged.
-- REVERT: re-run the CREATE OR REPLACE FUNCTION of 20261224162911.

CREATE OR REPLACE FUNCTION public.get_pinnacle_burn_board(p_limit integer DEFAULT 100)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH b AS (
    SELECT e.edition_id, e.burned_at, e.burned_by, e.block_height,
           c.render_id, c.character_name, btrim(c.set_name) AS set_name, c.variant, c.edition_type, c.is_chaser,
           CASE WHEN c.fmv_usd > 0 THEN c.fmv_usd END AS fmv_usd
      FROM pinnacle_burn_events e
      LEFT JOIN pinnacle_catalog c ON c.edition_id = e.edition_id
  ), cur AS (
    SELECT last_processed_height, updated_at FROM pinnacle_event_cursors
     WHERE event_type = 'A.edf9df96c92f4595.Pinnacle.NFT.ResourceDestroyed'
  ), per AS (
    SELECT edition_id, count(*)::int AS burned, max(burned_at) AS last_burned_at,
           count(*) FILTER (WHERE burned_at > now() - interval '24 hours')::int AS burned_24h
      FROM b GROUP BY edition_id
  ), ranked AS (
    SELECT p.*, c.render_id, c.character_name, btrim(c.set_name) AS set_name, c.variant, c.edition_type, c.is_chaser,
           CASE WHEN c.fmv_usd > 0 THEN c.fmv_usd END AS fmv_usd, CASE WHEN c.floor_ask > 0 THEN c.floor_ask END AS floor_ask_usd,
           s.minted, s.burned AS issuer_burned
      FROM per p
      JOIN pinnacle_catalog c ON c.edition_id = p.edition_id
      LEFT JOIN atlas_edition_supply s ON s.product = 'disney' AND s.edition_id = p.edition_id
     ORDER BY p.burned DESC, c.render_id
     LIMIT greatest(1, least(coalesce(p_limit, 100), 300))
  )
  SELECT jsonb_build_object(
    'read_to_height', (SELECT last_processed_height FROM cur),
    'read_at', (SELECT updated_at FROM cur),
    'chain_height', (SELECT max(last_processed_height) FROM pinnacle_event_cursors),
    'first_burn_at', (SELECT min(burned_at) FROM b),
    'last_burn_at', (SELECT max(burned_at) FROM b),
    'burned', (SELECT count(*) FROM b),
    'burned_24h', (SELECT count(*) FROM b WHERE burned_at > now() - interval '24 hours'),
    'editions', (SELECT count(DISTINCT edition_id) FROM b),
    'wallets', (SELECT count(DISTINCT burned_by) FROM b),
    'priced', (SELECT count(*) FROM b WHERE fmv_usd IS NOT NULL),
    'fmv_usd', (SELECT round(COALESCE(sum(fmv_usd), 0), 2) FROM b),
    'issuer_burned_all_time', (SELECT sum(burned) FROM atlas_edition_supply WHERE product = 'disney'),
    'issuer_counted_at', (SELECT min(fetched_at) FROM atlas_edition_supply WHERE product = 'disney'),
    'days', COALESCE((SELECT jsonb_agg(jsonb_build_object('day', d.day, 'burned', d.n) ORDER BY d.day)
                        FROM (SELECT (burned_at AT TIME ZONE 'America/Los_Angeles')::date AS day, count(*)::int AS n FROM b GROUP BY 1) d), '[]'::jsonb),
    'finishes', COALESCE((SELECT jsonb_agg(jsonb_build_object('finish', f.finish, 'burned', f.n) ORDER BY f.n DESC, f.finish)
                            FROM (SELECT COALESCE(variant, 'Unknown') AS finish, count(*)::int AS n FROM b GROUP BY 1) f), '[]'::jsonb),
    'sets', COALESCE((SELECT jsonb_agg(jsonb_build_object('set_name', t.set_name, 'burned', t.n) ORDER BY t.n DESC, t.set_name)
                        FROM (SELECT set_name, count(*)::int AS n FROM b WHERE set_name IS NOT NULL GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 12) t), '[]'::jsonb),
    'rows', COALESCE((SELECT jsonb_agg(jsonb_build_object(
               'render_id', r.render_id, 'name', r.character_name, 'set_name', r.set_name, 'variant', r.variant,
               'edition_type', r.edition_type, 'is_chaser', r.is_chaser, 'burned', r.burned, 'burned_24h', r.burned_24h,
               'last_burned_at', r.last_burned_at, 'minted', r.minted, 'issuer_burned', r.issuer_burned,
               'fmv_usd', r.fmv_usd, 'floor_ask_usd', r.floor_ask_usd) ORDER BY r.burned DESC, r.render_id)
             FROM ranked r), '[]'::jsonb)
  );
$function$;

REVOKE ALL ON FUNCTION public.get_pinnacle_burn_board(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_pinnacle_burn_board(integer) TO postgres, service_role;
