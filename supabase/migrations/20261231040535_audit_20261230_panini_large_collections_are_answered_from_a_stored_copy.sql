-- The Panini Collection tab could not load the largest collections. panini_profile_holdings looks up every held card in
-- the 18 GB panini_card_serials (one row a card, plus its edition and price) to count them and pick the 500 it shows:
-- 10.1 s and 173,130 blocks for a 10,105-card collection on 2026-12-30, and for the 31,514-card one three of four reads
-- between 5:17 and 6:19 PM PT were killed at 30 s (the fourth took 26 s). The route waits 25 s, so all four failed.
--   * The answer of a collection of 1,000 cards or more (4 of 36 walked profiles; the next has 681) is now STORED, by an
--     hourly job, two a run: when never stored, after each new walk of the profile, and at least every six hours.
--   * panini_profile_holdings returns the stored answer while it is under twelve hours old and the profile's state has not
--     changed; anything else is computed for the request as before (panini_profile_holdings_live, the old body unchanged).
--   * New key stored_at: when the stored answer was computed, null when it was computed for the request. The tab shows it.
-- WHAT CAN LAG for those four: prices and listings by up to six hours, a new walk's cards by up to two hours.
-- If the job stops, reads go back to the live path after twelve hours.
-- anon-exec: revoked (panini_profile_holdings_live) — new function; revoked FROM PUBLIC, anon, authenticated below.
-- anon-exec: revoked (refresh_panini_profile_holdings_stored) — new function; revoked FROM PUBLIC, anon, authenticated below.
-- anon-exec: unchanged (panini_profile_holdings) — CREATE OR REPLACE of an existing fn; ACL preserved (postgres, service_role).
-- Revert: SELECT cron.unschedule('rpc-panini-profile-holdings-stored');
--         DELETE FROM public.pipeline_cadence_watchlist WHERE pipeline = 'panini-profile-holdings-stored';
--         the panini_profile_holdings block of 20261015185129_audit_20261015_panini_profile_holdings_hides_cards_sold_since_seen.sql;
--         DROP FUNCTION public.refresh_panini_profile_holdings_stored(integer), public.panini_profile_holdings_live(text, integer);
--         DROP TABLE public.panini_profile_holdings_stored;
SET LOCAL lock_timeout = '3s';

CREATE TABLE public.panini_profile_holdings_stored (
  username    text PRIMARY KEY,
  payload     jsonb NOT NULL,
  computed_at timestamptz NOT NULL
);
ALTER TABLE public.panini_profile_holdings_stored ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.panini_profile_holdings_stored FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.panini_profile_holdings_stored TO service_role;
COMMENT ON TABLE public.panini_profile_holdings_stored IS
  'panini_profile_holdings answers for walked Panini profiles of 1,000 cards or more, whose live read passes the tab''s 25 s limit. Written only by refresh_panini_profile_holdings_stored() (pg_cron rpc-panini-profile-holdings-stored, hourly). Read only by panini_profile_holdings.';

