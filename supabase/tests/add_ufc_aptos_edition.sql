-- DB invariant: add_ufc_aptos_edition — a new UFC Strike collection on Aptos becomes an edition from the issuer's own
-- metadata, or is HELD with a reason and writes nothing. Migration: see the drift-guard registration; the DDL below is
-- a VERBATIM copy. Claims:
--   A1. a known fighter is reused, the id / set / series / tier / art / text are the hand-written editions' shape;
--   A2. an unknown fighter gets one player row, a new series its collection_series row, once each;
--   A3. a second call changes nothing; a pack insert is recorded without an edition;
--   A4. events and sales the feed logged before the mapping are given their edition and re-queued;
--   H.  every doubtful case is held and leaves no row behind.
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE SCHEMA IF NOT EXISTS extensions;
CREATE OR REPLACE FUNCTION extensions.unaccent(text) RETURNS text LANGUAGE sql IMMUTABLE AS 'SELECT translate($1, ''áéíóú'', ''aeiou'')';
CREATE TYPE tier_type AS ENUM ('ULTIMATE','LEGENDARY','EPIC','RARE','UNCOMMON','FANDOM','COMMON','CHAMPION','CHALLENGER','CONTENDER');
CREATE TABLE players (id uuid DEFAULT gen_random_uuid(), external_id text UNIQUE, collection_id uuid, collection text, name text, first_name text, last_name text);
CREATE TABLE sets (id uuid DEFAULT gen_random_uuid(), external_id text UNIQUE, collection_id uuid, name text, created_at timestamptz DEFAULT now());
CREATE TABLE collection_series (collection_id uuid, series_number int, display_label text, UNIQUE (collection_id, series_number));
CREATE TABLE editions (id uuid DEFAULT gen_random_uuid(), external_id text, collection_id uuid, collection text, player_id uuid, player_name text, set_id uuid,
  set_name text, tier tier_type, series int, edition_kind text, circulation_count int, play_type text, name text, thumbnail_url text, video_url text,
  description text, badges text[], reward_indicators text[]);
CREATE TABLE ufc_aptos_collections (aptos_collection_id text, ufc_set_id int, edition_id uuid, collection_name text, max_supply int, current_supply int, mapped_by text);
CREATE TABLE ufc_aptos_token_events (tx_version bigint, aptos_collection_id text, edition_id uuid);
CREATE TABLE ufc_aptos_market_txs (tx_version bigint, status text, request_id bigint, requested_at timestamptz, attempts int, note text);
-- the resolver's own answer shape (player.id), over exact names; "Khalil Rountree" is a base-name match
CREATE FUNCTION resolve_player_name(p_c uuid, p_name text) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT coalesce((SELECT jsonb_build_object('status','one','matched_via', CASE WHEN p.name = p_name THEN 'exact' ELSE 'base_name' END, 'player', jsonb_build_object('id', p.id))
                     FROM players p WHERE p.name = p_name OR p.name = p_name || ' Jr' LIMIT 1), '{"status":"none"}'::jsonb) $$;

-- >>> BEGIN verbatim add_ufc_aptos_edition (keep byte-identical to the migration) >>>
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
-- <<< END verbatim add_ufc_aptos_edition <<<

INSERT INTO players (external_id, collection_id, collection, name) VALUES
  ('ufc_strike-islam-makhachev', '9b4824a8-736d-4a96-b450-8dcc0c46b023', 'ufc_strike', 'Islam Makhachev'), ('ufc_strike-khalil-rountree-jr', '9b4824a8-736d-4a96-b450-8dcc0c46b023', 'ufc_strike', 'Khalil Rountree Jr');
INSERT INTO collection_series VALUES ('9b4824a8-736d-4a96-b450-8dcc0c46b023', 3, 'Series 3');
INSERT INTO ufc_aptos_token_events VALUES (70, '0x1111111111111111111111111111111111111111111111111111111111111111', NULL), (71, '0x9999999999999999999999999999999999999999999999999999999999999999', NULL);
INSERT INTO ufc_aptos_market_txs VALUES (70, 'skipped', 5, now(), 1, 'edition not mapped'), (71, 'skipped', 6, now(), 1, 'edition not mapped');

