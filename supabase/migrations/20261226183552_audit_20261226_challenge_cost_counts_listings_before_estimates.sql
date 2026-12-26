-- audit_20261226_challenge_cost_counts_listings_before_estimates
--
-- WHAT WAS WRONG (read on production and on Top Shot, 12-26 ~10:30 AM PT). A step's cheapest Moment was picked by
-- COALESCE(low_ask, fmv_usd), so an RPC ESTIMATE for a Moment nobody is selling could beat every real listing.
-- "Lock Up an Ultimate" showed $125.00 "at today's lowest asks": the estimate for 298:9698 (Skyline, LA Clippers, 1 of 1,
-- 0 listed). The cheapest NBA Ultimate for sale was $380 (211:8249, Bob Pettit). Found by the 12-25 launch read.
--
-- CHANGE: one more sort key, (low_ask IS NULL), first. A listed edition always ranks before an unlisted one; an estimate
-- is used only for what a step still needs once its listed editions run out, which is what the page already says
-- ("an RPC estimate where none is listed"). Three rankings plus the plan's `pick`. No signature, grant or output key changes.
--
-- BLAST RADIUS: 13 active quests read both ways the same minute: 12 identical, only "Lock Up an Ultimate" moves.
--
-- anon-exec: unchanged (get_active_challenges) — CREATE OR REPLACE of an existing fn, same signature; ACL preserved, has_function_privilege anon=false read 12-26.
-- anon-exec: unchanged (get_challenge_plan) — CREATE OR REPLACE of an existing fn, same signature; ACL preserved, has_function_privilege anon=false read 12-26.
-- anon-exec: unchanged (refresh_challenge_costs) — CREATE OR REPLACE of an existing fn, same signature; ACL preserved, has_function_privilege anon=false read 12-26.
--
-- REVERT: re-apply the three bodies from 20261224182353 (the two readers) and 20261224182518 (refresh_challenge_costs),
-- then SELECT public.refresh_challenge_costs();
SET LOCAL lock_timeout = '3s';

DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('public.get_active_challenges(text,uuid)', '0b1b7e02e0012d39cb875f884176da3e'),
    ('public.get_challenge_plan(text,uuid)', '75cb57177b524b81fa15fc3c3ad17929'),
    ('public.refresh_challenge_costs(uuid)', '9eafd9d77aee836c488b708a29c4b62d')
  ) v(fn, h) LOOP
    IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = r.fn::regprocedure) <> r.h THEN
      RAISE EXCEPTION '% changed since it was read; re-derive before replacing', r.fn;
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.get_active_challenges(p_wallet text DEFAULT NULL::text, p_collection_id uuid DEFAULT '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '25s'
AS $function$
WITH ch AS (SELECT * FROM public.challenges WHERE collection_id = p_collection_id AND status = 'active' AND (ends_at IS NULL OR ends_at > now())),
floor AS (
  SELECT be.external_id, MIN(NULLIF(be.low_ask,0)) AS low_ask
  FROM public.badge_editions be WHERE be.collection_id = p_collection_id GROUP BY be.external_id
),
slots AS (
  -- 2026-12-24: a slot can ask for several Moments ("lock 5"); it was priced and filled as one.
  SELECT cs.challenge_id, cs.slot_order, GREATEST(COALESCE(cs.target_count, 1), 1) AS target,
         COALESCE(cs.distinct_editions, false) AS distinct_editions
  FROM public.challenge_slots cs WHERE cs.challenge_id IN (SELECT id FROM ch)
),
held AS (
  SELECT o.edition_key, count(*) AS n FROM public.wallet_moments_cache o
  -- solana-lower: flow-only (Top Shot challenges; the address is also matched as typed)
  WHERE p_wallet IS NOT NULL AND o.collection_id = p_collection_id AND o.wallet_address IN (p_wallet, lower(p_wallet))
  GROUP BY o.edition_key
),
elig AS (
  SELECT cse.challenge_id, cse.slot_order, COALESCE(fl.low_ask, mv.fmv_usd) AS cost, COALESCE(h.n, 0) AS held_n,
         row_number() OVER (PARTITION BY cse.challenge_id, cse.slot_order, (h.n IS NULL)
                            ORDER BY (fl.low_ask IS NULL), COALESCE(fl.low_ask, mv.fmv_usd) ASC NULLS LAST, cse.external_id) AS rn
  FROM public.challenge_slot_editions cse
  JOIN ch ON ch.id = cse.challenge_id
  LEFT JOIN floor fl ON fl.external_id = cse.external_id
  LEFT JOIN public.mv_topshot_set_play_catalog mv ON mv.external_id = cse.external_id
  LEFT JOIN held h ON h.edition_key = cse.external_id
),
have AS (
  SELECT s.challenge_id, s.slot_order, s.target, count(e.rn) AS eligible,
         LEAST(s.target, COALESCE(CASE WHEN s.distinct_editions THEN count(*) FILTER (WHERE e.held_n > 0) ELSE sum(e.held_n) END, 0)) AS have_n
  FROM slots s LEFT JOIN elig e ON e.challenge_id = s.challenge_id AND e.slot_order = s.slot_order
  GROUP BY s.challenge_id, s.slot_order, s.target, s.distinct_editions
),
slot AS (
  -- cost of what the slot still needs: its cheapest editions not held, one Moment of each. Fewer priced editions
  -- than Moments needed = unknown, never a partial sum.
  SELECT hv.challenge_id, hv.slot_order, hv.target, hv.have_n, hv.eligible, (hv.have_n >= hv.target) AS owned,
         CASE WHEN count(e.cost) >= hv.target - hv.have_n THEN SUM(e.cost) END AS slot_cost
  FROM have hv LEFT JOIN elig e ON e.challenge_id = hv.challenge_id AND e.slot_order = hv.slot_order
       AND e.held_n = 0 AND e.rn <= hv.target - hv.have_n
  GROUP BY hv.challenge_id, hv.slot_order, hv.target, hv.have_n, hv.eligible
),
ranked AS (
  SELECT s.*, row_number() OVER (PARTITION BY s.challenge_id, s.owned ORDER BY s.slot_cost ASC NULLS LAST, s.slot_order) AS srn,
         count(*) FILTER (WHERE s.owned) OVER (PARTITION BY s.challenge_id) AS n_owned
  FROM slot s
),
totals AS (
  -- slots_needed: some quests list one step per set and ask for any one of them.
  SELECT s.challenge_id, count(*) AS total_slots, LEAST(COALESCE(MAX(c.slots_needed), count(*)), count(*)) AS need_slots,
         SUM(s.target) AS moments_required, SUM(s.have_n) AS moments_held
  FROM slot s JOIN ch c ON c.id = s.challenge_id GROUP BY s.challenge_id
),
agg AS (
  SELECT r.challenge_id,
    count(*) FILTER (WHERE r.eligible > 0) AS resolved_slots,
    LEAST(count(*) FILTER (WHERE r.owned), MAX(t.need_slots)) AS filled_slots,
    -- 2026-10-27: a needed slot with no price (or an unresolved slot) makes the cost unknown rather than a partial
    -- sum presented as the whole.
    CASE WHEN count(*) FILTER (WHERE NOT r.owned AND r.slot_cost IS NOT NULL)
              >= GREATEST(MAX(t.need_slots) - count(*) FILTER (WHERE r.owned), 0)
         THEN COALESCE(SUM(r.slot_cost) FILTER (WHERE NOT r.owned
                AND r.srn <= t.need_slots - r.n_owned), 0)::numeric(12,2) END AS cost_to_complete
  FROM ranked r JOIN totals t ON t.challenge_id = r.challenge_id GROUP BY r.challenge_id
)
SELECT jsonb_build_object(
  'wallet', p_wallet,
  -- false = RPC has no Moments on file for this wallet, which says nothing about what it holds
  'walletIndexed', CASE WHEN p_wallet IS NULL THEN NULL ELSE EXISTS (SELECT 1 FROM held) END,
  'generatedAt', now(), 'activeCount', (SELECT COUNT(*) FROM ch),
  'challenges', COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'challengeId', c.id, 'slug', c.slug, 'name', c.name, 'challengeType', c.challenge_type,
      'status', c.status, 'endsAt', c.ends_at, 'imageUrl', c.image_url, 'setName', c.set_name,
      'rewardKind', c.reward_kind, 'rewardLabel', c.reward_label,
      'rewardTiers', c.reward_tiers,
      'totalRewardAllocation', c.total_reward_allocation, 'completedCount', c.completed_count,
      'packsPerUser', CASE WHEN c.source = 'atlas_quest' THEN 1 ELSE ROUND(c.total_reward_allocation::numeric / NULLIF(c.completed_count, 0), 2) END,
      'totalRequired', COALESCE(t.need_slots, 0), 'totalSlots', COALESCE(t.total_slots, 0),
      'momentsRequired', CASE WHEN t.need_slots = t.total_slots THEN t.moments_required END,
      'momentsHeld', CASE WHEN t.need_slots = t.total_slots THEN t.moments_held END,
      'ownedCount', COALESCE(a.filled_slots, 0),
      'missingCount', COALESCE(t.need_slots,0) - COALESCE(a.filled_slots,0),
      'unresolvedSlots', COALESCE(t.total_slots,0) - COALESCE(a.resolved_slots,0),
      'completionPct', ROUND(100.0 * COALESCE(a.filled_slots,0)::numeric / NULLIF(t.need_slots,0), 1),
      'costToComplete', a.cost_to_complete, 'entryFloor', c.cached_entry_floor,
      'rewardValue', c.cached_reward_value,
      'netEv', CASE WHEN c.cached_reward_value IS NULL OR a.cost_to_complete IS NULL THEN NULL
                    ELSE ROUND(c.cached_reward_value * CASE WHEN c.source = 'atlas_quest' THEN 1 ELSE GREATEST(COALESCE(c.total_reward_allocation::numeric / NULLIF(c.completed_count,0), 1), 1) END - a.cost_to_complete, 2) END,
      'worthIt', CASE WHEN c.cached_reward_value IS NULL OR a.cost_to_complete IS NULL THEN NULL
                      ELSE (c.cached_reward_value * CASE WHEN c.source = 'atlas_quest' THEN 1 ELSE GREATEST(COALESCE(c.total_reward_allocation::numeric / NULLIF(c.completed_count,0), 1), 1) END - a.cost_to_complete) > 0 END)
      ORDER BY (c.cached_reward_value * CASE WHEN c.source = 'atlas_quest' THEN 1 ELSE GREATEST(COALESCE(c.total_reward_allocation::numeric / NULLIF(c.completed_count,0), 1), 1) END - a.cost_to_complete) DESC NULLS LAST, c.ends_at ASC NULLS LAST)
    FROM ch c LEFT JOIN totals t ON t.challenge_id = c.id
      LEFT JOIN agg a ON a.challenge_id = c.id), '[]'::jsonb)
)
$function$;

