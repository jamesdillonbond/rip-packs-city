-- audit_20261206_ufc_fight_context_from_strike_traits — UFC Strike: fight context where ESPN has none.
--
-- 2026-12-06 12:33 PM PT (Cowork cloud; Trevor: "Approved and connect to the repo").
-- Before: the slab's "This fight" block came only from ESPN's scoreboard (get_ufc_moment_fight), which cannot
-- place 63 of 625 editions (measured 12-06: PRIDE FC, The Ultimate Fighter finales, "VECHAIN UFC 322",
-- catchphrase sets such as "KHABIB TIME", UFC 4 / UFC 10). 62 of those 63 have an Aptos collection, and every
-- Aptos token's metadata carries UFC Strike's own traits: Opponent Name, Win Method, Weight Class, Event.
--
-- 1. ufc_aptos_edition_traits: one row per edition, filled by scripts/ufc-aptos-traits.mjs (a step of
--    .github/workflows/ufc-aptos-sales-ingest.yml). Service role only.
-- 2. get_ufc_moment_fight_context(edition): ESPN's answer when it has one (source 'espn', unchanged shape);
--    else the issuer's traits (source 'ufc_strike': opponent, weight class, event, win method; no result, round,
--    clock or date, because the metadata carries none); else NULL. get_ufc_moment_fight is untouched.
--
-- Revert: point lib/moment-detail/slab-stats-fetch.ts back at get_ufc_moment_fight;
--   DROP FUNCTION public.get_ufc_moment_fight_context(uuid); DROP TABLE public.ufc_aptos_edition_traits;

CREATE TABLE IF NOT EXISTS public.ufc_aptos_edition_traits (
  edition_id          uuid PRIMARY KEY,
  aptos_collection_id text NOT NULL,
  token_uri           text,
  athlete_name        text,
  opponent_name       text,
  win_method          text,
  weight_class        text,
  event_name          text,
  traits              jsonb NOT NULL DEFAULT '{}'::jsonb,
  fetched_at          timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.ufc_aptos_edition_traits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ufc_aptos_edition_traits FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ufc_aptos_edition_traits TO service_role;
COMMENT ON TABLE public.ufc_aptos_edition_traits IS 'UFC Strike''s own traits for an edition (Opponent Name, Win Method, Weight Class, Event), read from one Aptos token''s IPFS metadata by scripts/ufc-aptos-traits.mjs. Fallback fight context where ESPN cannot place the edition. Service role only.';

CREATE OR REPLACE FUNCTION public.get_ufc_moment_fight_context(p_edition_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
declare
  v jsonb;
  t public.ufc_aptos_edition_traits%rowtype;
begin
  v := public.get_ufc_moment_fight(p_edition_id);
  if v is not null then
    return v || jsonb_build_object('source', 'espn');
  end if;
  select x.* into t from public.ufc_aptos_edition_traits x where x.edition_id = p_edition_id;
  if not found or t.opponent_name is null then
    return null;
  end if;
  return jsonb_build_object(
    'source', 'ufc_strike',
    'opponent_name', t.opponent_name,
    'weight_class', t.weight_class,
    'event_name', t.event_name,
    'win_method', t.win_method
  );
end
$$;
-- anon-exec: revoked (get_ufc_moment_fight_context) — new SECDEF reader; the slab reads it with the service role. Verified has_function_privilege('anon')=false.
REVOKE EXECUTE ON FUNCTION public.get_ufc_moment_fight_context(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_ufc_moment_fight_context(uuid) TO postgres, service_role;
