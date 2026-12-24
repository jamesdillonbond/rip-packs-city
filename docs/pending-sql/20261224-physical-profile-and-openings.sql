-- Physical cards on a public profile (2026-12-24): off until the collector turns it on.
--
-- physical_profile_settings holds one choice per collector: 'off' (also the meaning of no row), 'cards' (what they
-- have, no prices) or 'value' (cards with TCGplayer market prices and a total). Prices are their own choice because a
-- public dollar figure on cards kept at home is a different thing to agree to than a list of them.
--
-- get_public_physical_cards is the ONLY public read: NULL unless the collector opted in, and it never returns a cert
-- number, a user id, a claim id or how a card was added. A price is the card in general, never this copy; an unpriced
-- copy is counted, never $0; nothing here is part of RPC FMV or Portfolio FMV.
--
-- anon-exec: revoked (get_public_physical_cards) — service_role only; the route decides who may ask.
-- Revert: DROP FUNCTION public.get_public_physical_cards(uuid); DROP TABLE public.physical_profile_settings;

SET LOCAL lock_timeout = '3s';

CREATE TABLE IF NOT EXISTS public.physical_profile_settings (
  user_id    uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  visibility text NOT NULL DEFAULT 'off' CHECK (visibility IN ('off', 'cards', 'value')),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.physical_profile_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.physical_profile_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.physical_profile_settings TO authenticated;
GRANT ALL ON TABLE public.physical_profile_settings TO service_role;
CREATE POLICY physical_profile_settings_select_own ON public.physical_profile_settings
  FOR SELECT TO authenticated USING (user_id = (select auth.uid()));
COMMENT ON TABLE public.physical_profile_settings IS
  'Whether a collector shows physical cards on their public profile (2026-12-24). No row = off. Writes via app/api/physical/profile-section only.';

CREATE OR REPLACE FUNCTION public.get_public_physical_cards(p_user_id uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH v AS (
    SELECT visibility = 'value' AS show_value
      FROM public.physical_profile_settings WHERE user_id = p_user_id AND visibility IN ('cards', 'value')
  ), mine AS (
    SELECT s.game, s.group_id, s.group_name, s.name, s.card_number, s.image_url, c.printing, c.quantity, c.created_at, c.id, pr.market_usd
      FROM public.physical_card_claims c
      JOIN public.tcg_singles s ON s.id = c.tcg_single_id
      LEFT JOIN LATERAL (
        SELECT p.market_usd FROM public.tcg_single_prices p
         WHERE p.single_id = s.id AND p.market_usd IS NOT NULL AND (c.printing IS NULL OR p.sub_type = c.printing)
         ORDER BY p.market_usd LIMIT 1) pr ON true
     WHERE c.user_id = p_user_id AND c.kind = 'raw' AND EXISTS (SELECT 1 FROM v)
  ), slabs AS (
    SELECT c.* FROM public.physical_card_claims c
     WHERE c.user_id = p_user_id AND c.kind = 'graded' AND c.verified_by IS NOT NULL AND EXISTS (SELECT 1 FROM v)
  )
  SELECT jsonb_build_object(
    'show_value', v.show_value,
    'copies', (SELECT coalesce(sum(quantity), 0)::int FROM mine),
    'cards', (SELECT count(*)::int FROM mine),
    'sets', (SELECT count(DISTINCT (game, group_id))::int FROM mine),
    'slabs', (SELECT count(*)::int FROM slabs),
    'value_usd', CASE WHEN v.show_value THEN (SELECT sum(quantity * market_usd) FROM mine) END,
    'unpriced_copies', CASE WHEN v.show_value THEN (SELECT coalesce(sum(quantity) FILTER (WHERE market_usd IS NULL), 0)::int FROM mine) END,
    'top_cards', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('name', t.name, 'set_name', t.group_name, 'card_number', t.card_number,
               'image_url', t.image_url, 'printing', t.printing, 'quantity', t.quantity,
               'market_usd', CASE WHEN v.show_value THEN t.market_usd END) ORDER BY t.rn), '[]'::jsonb)
        FROM (SELECT m.*, row_number() OVER (ORDER BY m.market_usd DESC NULLS LAST, m.created_at DESC, m.id) AS rn FROM mine m) t
       WHERE t.rn <= 12),
    'top_slabs', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('grader', t.grader, 'grade', t.grade, 'subject', t.verified_subject,
               'year', t.verified_year, 'set_name', t.verified_set, 'card_number', t.verified_card_number) ORDER BY t.rn), '[]'::jsonb)
        FROM (SELECT s.*, row_number() OVER (ORDER BY s.created_at DESC, s.id) AS rn FROM slabs s) t
       WHERE t.rn <= 12))
    FROM v