CREATE OR REPLACE FUNCTION public.get_challenge_plan(p_wallet text, p_challenge_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '25s'
AS $function$
WITH ch AS (SELECT * FROM public.challenges WHERE id = p_challenge_id AND (ends_at IS NULL OR ends_at > now())),
floor AS (
  SELECT be.external_id, MIN(NULLIF(be.low_ask,0)) AS low_ask,
         MAX(be.lock_rate_pct) AS lock_rate_pct, MAX(be.burn_rate_pct) AS burn_rate_pct
  FROM public.badge_editions be
  WHERE be.collection_id = (SELECT collection_id FROM ch)
  GROUP BY be.external_id
),
owned AS (
  SELECT wmc.edition_key, count(*) AS n, count(*) FILTER (WHERE wmc.is_locked) AS n_locked FROM public.wallet_moments_cache wmc
  -- solana-lower: flow-only (Top Shot challenges; the address is also matched as typed)
  WHERE wmc.wallet_address IN (p_wallet, lower(p_wallet)) AND wmc.collection_id = (SELECT collection_id FROM ch)
  GROUP BY wmc.edition_key
),
elig AS (
  SELECT cse.slot_order, cse.external_id, e.player_name, e.set_name, COALESCE(e.subedition_name, 'Standard') AS printing,
         e.tier::text AS tier, e.thumbnail_url,
         mv.fmv_usd, fl.low_ask, fl.lock_rate_pct, fl.burn_rate_pct,
         COALESCE(fl.low_ask, mv.fmv_usd) AS cost,
         (o.edition_key IS NOT NULL) AS owned, COALESCE(o.n, 0) AS held_n, COALESCE(o.n_locked, 0) AS locked_n,
         row_number() OVER (PARTITION BY cse.slot_order, (o.edition_key IS NULL)
                            ORDER BY (fl.low_ask IS NULL), COALESCE(fl.low_ask, mv.fmv_usd) ASC NULLS LAST, cse.external_id) AS rn
  FROM public.challenge_slot_editions cse
  LEFT JOIN public.editions e ON e.external_id = cse.external_id AND e.collection_id = (SELECT collection_id FROM ch)
  LEFT JOIN public.mv_topshot_set_play_catalog mv ON mv.external_id = cse.external_id
  LEFT JOIN floor fl ON fl.external_id = cse.external_id
  LEFT JOIN owned o ON o.edition_key = cse.external_id
  WHERE cse.challenge_id = p_challenge_id
),
sm AS (
  -- 2026-12-24: a slot can ask for several Moments ("lock 5"); it was priced and filled as one.
  SELECT slot_order, label, play_category, help_text, GREATEST(COALESCE(target_count, 1), 1) AS target,
         COALESCE(distinct_editions, false) AS distinct_editions
  FROM public.challenge_slots WHERE challenge_id = p_challenge_id
),
have AS (
  SELECT sm.slot_order, sm.label, sm.play_category, sm.help_text, sm.target, count(el.external_id) AS eligible_count,
         LEAST(sm.target, COALESCE(CASE WHEN sm.distinct_editions THEN count(*) FILTER (WHERE el.held_n > 0) ELSE sum(el.held_n) END, 0)) AS have_n,
         LEAST(sm.target, COALESCE(CASE WHEN sm.distinct_editions THEN count(*) FILTER (WHERE el.locked_n > 0) ELSE sum(el.locked_n) END, 0)) AS locked_n
  FROM sm LEFT JOIN elig el ON el.slot_order = sm.slot_order
  GROUP BY sm.slot_order, sm.label, sm.play_category, sm.help_text, sm.target, sm.distinct_editions
),
slot_state AS (
  -- cost of what the slot still needs: its cheapest editions not held, one Moment of each. Fewer priced editions
  -- than Moments needed = unknown, never a partial sum.
  SELECT hv.*, (hv.have_n >= hv.target) AS filled,
         CASE WHEN count(el.cost) >= hv.target - hv.have_n THEN SUM(el.cost) END AS slot_cost
  FROM have hv LEFT JOIN elig el ON el.slot_order = hv.slot_order AND NOT el.owned AND el.rn <= hv.target - hv.have_n
  GROUP BY hv.slot_order, hv.label, hv.play_category, hv.help_text, hv.target, hv.eligible_count, hv.have_n, hv.locked_n
),
ranked AS (
  SELECT ss.*, row_number() OVER (PARTITION BY ss.filled ORDER BY ss.slot_cost ASC NULLS LAST, ss.slot_order) AS srn,
         count(*) FILTER (WHERE ss.filled) OVER () AS n_filled
  FROM slot_state ss
),
need AS (
  -- slots_needed: some quests list one step per set and ask for any one of them.
  SELECT LEAST(COALESCE((SELECT slots_needed FROM ch), count(*)), count(*)) AS n FROM slot_state
),
pick AS (
  SELECT DISTINCT ON (el.slot_order) el.slot_order, el.external_id, el.player_name, el.set_name, el.printing, el.tier,
         el.thumbnail_url, el.fmv_usd, el.low_ask, el.lock_rate_pct, el.burn_rate_pct
  FROM elig el
  ORDER BY el.slot_order, (el.low_ask IS NULL), el.cost ASC NULLS LAST, el.external_id
),
agg AS (
  SELECT
    count(*) AS total_slots, MAX(need.n) AS need_slots,
    LEAST(count(*) FILTER (WHERE r.filled), MAX(need.n)) AS filled_slots,
    count(*) FILTER (WHERE r.eligible_count = 0) AS unresolved_slots,
    SUM(r.target) AS moments_required, SUM(r.have_n) AS moments_held, SUM(r.locked_n) AS moments_locked,
    -- 2026-10-27: an unresolved slot, or a needed slot with no price, makes the cost UNKNOWN (NULL) — never a
    -- partial sum that netEv / worthIt then read as the whole cost ("WORTH IT" on a cost missing slots).
    CASE WHEN count(*) FILTER (WHERE NOT r.filled AND r.slot_cost IS NOT NULL)
              >= GREATEST(MAX(need.n) - count(*) FILTER (WHERE r.filled), 0)
         THEN COALESCE(SUM(r.slot_cost) FILTER (WHERE NOT r.filled AND r.srn <= need.n - r.n_filled), 0)::numeric(12,2) END AS cost_to_complete
  FROM ranked r CROSS JOIN need
)
SELECT jsonb_build_object(
  'challengeId', ch.id, 'slug', ch.slug, 'name', ch.name, 'challengeType', ch.challenge_type,
  'description', ch.description, 'status', ch.status, 'startsAt', ch.starts_at, 'endsAt', ch.ends_at,
  'setName', ch.set_name, 'totalRewardAllocation', ch.total_reward_allocation, 'completedCount', ch.completed_count,
  'rewardKind', ch.reward_kind, 'rewardLabel', ch.reward_label, 'imageUrl', ch.image_url,
  'rewardTiers', ch.reward_tiers,
  'wallet', p_wallet,
  -- false = RPC has no Moments on file for this wallet, which says nothing about what it holds
  'walletIndexed', CASE WHEN COALESCE(p_wallet, '') = '' THEN NULL ELSE EXISTS (SELECT 1 FROM owned) END,
  'totalRequired', a.need_slots, 'totalSlots', a.total_slots, 'ownedCount', a.filled_slots,
  'momentsRequired', CASE WHEN a.need_slots = a.total_slots THEN a.moments_required END,
  'momentsHeld', CASE WHEN a.need_slots = a.total_slots THEN a.moments_held END,
  'momentsLocked', CASE WHEN a.need_slots = a.total_slots THEN a.moments_locked END,
  'missingCount', a.need_slots - a.filled_slots, 'unresolvedSlots', a.unresolved_slots,
  'completionPct', ROUND(100.0 * a.filled_slots::numeric / NULLIF(a.need_slots, 0), 1),
  'costToComplete', a.cost_to_complete, 'rewardValue', ch.cached_reward_value,
  'netEv', CASE WHEN ch.cached_reward_value IS NULL OR a.cost_to_complete IS NULL THEN NULL ELSE ROUND(ch.cached_reward_value * CASE WHEN ch.source = 'atlas_quest' THEN 1 ELSE GREATEST(COALESCE(ch.total_reward_allocation::numeric / NULLIF(ch.completed_count,0), 1), 1) END - a.cost_to_complete, 2) END,
  'worthIt', CASE WHEN ch.cached_reward_value IS NULL OR a.cost_to_complete IS NULL THEN NULL ELSE (ch.cached_reward_value * CASE WHEN ch.source = 'atlas_quest' THEN 1 ELSE GREATEST(COALESCE(ch.total_reward_allocation::numeric / NULLIF(ch.completed_count,0), 1), 1) END - a.cost_to_complete) > 0 END,
  'slots', COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'slotOrder', ss.slot_order, 'label', ss.label, 'playCategory', ss.play_category, 'helpText', ss.help_text,
      'targetCount', ss.target, 'haveCount', ss.have_n, 'lockedCount', ss.locked_n, 'slotCost', CASE WHEN NOT ss.filled THEN ss.slot_cost END,
      'filled', ss.filled, 'eligibleCount', ss.eligible_count,
      -- the cheapest editions that cover what is still needed (at most 12 listed; slotCost covers all of them)
      'picks', COALESCE((SELECT jsonb_agg(jsonb_build_object('externalId', x.external_id, 'playerName', x.player_name,
                 'setName', x.set_name, 'printing', x.printing, 'tier', x.tier, 'lowAsk', x.low_ask, 'fmvUsd', x.fmv_usd) ORDER BY x.rn)
               FROM elig x WHERE x.slot_order = ss.slot_order AND NOT x.owned AND x.rn <= LEAST(ss.target - ss.have_n, 12)), '[]'::jsonb),
      'pick', CASE WHEN p.external_id IS NULL THEN NULL ELSE jsonb_build_object(
        'externalId', p.external_id, 'playerName', p.player_name, 'setName', p.set_name, 'printing', p.printing, 'tier', p.tier,
        'thumbnailUrl', p.thumbnail_url, 'fmvUsd', p.fmv_usd, 'lowAsk', p.low_ask,
        'lockRatePct', p.lock_rate_pct, 'burnRatePct', p.burn_rate_pct,
        'editionUrl', '/nba-top-shot/edition/' || p.external_id) END)
      ORDER BY ss.filled ASC, ss.slot_cost ASC NULLS LAST, ss.slot_order)
    FROM slot_state ss LEFT JOIN pick p ON p.slot_order = ss.slot_order), '[]'::jsonb)
)
FROM ch CROSS JOIN agg a;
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
                              ORDER BY (fl.low_ask IS NULL), COALESCE(fl.low_ask, mv.fmv_usd) ASC NULLS LAST, cse.external_id) AS rn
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