SELECT _assert_eq(add_ufc_aptos_edition('0x1111111111111111111111111111111111111111111111111111111111111111', 117, 90, '{"edition_id": 634, "name": "N", "image": "ipfs://bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "animation_url": "ipfs://bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "attributes": [{"trait_type": "Tier", "value": "Epic"}, {"trait_type": "Athlete Name", "value": "Islam Makhachev"}, {"trait_type": "Opponent Name", "value": "Renato Moicano"}, {"trait_type": "Win Method", "value": "Submission"}, {"trait_type": "Series", "value": "3"}, {"trait_type": "Set", "value": "Base"}, {"trait_type": "Event", "value": "UFC 311"}, {"trait_type": "Edition Size", "value": "117"}]}', E'He won.\n\nUFC Moments by UFC Strike — Collect the most')->>'status', 'added', 'A1: added');
SELECT _assert_eq((SELECT concat_ws('|', e.external_id, e.player_name, e.set_name, e.tier, e.series, e.circulation_count, e.play_type, e.name, e.description, p.external_id, s.external_id)
                     FROM editions e JOIN players p ON p.id = e.player_id JOIN sets s ON s.id = e.set_id),
  'ISLAM-MAKHACHEV-UFC-311-SUBMISSION-117|Islam Makhachev|UFC 311 SUBMISSION|EPIC|3|117|Submission|Islam Makhachev Ufc 311 Submission|He won.|ufc_strike-islam-makhachev|ufc_strike-set-ufc-311-submission',
  'A1: the row is the shape of the hand-written editions');
SELECT _assert_eq((SELECT thumbnail_url FROM editions), 'https://ipfs.io/ipfs/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', 'A1: art');
SELECT _assert_eq((SELECT count(*)::text FROM players), '2', 'A1: a known fighter is not created twice');
SELECT _assert((SELECT t.edition_id = e.id FROM ufc_aptos_token_events t, editions e WHERE t.tx_version = 70), 'A4: the early events have their edition');
SELECT _assert_eq((SELECT string_agg(tx_version || status || coalesce(note, ''), ',' ORDER BY tx_version) FROM ufc_aptos_market_txs), '70pending,71skippededition not mapped', 'A4: only this collection''s sale is re-queued');
SELECT _assert_eq(add_ufc_aptos_edition('0x1111111111111111111111111111111111111111111111111111111111111111', 117, 90, '{"edition_id": 634, "name": "N", "image": "ipfs://bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "animation_url": "ipfs://bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "attributes": [{"trait_type": "Tier", "value": "Epic"}, {"trait_type": "Athlete Name", "value": "Islam Makhachev"}, {"trait_type": "Opponent Name", "value": "Renato Moicano"}, {"trait_type": "Win Method", "value": "Submission"}, {"trait_type": "Series", "value": "3"}, {"trait_type": "Set", "value": "Base"}, {"trait_type": "Event", "value": "UFC 311"}, {"trait_type": "Edition Size", "value": "117"}]}')->>'status', 'exists', 'A3: a second call is a no-op');

SELECT _assert_eq(add_ufc_aptos_edition('0x2222222222222222222222222222222222222222222222222222222222222222', 50, 1, '{"edition_id": 700, "name": "N", "image": "ipfs://bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "animation_url": "ipfs://bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "attributes": [{"trait_type": "Tier", "value": "Epic"}, {"trait_type": "Athlete Name", "value": "New Fighter"}, {"trait_type": "Opponent Name", "value": "Renato Moicano"}, {"trait_type": "Win Method", "value": "KO/TKO"}, {"trait_type": "Series", "value": "4"}, {"trait_type": "Set", "value": "Base"}, {"trait_type": "Event", "value": "UFC Fight Night: A vs B"}, {"trait_type": "Edition Size", "value": "50"}]}')->>'external_id',
  'NEW-FIGHTER-UFC-FIGHT-NIGHT-A-VS-B-KO-TKO-50', 'A2: a new fighter''s edition');