$$;
REVOKE ALL ON FUNCTION public.get_public_physical_cards(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_physical_cards(uuid) TO service_role;

-- Packs a collector opened (2026-12-24): what they tapped as pulled, against the pack's market price that day.
--
-- Both sides are frozen when the opening is saved, because prices move and the question is how the rip went. A set with
-- no recent pack price has pack_usd NULL and is never compared; a pull with no price is counted, never $0. Self-reported:
-- never joined to verified pull rates or the public Pulls feed.
--
-- log_physical_opening is safe to repeat: the caller picks the id, and a second call with it changes nothing and adds no
-- card twice, so a connection lost mid-save can simply be retried.
--
-- anon-exec: revoked (get_set_pack_price) — service_role only.
-- anon-exec: revoked (log_physical_opening) — service_role only.
-- Revert: DROP FUNCTION public.log_physical_opening(uuid, uuid, int, int, jsonb, boolean), public.get_set_pack_price(int);
--         DROP TABLE public.physical_openings;

CREATE TABLE IF NOT EXISTS public.physical_openings (
  id              uuid PRIMARY KEY,
  user_id         uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  game            text NOT NULL,
  group_id        int  NOT NULL,
  set_name        text NOT NULL,
  packs           int  NOT NULL CHECK (packs BETWEEN 1 AND 360),
  pack_usd        numeric CHECK (pack_usd > 0),
  pulls           jsonb NOT NULL CHECK (jsonb_typeof(pulls) = 'array'),
  pulls_usd       numeric,
  pulls_count     int  NOT NULL,
  pulls_unpriced  int  NOT NULL DEFAULT 0,
  added_to_collection boolean NOT NULL DEFAULT false,
  opened_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS physical_openings_user ON public.physical_openings (user_id, opened_at DESC, id);
ALTER TABLE public.physical_openings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.physical_openings FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.physical_openings TO authenticated;
GRANT ALL ON TABLE public.physical_openings TO service_role;
CREATE POLICY physical_openings_select_own ON public.physical_openings
  FOR SELECT TO authenticated USING (user_id = (select auth.uid()));
COMMENT ON TABLE public.physical_openings IS
  'Physical packs a collector says they opened (2026-12-24), priced on the day. Self-reported; never a source for pull rates. Writes via app/api/physical/openings only.';

-- The set's own booster pack (not sleeved, a blister, a bundle or a Fun Pack) at its newest TCGplayer market price from
-- the last 14 days; the cheapest when a set has two. Same rule as lib/sealed/set-singles.ts isPlainBoosterPack.
CREATE OR REPLACE FUNCTION public.get_set_pack_price(p_group_id int)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('name', p.name, 'market_usd', s.market_usd, 'priced_on', s.snapshot_date)
    FROM public.sealed_products p
    CROSS JOIN LATERAL (
      SELECT x.market_usd, x.snapshot_date FROM public.sealed_price_snapshots x
       WHERE x.product_id = p.id AND x.snapshot_date >= current_date - 14 AND x.market_usd > 0
       ORDER BY x.snapshot_date DESC, x.market_usd LIMIT 1) s
   WHERE p.group_id = p_group_id AND p.product_type = 'booster_pack'
     AND p.name ~* 'booster pack$' AND p.name !~* 'sleeved|blister|bundle|fun pack'
   ORDER BY s.market_usd, p.id LIMIT 1
$$;
REVOKE ALL ON FUNCTION public.get_set_pack_price(int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_set_pack_price(int) TO service_role;

CREATE OR REPLACE FUNCTION public.log_physical_opening(p_id uuid, p_user_id uuid, p_group_id int, p_packs int, p_pulls jsonb, p_add boolean)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_set record;
  v_pulls jsonb;
  v_n int;
  v_row public.physical_openings%ROWTYPE;
BEGIN
  -- One save at a time per collector, so the cap and the repeat check cannot race.
  PERFORM pg_advisory_xact_lock(hashtextextended('physical_openings:' || p_user_id::text, 0));
  SELECT * INTO v_row FROM public.physical_openings WHERE id = p_id;
  IF FOUND THEN
    IF v_row.user_id <> p_user_id THEN RAISE EXCEPTION 'opening id in use' USING ERRCODE = '22023'; END IF;
    RETURN to_jsonb(v_row) - 'user_id';
  END IF;
  IF (SELECT count(*) FROM public.physical_openings WHERE user_id = p_user_id) >= 2000 THEN
    RAISE EXCEPTION 'physical_openings row cap reached' USING ERRCODE = 'P0001';
  END IF;

  SELECT s.game, s.group_name INTO v_set FROM public.tcg_singles s WHERE s.group_id = p_group_id LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'unknown set' USING ERRCODE = '22023'; END IF;

  -- Every pull must be a card of this set in a printing it has; one that is not refuses the whole save.
  SELECT count(*), jsonb_agg(jsonb_build_object('single_id', s.id, 'name', s.name, 'card_number', s.card_number,
           'printing', p.sub_type, 'quantity', r.q, 'market_usd', p.market_usd) ORDER BY p.market_usd DESC NULLS LAST, s.id)
         FILTER (WHERE s.id IS NOT NULL AND (r.printing IS NULL OR p.sub_type IS NOT NULL))
    INTO v_n, v_pulls
    FROM (SELECT x.single_id, x.printing, least(999, sum(greatest(1, coalesce(x.quantity, 1))))::int AS q
            FROM jsonb_to_recordset(p_pulls) AS x(single_id uuid, printing text, quantity int) GROUP BY 1, 2) r
    LEFT JOIN public.tcg_singles s ON s.id = r.single_id AND s.group_id = p_group_id
    LEFT JOIN public.tcg_single_prices p ON p.single_id = s.id AND p.sub_type = r.printing;
  IF coalesce(jsonb_array_length(v_pulls), 0) <> v_n THEN
    RAISE EXCEPTION 'a pull is not a card of this set' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.physical_openings (id, user_id, game, group_id, set_name, packs, pack_usd, pulls, pulls_usd, pulls_count, pulls_unpriced, added_to_collection)
  SELECT p_id, p_user_id, v_set.game, p_group_id, v_set.group_name, p_packs,
         (public.get_set_pack_price(p_group_id)->>'market_usd')::numeric, coalesce(v_pulls, '[]'::jsonb),
         sum(e.quantity * e.market_usd), coalesce(sum(e.quantity), 0), coalesce(sum(e.quantity) FILTER (WHERE e.market_usd IS NULL), 0), p_add
    FROM jsonb_to_recordset(coalesce(v_pulls, '[]'::jsonb)) AS e(quantity int, market_usd numeric)
  RETURNING * INTO v_row;

  IF p_add AND v_n > 0 THEN
    INSERT INTO public.physical_card_claims AS c (user_id, kind, tcg_single_id, added_via, quantity, printing)
    SELECT p_user_id, 'raw', e.single_id, 'checklist', e.quantity, e.printing
      FROM jsonb_to_recordset(v_pulls) AS e(single_id uuid, quantity int, printing text)
    ON CONFLICT (user_id, tcg_single_id, (coalesce(printing, ''))) WHERE kind = 'raw'
    DO UPDATE SET quantity = least(999, c.quantity + excluded.quantity), updated_at = now();
  END IF;
  RETURN to_jsonb(v_row) - 'user_id';
END $$;
REVOKE ALL ON FUNCTION public.log_physical_opening(uuid, uuid, int, int, jsonb, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.log_physical_opening(uuid, uuid, int, int, jsonb, boolean) TO service_role;
