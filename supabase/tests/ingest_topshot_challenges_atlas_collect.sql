-- DB invariant: public.ingest_topshot_challenges_atlas_collect() — reads Atlas QuestService/GetQuestStatus into
-- challenges + challenge_slots + challenge_slot_editions. Pinned 2026-12-24 because three things it dropped were
-- shown to collectors as facts: a race reward someone had already won ("Omega /1"), "0 completed" beside 138
-- finishers, and a five-Moment step priced as one. Payload shapes below are the live ones read 2026-12-24, trimmed.
--
-- The function DDL is a VERBATIM copy of the committed migration; __tests__/db-invariants-drift-guard.test.ts fails CI
-- if it drifts. Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE SCHEMA IF NOT EXISTS net;
CREATE TABLE net._http_response (id bigint, status_code int, content text, error_msg text, timed_out boolean);
CREATE TABLE topshot_challenge_ingest_requests (request_id bigint, requested_at timestamptz DEFAULT now(), collected_at timestamptz);
CREATE TABLE challenges (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), collection_id uuid, slug text, name text, challenge_type text, description text, reward_kind text, reward_pack_dist_id text, reward_label text, starts_at timestamptz, ends_at timestamptz, total_reward_allocation int, completed_count int, status text, source text, external_id text, image_url text, set_name text, metadata jsonb, reward_tiers jsonb, slots_needed int, UNIQUE (collection_id, slug));
CREATE TABLE challenge_slots (challenge_id uuid, slot_order int, label text, set_external_id text, series text, help_text text, target_count int, distinct_editions boolean, PRIMARY KEY (challenge_id, slot_order));
CREATE TABLE challenge_slot_editions (challenge_id uuid, slot_order int, external_id text, PRIMARY KEY (challenge_id, slot_order, external_id));
CREATE TABLE editions (external_id text, collection_id uuid, set_name text, series int, player_name text);
CREATE TABLE topshot_atlas_edition_map (atlas_edition_id text, external_id text);
CREATE TABLE _runs (pipeline text, ok boolean, extra jsonb);
CREATE FUNCTION public._norm_player(t text) RETURNS text LANGUAGE sql AS $f$ SELECT lower(t) $f$;
CREATE FUNCTION public.log_pipeline_run(p text, o boolean, e jsonb) RETURNS void LANGUAGE sql AS $f$ INSERT INTO _runs VALUES (p, o, e) $f$;
CREATE FUNCTION public.refresh_challenge_costs(uuid) RETURNS int LANGUAGE sql AS $f$ SELECT 0 $f$;
CREATE FUNCTION public.expire_ended_challenges(uuid) RETURNS int LANGUAGE sql AS $f$ SELECT 0 $f$;

-- >>> BEGIN verbatim ingest_topshot_challenges_atlas_collect (keep byte-identical to the migration) >>>
CREATE OR REPLACE FUNCTION public.ingest_topshot_challenges_atlas_collect()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
#variable_conflict use_column
DECLARE
  c_coll  constant uuid := '95f28a17-224a-4025-96ad-adf8a4c63bfd';
  v_req   record;
  v_resp  record;
  v_body  jsonb;
  q       jsonb;
  v_id    uuid;
  v_new   boolean;
  v_sid   text;
  v_status text;
  v_reward jsonb;
  v_tiers  jsonb;
  v_need   int;
  v_multi_reward int := 0;
  v_quests int := 0; v_upserted int := 0; v_inserted int := 0; v_skipped int := 0;
  v_slots int := 0; v_slot_eds int := 0; v_unresolved int := 0; v_unmapped int := 0;
  v_multi int := 0; v_kept_old int := 0; v_n int;
  v_extra jsonb;
  v_slot_js jsonb; v_ed_js jsonb;
  v_retired int := 0;
