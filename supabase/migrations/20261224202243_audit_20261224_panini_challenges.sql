-- audit_20261224_panini_challenges
--
-- WHY. Panini runs collecting challenges (19 live on 12-24): hold one of each required card when the timer ends and
-- Panini mints you a reward card. Top Shot's challenges have a cost to complete on RPC; Panini's had nothing.
-- FOUND (read signed in, 12-24 ~12:20 PM PT, on Trevor's go): nft.paniniamerica.net/challenge-details/<id> links every
-- required card by its own key (packcard-2420_538247_12855704_20), which is panini_editions.external_id. 25 of 25
-- cards of challenge 4952 are known and 23 have an ask confirmed in 7 days.
-- WHAT. Two tables written by the residential runner through /api/cron/panini-ingest (body.challenges), and one read.
-- What a signed-in page says about the ACCOUNT reading it (have / need) is never captured.
--
-- anon-exec: revoked (get_panini_challenges) — service_role only; pages and routes read it server-side.
-- REVERT: DROP FUNCTION public.get_panini_challenges(text); DROP TABLE public.panini_challenge_cards; DROP TABLE public.panini_challenges;

CREATE TABLE IF NOT EXISTS public.panini_challenges (
  challenge_id     integer     PRIMARY KEY,
  title            text        NOT NULL,
  step             integer,
  steps            integer,
  cards_required   integer     NOT NULL CHECK (cards_required > 0),
  ends_at          timestamptz NOT NULL,
  reward_media_url text,
  -- when a read last returned the FULL card list; NULL = the list was never read whole
  cards_read_at    timestamptz,
  first_seen_at    timestamptz NOT NULL DEFAULT now(),
  last_seen_at     timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.panini_challenge_cards (
  challenge_id integer NOT NULL REFERENCES public.panini_challenges(challenge_id) ON DELETE CASCADE,
  psku         text    NOT NULL,
  position     integer NOT NULL,
  PRIMARY KEY (challenge_id, psku)
);
COMMENT ON TABLE public.panini_challenges IS 'Panini collecting challenges, read by the residential runner from challenge-details/<id>. ends_at is derived from the page countdown, rounded to 5 minutes. 2026-12-24.';
COMMENT ON TABLE public.panini_challenge_cards IS 'The cards a Panini challenge requires (one of each). psku = panini_editions.external_id. 2026-12-24.';

ALTER TABLE public.panini_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.panini_challenge_cards ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.panini_challenges, public.panini_challenge_cards FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.panini_challenges TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.panini_challenge_cards TO service_role;

-- Live challenges with each card's lowest confirmed ask, and (with a username) which cards that collector holds.
-- Ownership follows get_panini_player_checklist: the walked public profile when there is one, else serials seen
-- under the name, which is a floor.
CREATE OR REPLACE FUNCTION public.get_panini_challenges(p_username text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH u AS (
    SELECT NULLIF(lower(btrim(p_username)), '') AS username
  ), ch AS (
    SELECT * FROM public.panini_challenges WHERE ends_at > now()
  ), cc AS (
    SELECT c.challenge_id, c.psku, c.position
      FROM public.panini_challenge_cards c JOIN ch USING (challenge_id)
  ), ed AS (
    SELECT DISTINCT psku FROM cc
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
     WHERE o.external_id IN (SELECT psku FROM ed)
     GROUP BY 1
  ), card AS (
    SELECT ed.psku, pe.player_name, pe.set_name, pe.parallel, pe.mint_cap, pe.thumbnail_url, pr.name AS product_name, pr.set_id,
           CASE WHEN f.fmv_usd > 0 THEN f.fmv_usd END AS fmv_usd,
           a.low_ask,
           CASE WHEN (SELECT username FROM u) IS NULL THEN NULL ELSE coalesce(o.copies, 0) END AS owned
      FROM ed
      LEFT JOIN public.panini_editions pe ON pe.external_id = ed.psku
      LEFT JOIN public.panini_products pr ON pr.set_id = pe.product_set_id
      LEFT JOIN public.editions e ON e.collection_id = 'd1a0a7f5-609a-49f4-a1a7-4eaac55b020b'::uuid AND e.external_id = ed.psku
      LEFT JOIN public.edition_fmv_current f ON f.edition_id = e.id
      LEFT JOIN owned o ON o.external_id = ed.psku
     CROSS JOIN LATERAL (
       SELECT min(s.price_usd) AS low_ask
         FROM public.panini_card_serials s
        WHERE s.edition_external_id = ed.psku
          AND s.is_listed AND s.price_usd > 0 AND s.captured_at > now() - interval '7 days'
     ) a
  )
  SELECT jsonb_build_object(
    -- the newest read of ANY challenge, live or ended: NULL = Panini's challenges were never read
    'read_at', (SELECT max(last_seen_at) FROM public.panini_challenges),
    'username', (SELECT username FROM u),
    'source', CASE WHEN (SELECT username FROM u) IS NULL THEN NULL WHEN (SELECT yes FROM use_profile) THEN 'profile' ELSE 'seen' END,
    'username_seen', CASE WHEN (SELECT username FROM u) IS NULL THEN NULL
                          WHEN (SELECT yes FROM use_profile) THEN true
                          ELSE EXISTS (SELECT 1 FROM public.panini_card_serials s, u WHERE s.owner <> '' AND lower(s.owner) = u.username) END,
    'challenges', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'id', ch.challenge_id, 'title', ch.title, 'step', ch.step, 'steps', ch.steps,
               'cards_required', ch.cards_required, 'ends_at', ch.ends_at, 'reward_media_url', ch.reward_media_url,
               'cards', coalesce((
                 SELECT jsonb_agg(jsonb_build_object(
                          'external_id', k.psku, 'player_name', k.player_name, 'set_name', k.set_name, 'parallel', k.parallel,
                          'mint_cap', k.mint_cap, 'thumbnail_url', k.thumbnail_url, 'product_name', k.product_name,
                          'fmv_usd', k.fmv_usd, 'low_ask_usd', k.low_ask, 'owned', k.owned) ORDER BY cc.position)
                   FROM cc JOIN card k ON k.psku = cc.psku WHERE cc.challenge_id = ch.challenge_id), '[]'::jsonb))
             ORDER BY ch.ends_at, ch.title)
        FROM ch), '[]'::jsonb)
  )
$function$;

REVOKE EXECUTE ON FUNCTION public.get_panini_challenges(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_panini_challenges(text) TO service_role;
