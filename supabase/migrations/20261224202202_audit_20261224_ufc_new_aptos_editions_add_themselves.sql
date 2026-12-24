-- audit_20261224_ufc_new_aptos_editions_add_themselves
--
-- A UFC Strike collection on Aptos that the crosswalk does not hold is a new edition. Until now the supply lane only
-- named it (ok=false) and a person wrote its rows; the last eight were typed by hand on 11-15. UFC Strike's own token
-- metadata carries everything an edition needs, so scripts/ufc-aptos-supply.mjs now passes it here.
-- The naming rule reproduces all 8 hand-written editions exactly (read 2026-12-24).
--
-- Written only when nothing is in doubt. HELD, with the reason, and still reported ok=false: unreadable metadata, an
-- unknown tier, a size that disagrees with the chain's cap, a fighter name that could be someone already carried, an
-- edition that exists, or a Flow edition of the same fighter and size that has not migrated.
-- Approved by Trevor 2026-12-24 12:16 PM PT ("Yes do it all").
--
-- Revert: DROP FUNCTION public.add_ufc_aptos_edition(text, integer, integer, jsonb, text); editions it added are
-- ufc_aptos_collections rows with mapped_by = 'new_on_aptos' and created_at after this migration.

CREATE OR REPLACE FUNCTION public.add_ufc_aptos_edition(p_collection_id text, p_max_supply integer, p_current_supply integer, p_meta jsonb, p_description text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  c_ufc      constant uuid := '9b4824a8-736d-4a96-b450-8dcc0c46b023';
  v_no       int;
  t          jsonb;
  v_athlete  text;
  v_event    text;
  v_method   text;
  v_tier     text;
  v_series   int;
  v_set      text;
  v_ext      text;
  v_img      text;
  v_vid      text;
  v_who      jsonb;
  v_player   uuid;
  v_name     text;
  v_new      boolean := false;
  v_set_id   uuid;
  v_edition  uuid;
  v_slug     text;
BEGIN
  IF p_collection_id !~ '^0x[0-9a-f]{64}$' OR jsonb_typeof(p_meta) IS DISTINCT FROM 'object' OR p_max_supply IS NULL OR p_max_supply < 1 THEN
    RETURN jsonb_build_object('status', 'held', 'reason', 'no readable metadata or edition size');
  END IF;
  IF EXISTS (SELECT 1 FROM ufc_aptos_collections k WHERE k.aptos_collection_id = p_collection_id) THEN
    RETURN jsonb_build_object('status', 'exists');
  END IF;
  v_no := substring(p_meta->>'edition_id' FROM '^[0-9]{1,8}$')::int;
  IF v_no IS NULL THEN
    RETURN jsonb_build_object('status', 'held', 'reason', 'the metadata has no UFC Strike edition number');
  END IF;
  IF EXISTS (SELECT 1 FROM ufc_aptos_collections k WHERE k.ufc_set_id = v_no) THEN
    RETURN jsonb_build_object('status', 'held', 'reason', format('UFC Strike edition number %s is already another collection', v_no));
  END IF;
  SELECT coalesce(jsonb_object_agg(btrim(a->>'trait_type'), btrim(a->>'value')), '{}'::jsonb) INTO t
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_meta->'attributes') = 'array' THEN p_meta->'attributes' ELSE '[]'::jsonb END) a
   WHERE nullif(btrim(a->>'trait_type'), '') IS NOT NULL AND nullif(btrim(a->>'value'), '') IS NOT NULL;

  -- a key or other pack insert is not a highlight: recorded, never an edition (Emerald Key, 397)
  IF t->>'Series' = 'Pack Inserts' AND NOT (t ? 'Athlete Name') THEN
    INSERT INTO ufc_aptos_collections (aptos_collection_id, ufc_set_id, collection_name, max_supply, current_supply, mapped_by)
    VALUES (p_collection_id, v_no, left(btrim(p_meta->>'name'), 200), p_max_supply, p_current_supply, 'pack_insert');
    RETURN jsonb_build_object('status', 'pack_insert', 'name', p_meta->>'name');
  END IF;

  v_athlete := t->>'Athlete Name'; v_event := t->>'Event'; v_method := t->>'Win Method';
  v_tier := upper(t->>'Tier'); v_series := substring(t->>'Series' FROM '^[0-9]{1,3}$')::int;
  v_img := substring(p_meta->>'image' FROM '^ipfs://([A-Za-z0-9]{40,120}(/[^[:space:]]*)?)$');
  v_vid := substring(p_meta->>'animation_url' FROM '^ipfs://([A-Za-z0-9]{40,120}(/[^[:space:]]*)?)$');
  IF v_athlete IS NULL OR v_event IS NULL OR v_method IS NULL OR v_series IS NULL OR v_img IS NULL THEN
    RETURN jsonb_build_object('status', 'held', 'reason', 'the metadata lacks a fighter, event, win method, series or image');
  END IF;
  IF v_tier IS NULL OR NOT (v_tier = ANY (enum_range(NULL::tier_type)::text[])) THEN
    RETURN jsonb_build_object('status', 'held', 'reason', format('tier "%s" is not one we carry', coalesce(t->>'Tier', 'none')));
  END IF;
  IF t->>'Edition Size' IS DISTINCT FROM p_max_supply::text THEN
    RETURN jsonb_build_object('status', 'held', 'reason', format('edition size %s against a chain cap of %s', coalesce(t->>'Edition Size', 'none'), p_max_supply));
  END IF;

  -- the person: exactly one known fighter under this spelling, or nobody at all. Anything between is a human's call.
  v_who := resolve_player_name(c_ufc, v_athlete);
  IF v_who->>'status' = 'one' AND v_who->>'matched_via' IN ('exact', 'alias', 'league_spelling', 'former_name') THEN
    SELECT p.id, p.name INTO v_player, v_name FROM players p WHERE p.id = (v_who->'player'->>'id')::uuid AND p.collection_id = c_ufc;
    IF v_player IS NULL THEN
      RAISE EXCEPTION 'add_ufc_aptos_edition: resolve_player_name named no UFC player for "%"', v_athlete;
    END IF;
  ELSIF v_who->>'status' = 'none' THEN
    v_name := v_athlete; v_new := true;
  ELSE
    RETURN jsonb_build_object('status', 'held', 'reason', format('"%s" could be a fighter we already carry under another name', v_athlete));
  END IF;

  v_set := btrim(regexp_replace(upper(regexp_replace(v_event, ':', '', 'g')) || ' ' || upper(regexp_replace(v_method, '[^A-Za-z0-9]+', ' ', 'g')), '\s+', ' ', 'g'));
  v_ext := btrim(regexp_replace(upper(extensions.unaccent(v_name || ' ' || v_set)), '[^A-Z0-9]+', '-', 'g'), '-') || '-' || p_max_supply;
  IF EXISTS (SELECT 1 FROM editions e WHERE e.collection_id = c_ufc AND upper(e.external_id) = v_ext) THEN
    RETURN jsonb_build_object('status', 'held', 'reason', format('edition %s already exists', v_ext));
  END IF;
  -- a Flow edition that had not migrated (the 35 Origin 1/1s) may arrive under another event spelling
  IF EXISTS (SELECT 1 FROM editions e WHERE e.collection_id = c_ufc AND e.player_id = v_player AND e.circulation_count = p_max_supply
                AND NOT EXISTS (SELECT 1 FROM ufc_aptos_collections k WHERE k.edition_id = e.id)) THEN
    RETURN jsonb_build_object('status', 'held', 'reason', format('%s has a Flow edition of %s not yet on Aptos: this may be it', v_name, p_max_supply));
  END IF;

  IF v_new THEN
    v_slug := btrim(regexp_replace(lower(extensions.unaccent(v_name)), '[^a-z0-9]+', '-', 'g'), '-');
    INSERT INTO players (external_id, collection_id, collection, name, first_name, last_name)
    VALUES ('ufc_strike-' || v_slug, c_ufc, 'ufc_strike', v_name, split_part(v_name, ' ', 1), nullif(substr(v_name, length(split_part(v_name, ' ', 1)) + 2), ''))
    RETURNING id INTO v_player;
  END IF;
  SELECT s.id INTO v_set_id FROM sets s WHERE s.collection_id = c_ufc AND s.name = v_set ORDER BY s.created_at LIMIT 1;
  IF v_set_id IS NULL THEN
    INSERT INTO sets (external_id, collection_id, name)
    VALUES ('ufc_strike-set-' || btrim(regexp_replace(lower(extensions.unaccent(v_set)), '[^a-z0-9]+', '-', 'g'), '-'), c_ufc, v_set)
    RETURNING id INTO v_set_id;
  END IF;
  -- without a row here /ufc/series/series-N is a 404 the sitemap links to (12-06)
  INSERT INTO collection_series (collection_id, series_number, display_label)
  VALUES (c_ufc, v_series, 'Series ' || v_series) ON CONFLICT (collection_id, series_number) DO NOTHING;

  INSERT INTO editions (external_id, collection_id, collection, player_id, player_name, set_id, set_name, tier, series, edition_kind,
                        circulation_count, play_type, name, thumbnail_url, video_url, description, badges, reward_indicators)
  VALUES (v_ext, c_ufc, 'ufc_strike', v_player, v_name, v_set_id, v_set, v_tier::tier_type, v_series, 'LE',
          p_max_supply, v_method, initcap(lower(v_name || ' ' || v_set)), 'https://ipfs.io/ipfs/' || v_img, 'https://ipfs.io/ipfs/' || v_vid,
          nullif(btrim(regexp_replace(coalesce(p_description, ''), '\s*UFC Moments by UFC Strike.*$', '')), ''), '{}', '{}')
  RETURNING id INTO v_edition;
  INSERT INTO ufc_aptos_collections (aptos_collection_id, ufc_set_id, edition_id, collection_name, max_supply, current_supply, mapped_by)
  VALUES (p_collection_id, v_no, v_edition, v_name || ' | ' || v_set, p_max_supply, p_current_supply, 'new_on_aptos');

  -- what the change feed logged before anyone knew this collection
  UPDATE ufc_aptos_token_events e SET edition_id = v_edition WHERE e.aptos_collection_id = p_collection_id AND e.edition_id IS NULL;
  UPDATE ufc_aptos_market_txs m SET status = 'pending', request_id = NULL, requested_at = NULL, attempts = 0, note = NULL
   WHERE m.status = 'skipped' AND m.note = 'edition not mapped'
     AND EXISTS (SELECT 1 FROM ufc_aptos_token_events e WHERE e.tx_version = m.tx_version AND e.aptos_collection_id = p_collection_id);

  RETURN jsonb_build_object('status', 'added', 'external_id', v_ext, 'edition_id', v_edition, 'fighter', v_name, 'new_fighter', v_new, 'series', v_series);
END
$function$;

REVOKE EXECUTE ON FUNCTION public.add_ufc_aptos_edition(text, integer, integer, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.add_ufc_aptos_edition(text, integer, integer, jsonb, text) TO service_role;