CREATE OR REPLACE FUNCTION public.panini_profile_holdings_live(p_username text, p_limit integer DEFAULT 200)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = public
AS $function$
  WITH u AS (SELECT lower(btrim(p_username)) AS username),
  walk AS (SELECT w.* FROM panini_collector_walks w, u WHERE w.username = u.username),
  base AS (
    SELECT h.*, s.edition_external_id, s.is_listed AS s_is_listed, s.owner AS s_owner, s.price_usd AS s_price_usd,
           s.is_number_one, s.is_jersey_mint, s.is_perfect_mint, s.is_special AS s_is_special,
           (coalesce(s.owner, '') <> '' AND lower(s.owner) <> u.username AND s.captured_at > h.last_seen_at) AS moved
    FROM panini_user_holdings h
    JOIN u ON u.username = h.username
    LEFT JOIN panini_card_serials s ON s.sku = h.url_key
  ),
  held AS (
    SELECT b.url_key, coalesce(b.edition_external_id, b.psku) AS psku, b.serial_number, b.mint_cap, b.last_seen_at,
           (b.s_is_listed AND lower(b.s_owner) = u.username) AS is_listed,
           CASE WHEN b.s_is_listed AND lower(b.s_owner) = u.username THEN b.s_price_usd END AS price_usd,
           b.is_number_one, b.is_jersey_mint, b.is_perfect_mint,
           coalesce(b.s_is_special, false) AS is_special,
           coalesce(pe.player_name, b.athlete) AS player_name,
           coalesce(pe.set_name, b.cardset) AS set_name,
           pe.tier::text AS tier, b.sport,
           public.panini_asset_url(coalesce(pe.thumbnail_url, b.image_url)) AS thumbnail_url,
           (pe.external_id IS NOT NULL) AS catalogued,
           f.fmv_usd, f.confidence::text AS confidence
    FROM base b
    JOIN u ON true
    LEFT JOIN panini_editions pe ON pe.external_id = coalesce(b.edition_external_id, b.psku)
    LEFT JOIN editions e
      ON e.collection_id = 'd1a0a7f5-609a-49f4-a1a7-4eaac55b020b'
     AND e.external_id = coalesce(b.edition_external_id, b.psku)
    LEFT JOIN edition_fmv_current f ON f.edition_id = e.id
    WHERE NOT b.moved
  )
  SELECT jsonb_build_object(
    'username', (SELECT username FROM u),
    'walk', (SELECT jsonb_build_object(
               'last_walk_at', last_walk_at, 'last_complete_at', last_complete_at,
               'profile_state', profile_state, 'reported_total', reported_total,
               'cards_collected', cards_collected, 'unopened_packs', unopened_packs,
               'last_error', last_error) FROM walk),
    'cards_held',       (SELECT count(*) FROM held),
    'cards_moved_since_seen', (SELECT count(*) FROM base WHERE moved),
    'editions',         (SELECT count(DISTINCT psku) FROM held),
    'catalogued_cards', (SELECT count(*) FROM held WHERE catalogued),
    'special_serials',  (SELECT count(*) FROM held WHERE is_special),
    'listed_now',       (SELECT count(*) FROM held WHERE is_listed IS TRUE),
    'fmv_held_usd',     (SELECT round(sum(fmv_usd), 2) FROM held WHERE fmv_usd > 0),
    'fmv_priced_cards', (SELECT count(*) FROM held WHERE fmv_usd > 0),
    'cards', COALESCE((
      SELECT jsonb_agg(to_jsonb(c.*) ORDER BY c.fmv_usd DESC NULLS LAST, c.sku)
      FROM (
        SELECT url_key AS sku, psku AS edition_external_id, serial_number, mint_cap,
               coalesce(is_listed, false) AS is_listed, price_usd AS ask_usd,
               NULL::numeric AS last_sale_usd, NULL::timestamptz AS last_sale_at,
               last_seen_at AS captured_at, is_number_one, is_jersey_mint, is_perfect_mint,
               player_name, set_name, tier, sport, catalogued, thumbnail_url, fmv_usd, confidence
        FROM held
        ORDER BY fmv_usd DESC NULLS LAST, url_key
        LIMIT LEAST(GREATEST(COALESCE(p_limit, 200), 1), 500)
      ) c
    ), '[]'::jsonb)
  )
$function$;

