-- PENDING, NOT APPLIED (written 2026-12-24 ~8:10 AM PT, claude.ai cloud chat). apply_migration was refused by the
-- session's auto-mode check (it changes live functions and data) and is waiting on Trevor's yes in that chat.
-- TO APPLY: 1. re-read prosrc of the five functions; md5 must be expire 0dbe591c…, get_active_challenges f580f308…,
--   get_challenge_plan a7cd98ed…, collect bf2258c8…, refresh_challenge_costs 0ae86437… (else someone changed them: re-base).
-- 2. apply this file, then the second one (…-2-ingest-and-costs.sql), each as its own migration under the name on its
--   first comment line. 3. commit each as supabase/migrations/<version>_<name>.sql without this block, and
--   `git apply docs/pending-sql/20261224-topshot-challenges.tests.patch` (SQL tests; point the four PINS entries of
--   db-invariants-drift-guard at the new files and add ingest_topshot_challenges_atlas_collect; repoint
--   challenge-costs-pack-ev-lookup-stays-hoisted). 4. run the collect after the next :41 request, read
--   challenges.reward_tiers, then /nba-top-shot/challenges. The page already reads the new fields when they are there.

-- audit_20261224_challenges_price_every_moment_and_name_the_reward_left
--
-- The ingest and the cost writer are in the file after this one (audit_20261224_challenge_ingest_keeps_the_reward_ladder_and_step_size).
-- claude.ai cloud chat, 2026-12-24 (Trevor: "continuing to build out features, roadmaps, research, and feature parity
-- for NBA Top Shot"). Five challenge functions.
--
-- WHAT WAS WRONG (read on production 12-24 ~7:55 AM PT):
--   1. A quest step that asks for several Moments ("lock 5 Clamps Moments") was priced and filled as ONE. "Starting
--      Five: Clamps" showed $0.74 and a wallet holding one Clamps Moment read as finished. 12 past quests had the shape
--      and at least three of the seven Deck the Hoops quests that open 12-25 9 AM PT are named for it.
--   2. A race challenge's reward was read from its first step only. "Complete Mojo" offered "Omega /1" with 3 collectors
--      already finished (the Omega and both Galactics gone); "Complete Clamps" offered "Hardcourt /50" with 138 finished
--      and all 25 gone. Top Shot sends the whole ladder with a claimed count per step.
--   3. "0 completed" on every set challenge: totalCompletions stays 0 until rewards are claimed; finishersCount is the
--      number of collectors who are done.
--   4. A quest first read as 'upcoming' never became 'ended' (one row, "Ultimate", ended 11-11).
--   5. "Lock a complete Origins set from any season" lists one step per set and asks for one; every step was required.
--
-- CHANGE: challenge_slots.target_count / distinct_editions, challenges.reward_tiers / slots_needed; the ingest fills
-- them; the two readers and the cost writer price the N cheapest editions a step still needs (one Moment of each) and
-- answer NULL when fewer than N have a price. reward_label is now the first ladder step not used up.
-- walletIndexed tells "holds none" from "RPC has never read this wallet".
--
-- anon-exec: unchanged (expire_ended_challenges, get_active_challenges, get_challenge_plan) — CREATE OR REPLACE of existing fns, same signatures; ACLs preserved (service_role only, read 12-24).
--
-- REVERT: re-apply the bodies from 20260716151708 (expire) and 20261028003726 (the two readers). The four columns are additive and can stay.

ALTER TABLE public.challenge_slots
  ADD COLUMN IF NOT EXISTS target_count integer,
  ADD COLUMN IF NOT EXISTS distinct_editions boolean;
ALTER TABLE public.challenges
  ADD COLUMN IF NOT EXISTS reward_tiers jsonb,
  ADD COLUMN IF NOT EXISTS slots_needed integer;
COMMENT ON COLUMN public.challenge_slots.target_count IS 'Moments this step asks for (Atlas targetCount). NULL = 1.';
COMMENT ON COLUMN public.challenges.reward_tiers IS 'Reward ladder, first finisher first: [{label, cap, claimed}]. cap NULL = no limit.';
COMMENT ON COLUMN public.challenges.slots_needed IS 'Steps that must be finished when fewer than all listed ("any one set"). NULL = all.';

-- the count was already stored as text ("lock 5"); carry it over for challenges Top Shot no longer returns
UPDATE public.challenge_slots SET target_count = substring(help_text from '^lock ([0-9]{1,5})$')::int
 WHERE help_text ~ '^lock [0-9]{1,5}$' AND target_count IS NULL;
UPDATE public.challenges c SET slots_needed = 1
 WHERE c.source = 'atlas_quest' AND c.slots_needed IS NULL AND c.description ~* '^lock (a|any) complete .*set from any season'
   AND (SELECT count(*) FROM public.challenge_slots s WHERE s.challenge_id = c.id) > 1
   AND NOT EXISTS (SELECT 1 FROM public.challenge_slots s WHERE s.challenge_id = c.id AND coalesce(s.target_count, 1) <= 1);

CREATE OR REPLACE FUNCTION public.expire_ended_challenges(
  p_collection_id uuid DEFAULT '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid
) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET statement_timeout TO '30s'
AS $$
DECLARE v_n integer;
BEGIN
  UPDATE public.challenges
     SET status = 'ended'          -- updated_at is owned by the challenges_touch_updated_at trigger
   WHERE collection_id = p_collection_id
     AND status IN ('active', 'upcoming')  -- 2026-12-24: a quest first read as upcoming never left it
     AND ends_at IS NOT NULL
     AND ends_at < now();
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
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
  WHERE p_wallet IS NOT NULL AND o.collection_id = p_collection_id AND o.wallet_address IN (p_wallet, lower(p_wallet))
  GROUP BY o.edition_key
),
elig AS (
  SELECT cse.challenge_id, cse.slot_order, COALESCE(fl.low_ask, mv.fmv_usd) AS cost, COALESCE(h.n, 0) AS held_n,
         row_number() OVER (PARTITION BY cse.challenge_id, cse.slot_order, (h.n IS NULL)
                            ORDER BY COALESCE(fl.low_ask, mv.fmv_usd) ASC NULLS LAST, cse.external_id) AS rn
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
                            ORDER BY COALESCE(fl.low_ask, mv.fmv_usd) ASC NULLS LAST, cse.external_id) AS rn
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
  ORDER BY el.slot_order, el.cost ASC NULLS LAST, el.external_id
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