BEGIN
  SELECT * INTO v_req FROM public.topshot_challenge_ingest_requests
   WHERE collected_at IS NULL ORDER BY requested_at DESC LIMIT 1;
  IF NOT FOUND THEN
    PERFORM public.log_pipeline_run('ingest-topshot-challenges', false,
      jsonb_build_object('source','atlas_quest','error','no pending request — begin did not run'));
    RETURN jsonb_build_object('ok', false, 'error', 'no pending request');
  END IF;

  SELECT status_code, content, error_msg, timed_out INTO v_resp
    FROM net._http_response WHERE id = v_req.request_id;
  IF NOT FOUND THEN
    IF v_req.requested_at > now() - interval '10 minutes' THEN
      RETURN jsonb_build_object('ok', null, 'pending', v_req.request_id);   -- not answered yet; next tick
    END IF;
    UPDATE public.topshot_challenge_ingest_requests SET collected_at = now() WHERE request_id = v_req.request_id;
    PERFORM public.log_pipeline_run('ingest-topshot-challenges', false,
      jsonb_build_object('source','atlas_quest','error','no response after 10 min','request_id',v_req.request_id));
    RETURN jsonb_build_object('ok', false, 'error', 'no response');
  END IF;

  UPDATE public.topshot_challenge_ingest_requests SET collected_at = now() WHERE request_id = v_req.request_id;
  -- older never-collected requests are superseded by this one
  UPDATE public.topshot_challenge_ingest_requests SET collected_at = now()
   WHERE collected_at IS NULL AND requested_at < v_req.requested_at;

  IF v_resp.status_code IS DISTINCT FROM 200 THEN
    PERFORM public.log_pipeline_run('ingest-topshot-challenges', false, jsonb_build_object(
      'source','atlas_quest','request_id',v_req.request_id,
      'error', format('HTTP %s %s', coalesce(v_resp.status_code::text,'null'),
                      left(coalesce(v_resp.error_msg, v_resp.content, ''), 200))));
    RETURN jsonb_build_object('ok', false, 'status', v_resp.status_code);
  END IF;

  BEGIN
    v_body := v_resp.content::jsonb;
    IF jsonb_typeof(v_body->'quests') IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'payload has no quests array (keys: %)', (SELECT string_agg(k, ',') FROM jsonb_object_keys(v_body) k);
    END IF;

    FOR q IN SELECT x FROM jsonb_array_elements(v_body->'quests') x LOOP
      v_quests := v_quests + 1;
      IF coalesce(q->>'questId','') = '' OR coalesce(q->>'questName','') = ''
         OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(q->'actions') a WHERE a->>'actionType' = 'lock_nft') THEN
        v_skipped := v_skipped + 1;   -- not a lock-to-complete challenge; this tracker cannot price it
        CONTINUE;
      END IF;

      -- 2026-12-24: a race challenge nests its rewards (rewards[0] -> fallbackReward -> ...), each with a cap and a
      -- count already claimed. Reading rewards[0] alone advertised "Omega /1" after someone had won it. The ladder
      -- is kept whole, and the reward shown is the first step not yet used up: what finishing NOW earns.
      WITH RECURSIVE t(lvl, r) AS (
        SELECT 1, q->'rewards'->0 WHERE jsonb_typeof(q->'rewards'->0) = 'object'
        UNION ALL
        SELECT t.lvl + 1, t.r->'fallbackReward' FROM t
         WHERE t.lvl < 12 AND jsonb_typeof(t.r->'fallbackReward') = 'object')
      SELECT jsonb_agg(jsonb_build_object(
               'label', nullif(t.r->>'description', ''),
               'cap', CASE WHEN t.r->>'maxCompletions' ~ '^[0-9]+$' AND (t.r->>'maxCompletions')::int > 0 THEN (t.r->>'maxCompletions')::int END,
               'claimed', CASE WHEN t.r->>'completionsCount' ~ '^[0-9]+$' THEN (t.r->>'completionsCount')::int END) ORDER BY t.lvl),
             (array_agg(t.r ORDER BY t.lvl) FILTER (
               WHERE CASE WHEN t.r->>'maxCompletions' ~ '^[0-9]+$' AND (t.r->>'maxCompletions')::int > 0
                           AND t.r->>'completionsCount' ~ '^[0-9]+$'
                          THEN (t.r->>'completionsCount')::int < (t.r->>'maxCompletions')::int ELSE true END))[1]
        INTO v_tiers, v_reward FROM t;
      IF jsonb_array_length(coalesce(q->'rewards', '[]'::jsonb)) > 1 THEN v_multi_reward := v_multi_reward + 1; END IF;
      -- How many of the listed steps have to be finished. Top Shot's own count when it is lower than the list;
      -- else 1 for "lock a complete <X> set from any season", which lists one step per set and asks for one of them.
      SELECT count(*) INTO v_n FROM jsonb_array_elements(q->'actions') a WHERE a->>'actionType' = 'lock_nft';
      v_need := CASE
        WHEN q->>'totalActions' ~ '^[0-9]+$' AND (q->>'totalActions')::int BETWEEN 1 AND v_n - 1 THEN (q->>'totalActions')::int
        WHEN v_n > 1 AND q->>'description' ~* '^lock (a|any) complete .*set from any season'
             AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(q->'actions') a
                              WHERE a->>'actionType' = 'lock_nft' AND coalesce(nullif(a->>'targetCount','')::int, 1) <= 1) THEN 1 END;
      v_status := CASE
        WHEN (q->>'expiresAt') IS NOT NULL AND (q->>'expiresAt')::timestamptz < now() THEN 'ended'
        WHEN coalesce(nullif(q->>'startsAt',''), nullif(q->'questEvent'->>'startTime',''))::timestamptz > now() THEN 'upcoming'
        ELSE 'active' END;

      -- the set: metadata.set_id, else the editions carrying the link's set name in the link's series
      v_sid := nullif(q->'metadata'->>'set_id', '');
      IF v_sid IS NULL THEN
        SELECT split_part(e.external_id, ':', 1) INTO v_sid
          FROM jsonb_array_elements(q->'actions') a
          JOIN public.editions e
            ON e.collection_id = c_coll
           AND lower(e.set_name) = lower(replace(replace(replace(substring(a->>'link' from 'sets=([^&]+)'), '+', ' '), '%26', '&'), '%27', ''''))
           AND e.series::text = coalesce(substring(a->>'link' from 'series=([0-9]+)'), e.series::text)
         GROUP BY 1 ORDER BY count(*) DESC LIMIT 1;
      END IF;

      SELECT NOT EXISTS (SELECT 1 FROM public.challenges c WHERE c.collection_id = c_coll AND c.slug = 'tsq-' || (q->>'questId'))
        INTO v_new;

      INSERT INTO public.challenges AS c (
        collection_id, slug, name, challenge_type, description, reward_kind, reward_pack_dist_id,
        reward_label, starts_at, ends_at, total_reward_allocation, completed_count, status, source,
        external_id, image_url, set_name, metadata, reward_tiers, slots_needed)
      VALUES (
        c_coll, 'tsq-' || (q->>'questId'), q->>'questName', 'set_locking', nullif(q->>'description',''),
        CASE WHEN v_reward->>'rewardType' = 'pack' THEN 'pack' WHEN v_tiers IS NULL THEN NULL ELSE 'other' END,
        CASE WHEN v_reward->>'rewardType' = 'pack' THEN nullif(v_reward->>'rewardItemId','') END,
        CASE WHEN v_tiers IS NOT NULL AND v_reward IS NULL THEN 'Every reward claimed' ELSE nullif(v_reward->>'description','') END,
        coalesce(nullif(q->>'startsAt',''), nullif(q->'questEvent'->>'startTime',''))::timestamptz, (q->>'expiresAt')::timestamptz,
        nullif(q->>'maxCompletions','')::int,
        greatest(nullif(q->>'totalCompletions','')::int, nullif(q->>'finishersCount','')::int),
        v_status, 'atlas_quest', q->>'questId', nullif(q->'metadata'->>'image_url',''),
        (SELECT e.set_name FROM public.editions e WHERE e.collection_id = c_coll
            AND split_part(e.external_id, ':', 1) = v_sid LIMIT 1),
        jsonb_build_object('atlas_quest_event_id', q->>'questEventId', 'cadence', q->>'cadence',
                           'quest_type', q->>'questType', 'tags', q->'tags', 'set_id', v_sid,
                           'max_completions_per_user', q->>'maxCompletionsPerUser',
                           'ingested_from', 'atlas.v1.QuestService/GetQuestStatus'),
        v_tiers, v_need)
      ON CONFLICT (collection_id, slug) DO UPDATE SET
        name = EXCLUDED.name,
        description = coalesce(EXCLUDED.description, c.description),
        reward_kind = coalesce(EXCLUDED.reward_kind, c.reward_kind),
        reward_pack_dist_id = coalesce(EXCLUDED.reward_pack_dist_id, c.reward_pack_dist_id),
        reward_label = coalesce(EXCLUDED.reward_label, c.reward_label),
        starts_at = EXCLUDED.starts_at,
        ends_at = EXCLUDED.ends_at,
        total_reward_allocation = EXCLUDED.total_reward_allocation,
        completed_count = EXCLUDED.completed_count,
        status = EXCLUDED.status,
        source = 'atlas_quest',
        external_id = EXCLUDED.external_id,
        image_url = coalesce(EXCLUDED.image_url, c.image_url),
        set_name = coalesce(EXCLUDED.set_name, c.set_name),
        reward_tiers = EXCLUDED.reward_tiers,
        slots_needed = EXCLUDED.slots_needed,
        metadata = coalesce(c.metadata, '{}'::jsonb) || EXCLUDED.metadata
      RETURNING c.id INTO v_id;
      v_upserted := v_upserted + 1;
      IF v_new THEN v_inserted := v_inserted + 1; END IF;

      -- resolve this quest's slots in full before writing anything (no half-read is written)
      SELECT coalesce(jsonb_agg(jsonb_build_object(
               'slot_order', x.ord::int,
               'label', regexp_replace(x.act->>'actionName', '^Lock ', ''),
               'target', nullif(x.act->>'targetCount','')::int,
               'distinct', coalesce(x.act->>'requireDistinctEditions', '') = 'true',
               'atlas_ids', substring(x.act->>'link' from 'editions=([0-9,]+)'))), '[]'::jsonb)
        INTO v_slot_js
        FROM jsonb_array_elements(q->'actions') WITH ORDINALITY x(act, ord)
       WHERE x.act->>'actionType' = 'lock_nft';

      WITH s AS (SELECT * FROM jsonb_to_recordset(v_slot_js) AS t(slot_order int, label text, target int, atlas_ids text)),
      ed AS (
        SELECT s.slot_order, m.external_id
          FROM s CROSS JOIN LATERAL unnest(string_to_array(s.atlas_ids, ',')) aid
          JOIN public.topshot_atlas_edition_map m ON m.atlas_edition_id = aid
         WHERE s.atlas_ids IS NOT NULL
        UNION
        SELECT s.slot_order, e.external_id
          FROM s JOIN public.editions e
            ON e.collection_id = c_coll
           AND split_part(e.external_id, ':', 1) = v_sid
           AND public._norm_player(e.player_name) = public._norm_player(s.label)
         WHERE s.atlas_ids IS NULL AND v_sid IS NOT NULL)
      SELECT coalesce(jsonb_agg(jsonb_build_object('slot_order', slot_order, 'external_id', external_id)), '[]'::jsonb)
        INTO v_ed_js FROM ed;

      SELECT count(*) INTO v_n
        FROM jsonb_to_recordset(v_slot_js) AS s(slot_order int, atlas_ids text)
       CROSS JOIN LATERAL unnest(string_to_array(s.atlas_ids, ',')) aid
       WHERE s.atlas_ids IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM public.topshot_atlas_edition_map m WHERE m.atlas_edition_id = aid);
      v_unmapped := v_unmapped + v_n;
      v_multi := v_multi + (SELECT count(*) FROM jsonb_to_recordset(v_slot_js) AS s(target int) WHERE coalesce(s.target, 1) > 1);
      v_unresolved := v_unresolved + (
        SELECT count(*) FROM jsonb_to_recordset(v_slot_js) AS s(slot_order int)
         WHERE NOT EXISTS (SELECT 1 FROM jsonb_to_recordset(v_ed_js) AS d(slot_order int) WHERE d.slot_order = s.slot_order));

      IF jsonb_array_length(v_ed_js) = 0
         AND EXISTS (SELECT 1 FROM public.challenge_slot_editions WHERE challenge_id = v_id) THEN
        v_kept_old := v_kept_old + 1;   -- resolved to nothing this run: keep the last good slot list
        CONTINUE;
      END IF;

      INSERT INTO public.challenge_slots AS cs (challenge_id, slot_order, label, set_external_id, series, help_text, target_count, distinct_editions)
      SELECT v_id, s.slot_order, s.label, v_sid, NULL,
             CASE WHEN coalesce(s.target, 1) > 1 THEN format('lock %s', s.target) END,
             greatest(coalesce(s.target, 1), 1), coalesce(s."distinct", false)
        FROM jsonb_to_recordset(v_slot_js) AS s(slot_order int, label text, target int, "distinct" boolean)
      ON CONFLICT (challenge_id, slot_order) DO UPDATE SET
        label = EXCLUDED.label, set_external_id = EXCLUDED.set_external_id, help_text = EXCLUDED.help_text,
        target_count = EXCLUDED.target_count, distinct_editions = EXCLUDED.distinct_editions;
      GET DIAGNOSTICS v_n = ROW_COUNT; v_slots := v_slots + v_n;

      INSERT INTO public.challenge_slot_editions (challenge_id, slot_order, external_id)
      SELECT v_id, d.slot_order, d.external_id
        FROM jsonb_to_recordset(v_ed_js) AS d(slot_order int, external_id text)
      ON CONFLICT DO NOTHING;
      GET DIAGNOSTICS v_n = ROW_COUNT; v_slot_eds := v_slot_eds + v_n;

      -- only now retire what this run did not write — and only inside a slot that resolved to at least
      -- one edition THIS run (a slot that resolved to nothing keeps its last good list, the per-slot form
      -- of the kept_previous_slot_list rule above; it is still counted in unresolved_slots)
      DELETE FROM public.challenge_slot_editions cse
       WHERE cse.challenge_id = v_id
         AND EXISTS (SELECT 1 FROM jsonb_to_recordset(v_ed_js) AS r(slot_order int) WHERE r.slot_order = cse.slot_order)
         AND NOT EXISTS (SELECT 1 FROM jsonb_to_recordset(v_ed_js) AS d(slot_order int, external_id text)
                          WHERE d.slot_order = cse.slot_order AND d.external_id = cse.external_id);
      GET DIAGNOSTICS v_n = ROW_COUNT; v_retired := v_retired + v_n;
      DELETE FROM public.challenge_slots cs
       WHERE cs.challenge_id = v_id
         AND NOT EXISTS (SELECT 1 FROM jsonb_to_recordset(v_slot_js) AS s(slot_order int) WHERE s.slot_order = cs.slot_order);
      GET DIAGNOSTICS v_n = ROW_COUNT; v_retired := v_retired + v_n;
    END LOOP;

    IF v_inserted > 0 OR v_slot_eds > 0 OR v_retired > 0 THEN   -- a retired edition can move a slot's cheapest pick
      PERFORM public.refresh_challenge_costs(c_coll);
    END IF;
    PERFORM public.expire_ended_challenges(c_coll);

    v_extra := jsonb_build_object(
      'source', 'atlas_quest', 'request_id', v_req.request_id,
      'fetched', v_quests, 'upserted', v_upserted, 'skipped', v_skipped,
      'challenges_inserted', v_inserted, 'slots_written', v_slots, 'slot_editions_inserted', v_slot_eds,
      'unresolved_slots', v_unresolved, 'unmapped_atlas_edition_refs', v_unmapped,
      'multi_target_slots', v_multi, 'multi_reward_quests', v_multi_reward, 'kept_previous_slot_list', v_kept_old,
      'stale_rows_retired', v_retired,
      'costs_refreshed', (v_inserted > 0 OR v_slot_eds > 0 OR v_retired > 0));
    PERFORM public.log_pipeline_run('ingest-topshot-challenges', true, v_extra);
    RETURN v_extra || jsonb_build_object('ok', true);
  EXCEPTION WHEN query_canceled OR OTHERS THEN
    PERFORM public.log_pipeline_run('ingest-topshot-challenges', false, jsonb_build_object(
      'source','atlas_quest','request_id',v_req.request_id,'error', left(SQLERRM, 300), 'sqlstate', SQLSTATE));
    RETURN jsonb_build_object('ok', false, 'error', SQLERRM);
  END;
END
$function$;
-- <<< END verbatim ingest_topshot_challenges_atlas_collect <<<

INSERT INTO topshot_atlas_edition_map VALUES ('1','a'),('2','b'),('3','c');
CREATE FUNCTION pg_temp.act(n text, t int, ids text, d boolean DEFAULT false) RETURNS jsonb LANGUAGE sql AS $f$
  SELECT jsonb_build_object('actionName', n, 'actionType', 'lock_nft', 'targetCount', t::text, 'requireDistinctEditions', d,
                            'link', '/search?editions=' || ids || '&sort=price') $f$;
CREATE FUNCTION pg_temp.feed(rid bigint, quests jsonb) RETURNS jsonb LANGUAGE plpgsql AS $f$
BEGIN
  INSERT INTO net._http_response VALUES (rid, 200, jsonb_build_object('quests', quests)::text, NULL, false);
  INSERT INTO topshot_challenge_ingest_requests (request_id) VALUES (rid);
  RETURN ingest_topshot_challenges_atlas_collect();
END $f$;
CREATE FUNCTION pg_temp.race(c1 int, c2 int, fin int) RETURNS jsonb LANGUAGE sql AS $f$
  SELECT jsonb_build_object('questId','mojo','questName','Complete Mojo','description','Lock one of each Mojo Moment.',
    'startsAt',NULL,'expiresAt',(now()+interval '5 days'),'totalActions','2','totalCompletions','0','finishersCount',fin::text,
    'questEvent', jsonb_build_object('startTime', now()-interval '1 day'),
    'rewards', jsonb_build_array(jsonb_build_object('rewardType','none','description','Omega /1','maxCompletions','1','completionsCount',c1::text,
      'fallbackReward', jsonb_build_object('rewardType','none','description','Galactic /5','maxCompletions','2','completionsCount',c2::text,
        'fallbackReward', jsonb_build_object('rewardType','none','description','Standard or a remaining Galactic')))),
    'actions', jsonb_build_array(pg_temp.act('Ausar Thompson',1,'1'), pg_temp.act('Cade Cunningham',1,'2'))) $f$;

-- 1. nobody has finished: the first step is what a finisher gets
SELECT _assert_eq(pg_temp.feed(1, jsonb_build_array(pg_temp.race(0,0,0)))->>'ok', 'true', 'ingest ok');
SELECT _assert_eq((SELECT reward_label FROM challenges WHERE slug='tsq-mojo'), 'Omega /1', 'unclaimed: the first reward');
-- 2. one finished: the Omega is gone
SELECT pg_temp.feed(2, jsonb_build_array(pg_temp.race(1,0,1)));
SELECT _assert_eq((SELECT reward_label FROM challenges WHERE slug='tsq-mojo'), 'Galactic /5', 'the Omega is claimed: the next reward');
-- 3. three finished (the live state 12-24): only the last step is left
SELECT pg_temp.feed(3, jsonb_build_array(pg_temp.race(1,2,3)));
SELECT _assert_eq((SELECT reward_label FROM challenges WHERE slug='tsq-mojo'), 'Standard or a remaining Galactic', 'never a reward someone already won');
SELECT _assert_eq((SELECT completed_count::text FROM challenges WHERE slug='tsq-mojo'), '3', 'finishersCount is the number done (totalCompletions stays 0)');
SELECT _assert_eq((SELECT jsonb_array_length(reward_tiers)::text FROM challenges WHERE slug='tsq-mojo'), '3', 'the whole ladder is kept');
SELECT _assert_eq((SELECT reward_tiers->1->>'cap' FROM challenges WHERE slug='tsq-mojo'), '2', 'with each cap');
SELECT _assert_eq((SELECT reward_tiers->2->>'cap' FROM challenges WHERE slug='tsq-mojo'), NULL, 'and no cap where there is none');
SELECT _assert_eq((SELECT slots_needed::text FROM challenges WHERE slug='tsq-mojo'), NULL, 'every step needed');
SELECT _assert_eq((SELECT status FROM challenges WHERE slug='tsq-mojo'), 'active', 'its event has started');
SELECT _assert_eq((SELECT (starts_at IS NOT NULL)::text FROM challenges WHERE slug='tsq-mojo'), 'true', 'the start time comes from the event when the quest has none');

-- 4. a single capped reward used up; a five-Moment step; an any-one-set quest; a quest whose event is still ahead
SELECT pg_temp.feed(4, jsonb_build_array(
  jsonb_build_object('questId','five','questName','Starting Five: Clamps','description','Lock 5 Clamps Moments from any season to earn it.','expiresAt',now()+interval '1 day',
    'rewards', jsonb_build_array(jsonb_build_object('rewardType','pack','rewardItemId','77','description','Pack','maxCompletions','10','completionsCount','10')),
    'totalActions','1','actions', jsonb_build_array(pg_temp.act('5 Clamps Moments',5,'1,2,3',true))),
  jsonb_build_object('questId','any','questName','Origins Set Holder','description','Lock a complete Origins set from any season to earn priority access.','expiresAt',now()+interval '1 day',
    'rewards','[]'::jsonb,'totalActions','2','actions', jsonb_build_array(pg_temp.act('Origins (Series 2025-26)',30,'1,2'), pg_temp.act('Origins (Series 2026-27)',30,'3'))),
  jsonb_build_object('questId','some','questName','Two of three','description','x','expiresAt',now()+interval '1 day',
    'questEvent', jsonb_build_object('startTime', now()+interval '3 hours'),
    'totalActions','2','actions', jsonb_build_array(pg_temp.act('A',1,'1'), pg_temp.act('B',1,'2'), pg_temp.act('C',1,'3')))));
SELECT _assert_eq((SELECT target_count::text FROM challenge_slots s JOIN challenges c ON c.id=s.challenge_id WHERE c.slug='tsq-five'), '5', 'the step asks for five');
SELECT _assert_eq((SELECT distinct_editions::text FROM challenge_slots s JOIN challenges c ON c.id=s.challenge_id WHERE c.slug='tsq-five'), 'true', 'different ones');
SELECT _assert_eq((SELECT slots_needed::text FROM challenges WHERE slug='tsq-five'), NULL, 'one step, all needed (its text also says "any season")');
SELECT _assert_eq((SELECT reward_label FROM challenges WHERE slug='tsq-five'), 'Every reward claimed', 'a used-up reward is not offered');
SELECT _assert_eq((SELECT reward_kind FROM challenges WHERE slug='tsq-five'), 'other', 'nor valued as a pack');
SELECT _assert_eq((SELECT slots_needed::text FROM challenges WHERE slug='tsq-any'), '1', 'any one complete set finishes it');
SELECT _assert_eq((SELECT slots_needed::text FROM challenges WHERE slug='tsq-some'), '2', 'Top Shot''s own count when it is lower than the list');
SELECT _assert_eq((SELECT status FROM challenges WHERE slug='tsq-some'), 'upcoming', 'an event still ahead is upcoming');
SELECT _assert_eq((SELECT count(*)::text FROM _runs WHERE ok), '4', 'four ok runs logged');

SELECT '✓ ingest_topshot_challenges_atlas_collect invariants pass' AS result;
ROLLBACK;
