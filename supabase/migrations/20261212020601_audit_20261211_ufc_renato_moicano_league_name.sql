-- audit_20261211_ufc_renato_moicano_league_name
--
-- 2026-12-11 ~6:06 PM PT (Cowork cloud; Trevor: "Keep going", after approving the 20261212012405 twin merge).
-- A sweep for more split UFC fighters — every edition's ESPN athlete (via get_ufc_moment_fight) and every
-- Aptos token's own athlete trait (ufc_aptos_edition_traits) against editions.player_name — found 0 more twins
-- and one fighter RPC names differently from both: "Renato Carneiro" (his legal surname) is
-- "Renato Moicano" on ufc.com (page heading, read 12-11), on ESPN, and in UFC Strike's own token metadata; one
-- of his two editions is the "MOICANO WANTS MONEY" catchphrase Moment. Because ESPN has no "Carneiro", his
-- UFC 281 edition had no fight context on the slab (get_ufc_moment_fight's surname fallback could not match).
--
-- Trevor's 2026-11-07 rule: show the league page's name, keep the old spelling working. So (one row, no twin):
--   players.name → "Renato Moicano"; alias renato-carneiro → the same row (old URL 308s, search and
--   resolve_player_name still find "Carneiro"); editions.player_name on his 2 editions; the wallet cache's
--   label on exactly those editions (10 rows). Edition keys (external_id) unchanged.
--
-- anon-exec: none — no function created.
--
-- REVERT: the same statements with the names swapped, then
--   DELETE FROM public.player_name_aliases WHERE note = 'audit_20261211 ufc league name';

DO $mig$
DECLARE
  v_coll uuid;
  v_pid  uuid := '1e767a10-ed00-4c4d-bda2-90db6da7a094';
  v_n    int;
BEGIN
  SELECT id INTO v_coll FROM public.collections WHERE slug = 'ufc_strike';
  PERFORM 1 FROM public.players WHERE id = v_pid AND collection_id = v_coll AND name = 'Renato Carneiro';
  IF NOT FOUND THEN RAISE EXCEPTION 'Renato Carneiro moved or renamed; re-read before applying'; END IF;
  IF EXISTS (SELECT 1 FROM public.players WHERE collection_id = v_coll AND id <> v_pid
               AND lower(extensions.unaccent(name)) = 'renato moicano') THEN
    RAISE EXCEPTION 'a Renato Moicano row already exists; merge instead';
  END IF;
  IF EXISTS (SELECT 1 FROM public.player_name_aliases WHERE collection_id = v_coll AND alias_slug IN ('renato-carneiro', 'renato-moicano')) THEN
    RAISE EXCEPTION 'an alias for either spelling already exists';
  END IF;

  INSERT INTO public.player_name_aliases (collection_id, alias_slug, player_id, note)
  VALUES (v_coll, 'renato-carneiro', v_pid, 'audit_20261211 ufc league name');

  UPDATE public.players SET name = 'Renato Moicano', updated_at = now() WHERE id = v_pid;

  UPDATE public.wallet_moments_cache w
     SET player_name = 'Renato Moicano'
    FROM public.editions e
   WHERE e.player_id = v_pid AND w.collection_id = v_coll AND w.edition_key = e.external_id
     AND w.player_name = 'Renato Carneiro';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 10 THEN RAISE EXCEPTION 'expected 10 wallet-cache rows, relabelled %', v_n; END IF;

  UPDATE public.editions
     SET player_name = 'Renato Moicano',
         name        = CASE WHEN name LIKE 'Renato Carneiro %' THEN 'Renato Moicano' || substr(name, length('Renato Carneiro') + 1) ELSE name END,
         updated_at  = now()
   WHERE player_id = v_pid AND player_name = 'Renato Carneiro';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 2 THEN RAISE EXCEPTION 'expected 2 editions, updated %', v_n; END IF;
END
$mig$;
