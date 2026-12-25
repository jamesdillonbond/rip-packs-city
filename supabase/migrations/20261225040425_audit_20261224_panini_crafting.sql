-- audit_20261224_panini_crafting
-- Panini's crafting events (burn a Common, earn Block Points) and what a burned card is worth. Trevor, 12-24 5:59 PM
-- PT: "Keep going". Read signed in that evening: every event is one product's Commons, at most HALF of each card's
-- print run may be burned, and the store sells four packs for 100 Block Points.
--  · panini_crafting_events: one row per product event, from the laptop runner (scripts/panini-crafting.mjs).
--    points_per_card is MEASURED: points paid out / cards burned between two reads (10.0 on four products, 12-24).
--  · panini_pack_drops.price_points: the pack's Block Points price (Panini's `blockpoints`), NULL when it has none.
--  · get_panini_crafting(username): events, the points packs with their resale price, the cards that can still burn,
--    and with a username the ones that collector holds. A card counts as burnable only with 5+ burns of room left:
--    a count read a day ago cannot promise the last one. Checked 12-24: that room, summed, equals Panini's own
--    "remaining" on every product RPC holds whole (1,646 = 1,646; 253 = 253; 797 = 797).
-- anon-exec: revoked (get_panini_crafting), service_role only
-- Revert: DROP FUNCTION public.get_panini_crafting(text); DROP TABLE public.panini_crafting_events;
--         ALTER TABLE public.panini_pack_drops DROP COLUMN price_points;

SET LOCAL lock_timeout = '3s';

CREATE TABLE public.panini_crafting_events (
  cid bigint NOT NULL,
  craft_type text NOT NULL,
  name text NOT NULL,
  rarity text NOT NULL,
  lifetime_supply integer,
  burn_count integer NOT NULL,
  remaining integer NOT NULL,
  burnable_total integer,
  points_paid bigint,
  points_per_card numeric,
  points_measured_at timestamptz,
  ends_at timestamptz NOT NULL,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (cid, craft_type)
);
ALTER TABLE public.panini_crafting_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.panini_crafting_events FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.panini_crafting_events TO service_role;

ALTER TABLE public.panini_pack_drops ADD COLUMN price_points integer;