SELECT _assert_eq((SELECT external_id || '|' || first_name || '|' || last_name FROM players WHERE name = 'New Fighter'), 'ufc_strike-new-fighter|New|Fighter', 'A2: one player row');
SELECT _assert_eq((SELECT string_agg(display_label, ',' ORDER BY series_number) FROM collection_series), 'Series 3,Series 4', 'A2: the new series has a page');
SELECT _assert_eq(add_ufc_aptos_edition('0x3333333333333333333333333333333333333333333333333333333333333333', 10, 10, '{"edition_id": 701, "name": "N", "image": "ipfs://bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "animation_url": "ipfs://bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "attributes": [{"trait_type": "Tier", "value": "Epic"}, {"trait_type": "Opponent Name", "value": "Renato Moicano"}, {"trait_type": "Win Method", "value": "Submission"}, {"trait_type": "Series", "value": "Pack Inserts"}, {"trait_type": "Set", "value": "Base"}, {"trait_type": "Event", "value": "UFC 311"}, {"trait_type": "Edition Size", "value": "117"}]}')->>'status', 'pack_insert', 'A3: a pack insert');

CREATE TEMP TABLE before AS SELECT (SELECT count(*) FROM players) p, (SELECT count(*) FROM sets) s, (SELECT count(*) FROM editions) e, (SELECT count(*) FROM ufc_aptos_collections) k, (SELECT count(*) FROM collection_series) c;
INSERT INTO editions (external_id, collection_id, player_id, circulation_count) SELECT 'ISLAM-ORIGIN-1', '9b4824a8-736d-4a96-b450-8dcc0c46b023', id, 1 FROM players WHERE name = 'Islam Makhachev';
SELECT _assert((SELECT r->>'status' = 'held' AND r->>'reason' ~ 'edition number' FROM add_ufc_aptos_edition('0x4444444444444444444444444444444444444444444444444444444444444444', 117, 1, '{}') r), 'H: no metadata');
SELECT _assert((SELECT r->>'status' = 'held' AND r->>'reason' ~ 'already another' FROM add_ufc_aptos_edition('0x4444444444444444444444444444444444444444444444444444444444444444', 117, 1, '{"edition_id": 634, "name": "N", "image": "ipfs://bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "animation_url": "ipfs://bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "attributes": [{"trait_type": "Tier", "value": "Epic"}, {"trait_type": "Athlete Name", "value": "Islam Makhachev"}, {"trait_type": "Opponent Name", "value": "Renato Moicano"}, {"trait_type": "Win Method", "value": "Submission"}, {"trait_type": "Series", "value": "3"}, {"trait_type": "Set", "value": "Base"}, {"trait_type": "Event", "value": "UFC 311"}, {"trait_type": "Edition Size", "value": "117"}]}') r), 'H: a taken edition number');
SELECT _assert((SELECT r->>'status' = 'held' AND r->>'reason' ~ 'Mythic' FROM add_ufc_aptos_edition('0x4444444444444444444444444444444444444444444444444444444444444444', 117, 1, '{"edition_id": 702, "name": "N", "image": "ipfs://bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "animation_url": "ipfs://bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "attributes": [{"trait_type": "Tier", "value": "Mythic"}, {"trait_type": "Athlete Name", "value": "Islam Makhachev"}, {"trait_type": "Opponent Name", "value": "Renato Moicano"}, {"trait_type": "Win Method", "value": "Submission"}, {"trait_type": "Series", "value": "3"}, {"trait_type": "Set", "value": "Base"}, {"trait_type": "Event", "value": "UFC 311"}, {"trait_type": "Edition Size", "value": "117"}]}') r), 'H: an unknown tier');
SELECT _assert((SELECT r->>'status' = 'held' AND r->>'reason' ~ 'chain cap' FROM add_ufc_aptos_edition('0x4444444444444444444444444444444444444444444444444444444444444444', 99, 1, '{"edition_id": 702, "name": "N", "image": "ipfs://bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "animation_url": "ipfs://bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "attributes": [{"trait_type": "Tier", "value": "Epic"}, {"trait_type": "Athlete Name", "value": "Islam Makhachev"}, {"trait_type": "Opponent Name", "value": "Renato Moicano"}, {"trait_type": "Win Method", "value": "Submission"}, {"trait_type": "Series", "value": "3"}, {"trait_type": "Set", "value": "Base"}, {"trait_type": "Event", "value": "UFC 311"}, {"trait_type": "Edition Size", "value": "117"}]}') r), 'H: a size that disagrees with the chain');
SELECT _assert((SELECT r->>'status' = 'held' AND r->>'reason' ~ 'lacks' FROM add_ufc_aptos_edition('0x4444444444444444444444444444444444444444444444444444444444444444', 117, 1, '{"edition_id": 702, "name": "N", "image": "ipfs://bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "animation_url": "ipfs://bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "attributes": [{"trait_type": "Tier", "value": "Epic"}, {"trait_type": "Athlete Name", "value": "Islam Makhachev"}, {"trait_type": "Opponent Name", "value": "Renato Moicano"}, {"trait_type": "Series", "value": "3"}, {"trait_type": "Set", "value": "Base"}, {"trait_type": "Event", "value": "UFC 311"}, {"trait_type": "Edition Size", "value": "117"}]}') r), 'H: a missing win method');
SELECT _assert((SELECT r->>'status' = 'held' AND r->>'reason' ~ 'another name' FROM add_ufc_aptos_edition('0x4444444444444444444444444444444444444444444444444444444444444444', 117, 1, '{"edition_id": 702, "name": "N", "image": "ipfs://bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "animation_url": "ipfs://bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "attributes": [{"trait_type": "Tier", "value": "Epic"}, {"trait_type": "Athlete Name", "value": "Khalil Rountree"}, {"trait_type": "Opponent Name", "value": "Renato Moicano"}, {"trait_type": "Win Method", "value": "Submission"}, {"trait_type": "Series", "value": "3"}, {"trait_type": "Set", "value": "Base"}, {"trait_type": "Event", "value": "UFC 311"}, {"trait_type": "Edition Size", "value": "117"}]}') r), 'H: a name that is only close to someone we carry');
SELECT _assert((SELECT r->>'status' = 'held' AND r->>'reason' ~ 'already exists' FROM add_ufc_aptos_edition('0x4444444444444444444444444444444444444444444444444444444444444444', 117, 1, '{"edition_id": 702, "name": "N", "image": "ipfs://bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "animation_url": "ipfs://bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "attributes": [{"trait_type": "Tier", "value": "Epic"}, {"trait_type": "Athlete Name", "value": "Islam Makhachev"}, {"trait_type": "Opponent Name", "value": "Renato Moicano"}, {"trait_type": "Win Method", "value": "Submission"}, {"trait_type": "Series", "value": "3"}, {"trait_type": "Set", "value": "Base"}, {"trait_type": "Event", "value": "UFC 311"}, {"trait_type": "Edition Size", "value": "117"}]}') r), 'H: an edition that exists');
SELECT _assert((SELECT r->>'status' = 'held' AND r->>'reason' ~ 'not yet on Aptos' FROM add_ufc_aptos_edition('0x4444444444444444444444444444444444444444444444444444444444444444', 1, 1, '{"edition_id": 702, "name": "N", "image": "ipfs://bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "animation_url": "ipfs://bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "attributes": [{"trait_type": "Tier", "value": "Epic"}, {"trait_type": "Athlete Name", "value": "Islam Makhachev"}, {"trait_type": "Opponent Name", "value": "Renato Moicano"}, {"trait_type": "Win Method", "value": "Submission"}, {"trait_type": "Series", "value": "3"}, {"trait_type": "Set", "value": "Base"}, {"trait_type": "Event", "value": "UFC 300"}, {"trait_type": "Edition Size", "value": "1"}]}') r), 'H: a Flow edition that may be migrating');
SELECT _assert((SELECT b.p = (SELECT count(*) FROM players) AND b.s = (SELECT count(*) FROM sets) AND b.e + 1 = (SELECT count(*) FROM editions)
                 AND b.k = (SELECT count(*) FROM ufc_aptos_collections) AND b.c = (SELECT count(*) FROM collection_series) FROM before b), 'H: a held collection leaves no row behind');

SELECT '✓ add_ufc_aptos_edition invariants pass' AS result;
ROLLBACK;
