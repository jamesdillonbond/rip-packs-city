-- PENDING, NOT APPLIED: second of two. Steps are at the top of 20261224-topshot-challenges-1-readers.sql.

-- audit_20261224_challenge_ingest_keeps_the_reward_ladder_and_step_size
--
-- Second half of audit_20261224_challenges_price_every_moment_and_name_the_reward_left (reasons and measurements there):
-- the ingest that fills reward_tiers / slots_needed / target_count / distinct_editions, and the daily cost writer that
-- prices every Moment a step asks for. Separate file because these two bodies carry the ingest's existing retire step
-- and the cost writer's existing temp table; neither is new.
--
-- anon-exec: unchanged (ingest_topshot_challenges_atlas_collect, refresh_challenge_costs) — CREATE OR REPLACE of existing fns, same signatures; ACLs preserved (service_role only, read 12-24).
--
-- REVERT: re-apply the bodies from 20261021023000 (collect) and 20260927153137 (costs).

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

CREATE OR REPLACE FUNCTION public.refresh_challenge_costs(p_collection_id uuid DEFAULT '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
SET statement_timeout TO '120s'
AS $function$
DECLARE v_n integer;
BEGIN
  WITH floor AS (
    SELECT be.external_id, MIN(NULLIF(be.low_ask,0)) AS low_ask
    FROM public.badge_editions be WHERE be.collection_id = p_collection_id
    GROUP BY be.external_id
  ),
  elig AS (
    SELECT cse.challenge_id, cse.slot_order, COALESCE(fl.low_ask, mv.fmv_usd) AS cost,
           row_number() OVER (PARTITION BY cse.challenge_id, cse.slot_order
                              ORDER BY COALESCE(fl.low_ask, mv.fmv_usd) ASC NULLS LAST, cse.external_id) AS rn
    FROM public.challenge_slot_editions cse
    LEFT JOIN floor fl ON fl.external_id = cse.external_id
    LEFT JOIN public.mv_topshot_set_play_catalog mv ON mv.external_id = cse.external_id
  ),
  slot_cost AS (
    -- 2026-12-24: a slot asking for N Moments costs its N cheapest editions, not one (NULL when fewer are priced)
    SELECT cs.challenge_id, cs.slot_order, MIN(e.cost) AS entry,
           CASE WHEN count(e.cost) >= GREATEST(COALESCE(cs.target_count, 1), 1) THEN SUM(e.cost) END AS cost
    FROM public.challenge_slots cs
    LEFT JOIN elig e ON e.challenge_id = cs.challenge_id AND e.slot_order = cs.slot_order
         AND e.rn <= GREATEST(COALESCE(cs.target_count, 1), 1)
    GROUP BY cs.challenge_id, cs.slot_order, cs.target_count
  ),
  ranked AS (
    SELECT sc.*, count(*) OVER (PARTITION BY sc.challenge_id) AS n_slots,
           row_number() OVER (PARTITION BY sc.challenge_id ORDER BY sc.cost ASC NULLS LAST, sc.slot_order) AS srn
    FROM slot_cost sc
  ),
  costs AS (
    -- the cheapest slots the challenge asks for; unknown (NULL) when too few of them have a price
    SELECT k.challenge_id, MIN(k.entry)::numeric(12,2) AS entry_floor,
           CASE WHEN count(k.cost) >= LEAST(COALESCE(MAX(ch.slots_needed), MAX(k.n_slots)), MAX(k.n_slots))
                THEN SUM(k.cost) FILTER (WHERE k.srn <= LEAST(COALESCE(ch.slots_needed, k.n_slots), k.n_slots))::numeric(12,2) END AS cost
    FROM ranked k JOIN public.challenges ch ON ch.id = k.challenge_id
    GROUP BY k.challenge_id
  )
  UPDATE public.challenges c SET
    cached_cost_to_complete = costs.cost, cached_entry_floor = costs.entry_floor, cost_refreshed_at = now()
  FROM costs WHERE c.id = costs.challenge_id;

  -- ⛔ HOISTED ON PURPOSE — DO NOT INLINE THIS BACK INTO THE COALESCE BELOW.
  -- pack_ev_latest is a DISTINCT ON view, so a correlated subquery against it
  -- re-materialises the entire view once per challenge row: 40,716 ms and
  -- 21,094,324 buffers for 31 rows, which is 99.7% of this function's cost and the
  -- reason jobid 87 hit the 120 s wall on 15% of its runs. Computed once here it is
  -- 1,220 ms / 681,430 buffers.
  DROP TABLE IF EXISTS _pack_ev;
  CREATE TEMP TABLE _pack_ev ON COMMIT DROP AS
  SELECT DISTINCT ON (pe.dist_id) pe.dist_id, pe.gross_ev
  FROM public.pack_ev_latest pe
  WHERE pe.collection_id = p_collection_id
  ORDER BY pe.dist_id, pe.snapshotted_at DESC;
  CREATE INDEX ON _pack_ev (dist_id);

  UPDATE public.challenges c SET cached_reward_value = (
    CASE
      WHEN c.reward_kind = 'pack' AND c.reward_pack_dist_id IS NOT NULL THEN COALESCE(
        (SELECT pv.gross_ev FROM _pack_ev pv WHERE pv.dist_id = c.reward_pack_dist_id),
        (SELECT round(percentile_cont(0.5) WITHIN GROUP (ORDER BY pp.sale_price)::numeric, 2)
         FROM public.pack_purchases pp
         WHERE pp.pack_dist_id = c.reward_pack_dist_id AND pp.event_kind = 'secondary_sale'
           AND pp.custom_id IS DISTINCT FROM 'nba'
           AND pp.sale_price > 0 AND pp.sealed_at > now() - interval '90 days'
         HAVING count(*) >= 3),
        (SELECT round(sum(fp.fmv_usd * dp.drop_weight) / NULLIF(sum(dp.drop_weight), 0), 2)
         FROM public.pack_drop_pool dp
         JOIN LATERAL (SELECT fs.fmv_usd FROM public.fmv_snapshots fs
                        WHERE fs.edition_id = dp.edition_id ORDER BY fs.computed_at DESC LIMIT 1) fp ON true
         WHERE dp.drop_weight > 0 AND dp.dist_id = c.reward_pack_dist_id AND fp.fmv_usd IS NOT NULL),
        (SELECT round(percentile_cont(0.5) WITHIN GROUP (ORDER BY pp.sale_price)::numeric, 2)
         FROM public.pack_purchases pp
         WHERE pp.pack_dist_id = c.reward_pack_dist_id AND pp.event_kind = 'secondary_sale'
           AND pp.custom_id IS DISTINCT FROM 'nba'
           AND pp.sale_price > 0 AND pp.sealed_at > now() - interval '90 days'
         HAVING count(*) >= 2))
      WHEN c.reward_kind = 'moment' AND c.reward_moment_external_id IS NOT NULL THEN (
        SELECT mv.fmv_usd FROM public.mv_topshot_set_play_catalog mv
        WHERE mv.external_id = c.reward_moment_external_id LIMIT 1)
      ELSE NULL END)
  WHERE c.collection_id = p_collection_id;

  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END $function$;
