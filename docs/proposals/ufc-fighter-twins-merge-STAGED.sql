-- ⏸ STAGED, NOT APPLIED (2026-12-11 ~5:10 PM PT): apply_migration asked Trevor to approve the players DELETE and timed out
-- unanswered. Apply only on his "approved", then move this file to supabase/migrations/ with its applied version.
--
-- audit_20261211_ufc_fighter_twins_merge
--
-- 2026-12-11 ~5:00 PM PT (Cowork cloud; Trevor: "Keep going" on the UFC Strike roadmap). Found while building the
-- UFC 335 Fight Card: "King Green" on the card matched 1 edition while the catalogue holds 2 more under "Bobby
-- Green". Three UFC Strike fighters each have TWO players rows, so each has two fighter pages, two leaderboards,
-- two market caps, and the Fight Card / sniper fighter filter sees only half of him:
--
--   twin (removed)       canonical (kept)    editions moved   proof it is one person
--   Bobby Green          King Green          2                ESPN files both editions' bouts (UFC 271 vs Haqparast,
--                                                              UFC FN 2020-08-01 vs Vannata) under "King Green"
--   Daniel Hooker        Dan Hooker          1                ESPN: UFC 290 vs Jalin Turner, "Dan Hooker"
--   Jailton Malhadinho   Jailton Almeida     1                ESPN: UFC FN 2022-02-05 vs Danilo Marques, "Jailton
--                                                              Almeida" ("Malhadinho" is his ring name)
--
-- THE NAME (Trevor 2026-11-07: "what is commonly accepted and mapped on websites like nba.com"): the league page
-- heading, read 12-11 — ufc.com/athlete/king-green "King Green" (renamed; ufc.com/athlete/bobby-green also exists),
-- ufc.com/athlete/dan-hooker "Dan Hooker", ufc.com/athlete/jailton-almeida "Jailton Almeida". All three canonical
-- rows already carry that name, so this is the 11-07 twin-merge pattern only (20261108013621): alias the twin's
-- slug to the canonical row FIRST (the old URL then 308s, search / resolve_player_name / the editions trigger map
-- the old spelling), repoint the twin's editions and relabel them, relabel the wallet cache's copy for exactly
-- those editions (12 rows, same person — not the blanket wmc copy player-identity.md forbids), then delete the
-- empty twin. Edition keys (external_id) are NOT changed: they are keys, not labels.
--
-- Checked before writing: no player_relations / player_identities / player_name_aliases row references any of the
-- six rows; editions is the only other FK and every twin edition is moved.
--
-- anon-exec: none — no function created.
--
-- REVERT: re-insert the three players rows (external_ids ufc_strike-bobby-green, ufc_strike-daniel-hooker,
-- ufc_strike-jailton-malhadinho; collection ufc_strike), repoint the editions listed in the assertions back, and
-- DELETE FROM public.player_name_aliases WHERE note = 'audit_20261211 ufc twin merge'.

DO $mig$
DECLARE
  v_coll uuid;
  r record;
  v_n int;
  v_slug text;
BEGIN
  SELECT id INTO v_coll FROM public.collections WHERE slug = 'ufc_strike';
  IF v_coll IS NULL THEN RAISE EXCEPTION 'ufc_strike collection not found'; END IF;

  FOR r IN SELECT * FROM (VALUES
      ('9d8f20b6-b936-4c90-81b0-a3a01c08a158'::uuid, 'Bobby Green',        '70979cc0-c884-4e4a-b930-daf45a3d3ffb'::uuid, 'King Green',      2),
      ('bba63878-b731-4eba-8e30-dc6890cf3601'::uuid, 'Daniel Hooker',      'af504f07-60ee-4724-abd7-31ab24834d88'::uuid, 'Dan Hooker',      1),
      ('3ba028b1-795b-41ca-a712-8796f63a1ce2'::uuid, 'Jailton Malhadinho', '75799589-dea6-4d76-b8cf-6fe8eaef1507'::uuid, 'Jailton Almeida', 1)
    ) v(twin, twin_name, canon, canon_name, expect_eds)
  LOOP
    PERFORM 1 FROM public.players WHERE id = r.twin AND name = r.twin_name AND collection_id = v_coll;
    IF NOT FOUND THEN RAISE EXCEPTION 'twin % moved', r.twin_name; END IF;
    PERFORM 1 FROM public.players WHERE id = r.canon AND name = r.canon_name AND collection_id = v_coll;
    IF NOT FOUND THEN RAISE EXCEPTION 'canonical % moved', r.canon_name; END IF;
    IF EXISTS (SELECT 1 FROM public.player_relations WHERE player_id = r.twin OR related_player_id = r.twin)
       OR EXISTS (SELECT 1 FROM public.player_identities WHERE player_id = r.twin)
       OR EXISTS (SELECT 1 FROM public.player_name_aliases WHERE player_id = r.twin) THEN
      RAISE EXCEPTION 'twin % gained a reference; re-read before merging', r.twin_name;
    END IF;

    v_slug := regexp_replace(lower(btrim(extensions.unaccent(r.twin_name))), '[^a-z0-9]+', '-', 'g');
    IF EXISTS (SELECT 1 FROM public.player_name_aliases WHERE collection_id = v_coll AND alias_slug = v_slug) THEN
      RAISE EXCEPTION 'alias % already present', v_slug;
    END IF;
    INSERT INTO public.player_name_aliases (collection_id, alias_slug, player_id, note)
    VALUES (v_coll, v_slug, r.canon, 'audit_20261211 ufc twin merge');

    -- the wallet cache's label for exactly the twin's editions (keyed by edition_key, scoped by collection)
    UPDATE public.wallet_moments_cache w
       SET player_name = r.canon_name
      FROM public.editions e
     WHERE e.player_id = r.twin
       AND w.collection_id = v_coll
       AND w.edition_key = e.external_id
       AND w.player_name = r.twin_name;

    UPDATE public.editions
       SET player_id   = r.canon,
           player_name = CASE WHEN player_name = r.twin_name THEN r.canon_name ELSE player_name END,
           name        = CASE WHEN name LIKE r.twin_name || ' %' THEN r.canon_name || substr(name, length(r.twin_name) + 1) ELSE name END,
           updated_at  = now()
     WHERE player_id = r.twin;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    IF v_n <> r.expect_eds THEN RAISE EXCEPTION '%: expected % editions, moved %', r.twin_name, r.expect_eds, v_n; END IF;

    DELETE FROM public.players WHERE id = r.twin;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    IF v_n <> 1 THEN RAISE EXCEPTION 'twin % delete affected %', r.twin_name, v_n; END IF;
  END LOOP;

  -- no UFC edition still names a twin
  SELECT count(*) INTO v_n FROM public.editions
   WHERE collection_id = v_coll AND player_name IN ('Bobby Green', 'Daniel Hooker', 'Jailton Malhadinho');
  IF v_n <> 0 THEN RAISE EXCEPTION '% UFC editions still carry a twin name', v_n; END IF;
END
$mig$;