CREATE OR REPLACE FUNCTION public.get_panini_crafting(p_username text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH u AS (
    SELECT NULLIF(lower(btrim(p_username)), '') AS username
  ), newest AS (
    SELECT max(last_seen_at) AS at FROM public.panini_crafting_events
  ), ev AS (
    -- an event missing from the newest read has ended, whatever its end date said
    SELECT c.* FROM public.panini_crafting_events c, newest n
     WHERE c.craft_type = 'craft_block_points' AND c.ends_at > now() AND c.last_seen_at > n.at - interval '1 hour'
  ), ed AS MATERIALIZED (
    SELECT ev.cid, pe.external_id, pe.player_name, pe.set_name, pe.parallel, pe.mint_cap, pe.thumbnail_url, ev.name AS product_name,
           (floor(pe.mint_cap * 0.5) - pe.burned_count)::int AS room,
           CASE WHEN pe.serial_low_ask_usd > 0 AND pe.last_seen_at > now() - interval '7 days' THEN pe.serial_low_ask_usd END AS low_ask,
           CASE WHEN f.fmv_usd > 0 THEN f.fmv_usd END AS fmv_usd
      FROM ev
      JOIN public.panini_products p ON p.name = ev.name
      JOIN public.panini_editions pe ON pe.product_set_id = p.set_id AND lower(pe.rarity_label) = lower(ev.rarity)
      LEFT JOIN public.editions e ON e.collection_id = 'd1a0a7f5-609a-49f4-a1a7-4eaac55b020b'::uuid AND e.external_id = pe.external_id
      LEFT JOIN public.edition_fmv_current f ON f.edition_id = e.id
     WHERE floor(pe.mint_cap * 0.5) - pe.burned_count >= 5
  ), use_profile AS (
    SELECT EXISTS (SELECT 1 FROM public.panini_user_holdings h, u WHERE h.username = u.username) AS yes
  ), prof AS (
    SELECT coalesce(s.edition_external_id, h.psku) AS external_id
      FROM public.panini_user_holdings h
      JOIN u ON u.username = h.username
      LEFT JOIN public.panini_card_serials s ON s.sku = h.url_key
     WHERE (SELECT yes FROM use_profile)
       AND NOT (coalesce(s.owner, '') <> '' AND lower(s.owner) <> u.username AND s.captured_at > h.last_seen_at)
  ), seen AS (
    SELECT s.edition_external_id AS external_id
      FROM public.panini_card_serials s
      JOIN u ON s.owner <> '' AND lower(s.owner) = u.username
     WHERE NOT (SELECT yes FROM use_profile)
       AND s.serial_state IS DISTINCT FROM 'BURNT'
  ), owned AS (
    SELECT o.external_id, count(*)::int AS copies
      FROM (SELECT external_id FROM prof UNION ALL SELECT external_id FROM seen) o
     WHERE o.external_id IN (SELECT external_id FROM ed)
     GROUP BY 1
  ), card AS (
    SELECT ed.cid, coalesce(o.copies, 0) AS copies,
           row_number() OVER (PARTITION BY ed.cid ORDER BY ed.fmv_usd NULLS LAST, ed.low_ask NULLS LAST, ed.room DESC, ed.external_id) AS rn,
           jsonb_build_object('external_id', ed.external_id, 'player_name', ed.player_name, 'set_name', ed.set_name, 'parallel', ed.parallel,
                              'mint_cap', ed.mint_cap, 'thumbnail_url', ed.thumbnail_url, 'product_name', ed.product_name,
                              'fmv_usd', ed.fmv_usd, 'low_ask_usd', ed.low_ask, 'room', ed.room,
                              'owned', CASE WHEN (SELECT username FROM u) IS NULL THEN NULL ELSE coalesce(o.copies, 0) END) AS j,
           ed.fmv_usd
      FROM ed LEFT JOIN owned o USING (external_id)
  )
  SELECT jsonb_build_object(
    'read_at', (SELECT at FROM newest),
    'username', (SELECT username FROM u),
    'source', CASE WHEN (SELECT username FROM u) IS NULL THEN NULL WHEN (SELECT yes FROM use_profile) THEN 'profile' ELSE 'seen' END,
    'username_seen', CASE WHEN (SELECT username FROM u) IS NULL THEN NULL
                          WHEN (SELECT yes FROM use_profile) THEN true
                          ELSE EXISTS (SELECT 1 FROM public.panini_card_serials s, u WHERE s.owner <> '' AND lower(s.owner) = u.username) END,
    'points_per_card', (SELECT points_per_card FROM ev WHERE points_per_card IS NOT NULL ORDER BY points_measured_at DESC, cid LIMIT 1),
    'packs', coalesce((
      SELECT jsonb_agg(jsonb_build_object('pack_id', d.pack_id, 'name', d.name, 'price_points', d.price_points, 'cards_per_pack', d.cards_per_pack,
                                          'remaining', d.remaining_qty, 'image_url', d.image_url,
                                          'last_sale_usd', nullif(s.recent_sale_usd, 0), 'low_ask_usd', nullif(s.floor_usd, 0), 'priced_at', s.updated_at)
                       ORDER BY s.recent_sale_usd DESC NULLS LAST, d.pack_id)
        FROM public.panini_pack_drops d
        LEFT JOIN public.panini_pack_state s ON s.id = d.pack_id
       WHERE d.price_points > 0 AND d.in_stock AND d.is_available AND d.last_seen_at > now() - interval '3 days'), '[]'::jsonb),
    'events', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'cid', ev.cid, 'name', ev.name, 'rarity', ev.rarity, 'burned', ev.burn_count, 'remaining', ev.remaining, 'ends_at', ev.ends_at,
               'cards_known', (SELECT count(*) FROM ed WHERE ed.cid = ev.cid),
               'low_ask_usd', (SELECT min(ed.low_ask) FROM ed WHERE ed.cid = ev.cid),
               'cards', coalesce((SELECT jsonb_agg(k.j ORDER BY k.rn) FROM card k WHERE k.cid = ev.cid AND k.rn <= 12), '[]'::jsonb))
             ORDER BY ev.remaining DESC, ev.cid)
        FROM ev), '[]'::jsonb),
    'mine', CASE WHEN (SELECT username FROM u) IS NULL THEN NULL ELSE jsonb_build_object(
      'copies', coalesce((SELECT sum(copies) FROM card WHERE copies > 0), 0),
      'cards', coalesce((SELECT jsonb_agg(m.j ORDER BY m.fmv_usd NULLS LAST, m.cid, m.rn) FROM (SELECT * FROM card WHERE copies > 0 ORDER BY fmv_usd NULLS LAST, cid, rn LIMIT 60) m), '[]'::jsonb)) END
  )
$function$;

REVOKE EXECUTE ON FUNCTION public.get_panini_crafting(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_panini_crafting(text) TO service_role;