REVOKE EXECUTE ON FUNCTION public.panini_profile_holdings_live(text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.panini_profile_holdings_live(text, integer) TO postgres, service_role;

CREATE OR REPLACE FUNCTION public.refresh_panini_profile_holdings_stored(p_max integer DEFAULT 2)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_started timestamptz := clock_timestamp();
  v_user    text;
  v_written integer := 0;
  v_due     integer;
  v_gone    integer;
BEGIN
  -- Due: never stored, stored for an earlier walk of the profile, or stored over six hours ago (prices and listings move).
  SELECT count(*)::int INTO v_due
    FROM panini_collector_walks w LEFT JOIN panini_profile_holdings_stored s ON s.username = w.username
   WHERE w.cards_collected >= 1000
     AND (s.username IS NULL OR s.computed_at < now() - interval '6 hours'
          OR (s.payload->'walk'->>'last_walk_at')::timestamptz IS DISTINCT FROM w.last_walk_at);

  FOR v_user IN
    SELECT w.username
      FROM panini_collector_walks w LEFT JOIN panini_profile_holdings_stored s ON s.username = w.username
     WHERE w.cards_collected >= 1000
       AND (s.username IS NULL OR s.computed_at < now() - interval '6 hours'
            OR (s.payload->'walk'->>'last_walk_at')::timestamptz IS DISTINCT FROM w.last_walk_at)
     ORDER BY s.computed_at NULLS FIRST, w.username
     LIMIT greatest(1, least(coalesce(p_max, 2), 10))
  LOOP
    INSERT INTO panini_profile_holdings_stored AS t (username, payload, computed_at)
    VALUES (v_user, panini_profile_holdings_live(v_user, 500), clock_timestamp())
    ON CONFLICT (username) DO UPDATE SET payload = excluded.payload, computed_at = excluded.computed_at;
    v_written := v_written + 1;
  END LOOP;

  DELETE FROM panini_profile_holdings_stored s
   WHERE NOT EXISTS (SELECT 1 FROM panini_collector_walks w WHERE w.username = s.username AND w.cards_collected >= 1000);
  GET DIAGNOSTICS v_gone = ROW_COUNT;

  RETURN jsonb_build_object('ok', true, 'written', v_written, 'due', v_due, 'removed', v_gone,
    'compute_ms', (extract(epoch FROM clock_timestamp() - v_started) * 1000)::integer);
EXCEPTION WHEN query_canceled OR OTHERS THEN
  -- query_canceled is named: OTHERS alone does not catch a statement-timeout kill (57014). Everything above is undone.
  RETURN jsonb_build_object('ok', false, 'written', 0, 'error', SQLERRM, 'sqlstate', SQLSTATE);
END
$function$;

REVOKE EXECUTE ON FUNCTION public.refresh_panini_profile_holdings_stored(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_panini_profile_holdings_stored(integer) TO postgres;

CREATE OR REPLACE FUNCTION public.panini_profile_holdings(p_username text, p_limit integer DEFAULT 200)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = public
AS $function$
  WITH st AS MATERIALIZED (
    -- The stored answer of a large collection, while it is under twelve hours old and Panini still shows the profile
    -- the way it did then (one that has gone private is answered live, so the page says so at once).
    SELECT s.payload, s.computed_at
      FROM panini_profile_holdings_stored s
      JOIN panini_collector_walks w ON w.username = s.username
     WHERE s.username = lower(btrim(p_username))
       AND s.computed_at >= now() - interval '12 hours'
       AND s.payload->'walk'->>'profile_state' IS NOT DISTINCT FROM w.profile_state
  )
  SELECT CASE WHEN EXISTS (SELECT 1 FROM st) THEN (
      SELECT st.payload || jsonb_build_object(
               'cards', jsonb_path_query_array(st.payload->'cards', '$[0 to $last]',
                          jsonb_build_object('last', LEAST(GREATEST(COALESCE(p_limit, 200), 1), 500) - 1)),
               'stored_at', st.computed_at)
        FROM st)
    -- stored_at null = computed for this request.
    ELSE panini_profile_holdings_live(p_username, p_limit) || jsonb_build_object('stored_at', NULL) END
$function$;

SELECT cron.schedule('rpc-panini-profile-holdings-stored', '2 * * * *',
  $c$SELECT public.log_pipeline_run('panini-profile-holdings-stored', now(), (x.r->>'due')::int, (x.r->>'written')::int, 0, (x.r->>'ok')::boolean, x.r->>'error', NULL, NULL, NULL, x.r || jsonb_build_object('via', 'pg_cron')) FROM (SELECT public.refresh_panini_profile_holdings_stored() AS r) x$c$);

INSERT INTO public.pipeline_cadence_watchlist (pipeline, max_silent_minutes, severity, notes, is_active, max_minutes_without_success)
SELECT 'panini-profile-holdings-stored', 150, 'info',
       'pg_cron rpc-panini-profile-holdings-stored (minute 2, hourly) since 2026-12-30. Stores the Collection tab answer of walked Panini profiles of 1,000 cards or more. A run with nothing due writes 0 and is ok. If it stops, panini_profile_holdings goes back to the live read after twelve hours, which passes the tab''s 25 s limit for the largest collections.',
       true, 300
 WHERE NOT EXISTS (SELECT 1 FROM public.pipeline_cadence_watchlist k WHERE k.pipeline = 'panini-profile-holdings-stored');
