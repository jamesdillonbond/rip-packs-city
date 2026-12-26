-- DB invariant: public.get_challenge_plan(text,uuid) -- the per-challenge
-- DRILL-DOWN behind /topshot/challenge-plan. For a wallet + challenge it resolves
-- each slot: eligible editions + costs (badge floor low_ask / catalog fmv),
-- whether the wallet fills the slot, the cheapest-eligible 'pick' (the BUY
-- RECOMMENDATION with an /edition/ deep link), cost-to-complete over UNFILLED
-- slots, completion %, and the packs-per-user netEv/worthIt verdict. Pinned: the
-- non-expired gate, per-slot filled/eligibleCount, the cheapest-unowned cost, the
-- pick = cheapest eligible (even when the slot is already filled), an UNRESOLVED
-- slot (0 eligible -> null pick, counted, NULL cost ignored in the sum), the
-- filled/cheapest slot ORDER, and the totals/netEv math.
--
-- The function DDL below is a VERBATIM copy of the committed migration
-- (supabase/migrations/20261028003726_audit_20261027_challenge_worth_it_never_on_a_partial_cost.sql;
-- re-pinned 2026-10-20 from 20260822 — the one-pack-per-completion arm for source='atlas_quest');
-- __tests__/db-invariants-drift-guard.test.ts fails CI if this copy drifts, and the
-- md5 of pg_get_functiondef was confirmed byte-identical to LIVE prod on 2026-08-01
-- (73cfdc158434860d1827db469e815699).
--
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE TABLE challenges (id uuid, collection_id uuid, ends_at timestamptz, slug text, name text, challenge_type text, description text, status text, starts_at timestamptz, set_name text, total_reward_allocation int, completed_count int, reward_kind text, reward_label text, image_url text, cached_reward_value numeric, source text, reward_tiers jsonb, slots_needed int);
CREATE TABLE badge_editions (external_id text, collection_id uuid, low_ask numeric, lock_rate_pct numeric, burn_rate_pct numeric);
CREATE TABLE wallet_moments_cache (wallet_address text, collection_id uuid, edition_key text, is_locked boolean);
CREATE TABLE challenge_slot_editions (challenge_id uuid, slot_order int, external_id text);
CREATE TABLE editions (external_id text, collection_id uuid, player_name text, tier text, thumbnail_url text, set_name text, subedition_name text);
CREATE TABLE mv_topshot_set_play_catalog (external_id text, fmv_usd numeric);
CREATE TABLE challenge_slots (challenge_id uuid, slot_order int, label text, play_category text, help_text text, target_count int, distinct_editions boolean);

-- >>> BEGIN verbatim get_challenge_plan (keep byte-identical to the migration) >>>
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
-- <<< END verbatim get_challenge_plan <<<

-- CH1 non-expired: reward 100, alloc 10/completed 5 -> packsPerUser 2. 3 slots.
--   slot1: ekA1 (floor 50) + ekA2 (floor 30) eligible; wallet owns ekA1 -> filled.
--          cheapest-unowned = ekA2 (30); pick = ekA2 (cheapest of both).
--   slot2: ekB (floor 40) eligible, not owned -> filled=false, cost 40.
--   slot3: NO editions -> eligible_count 0 -> UNRESOLVED, pick null, NULL cost.
INSERT INTO challenges (id, collection_id, ends_at, slug, name, challenge_type, total_reward_allocation, completed_count, cached_reward_value) VALUES
  ('00000000-0000-0000-0000-0000000c0001','00000000-0000-0000-0000-00000000cccc', now()+interval '10 days','ch1','Challenge 1','set', 10, 5, 100);
INSERT INTO challenge_slots (challenge_id, slot_order, label) VALUES ('00000000-0000-0000-0000-0000000c0001',1,'Slot 1'),('00000000-0000-0000-0000-0000000c0001',2,'Slot 2'),('00000000-0000-0000-0000-0000000c0001',3,'Slot 3');
INSERT INTO challenge_slot_editions (challenge_id, slot_order, external_id) VALUES ('00000000-0000-0000-0000-0000000c0001',1,'ekA1'),('00000000-0000-0000-0000-0000000c0001',1,'ekA2'),('00000000-0000-0000-0000-0000000c0001',2,'ekB');
INSERT INTO editions (external_id, collection_id, player_name, tier, thumbnail_url) VALUES
  ('ekA1','00000000-0000-0000-0000-00000000cccc','PlayerA1','RARE','tA1'),('ekA2','00000000-0000-0000-0000-00000000cccc','PlayerA2','COMMON','tA2'),('ekB','00000000-0000-0000-0000-00000000cccc','PlayerB','RARE','tB');
INSERT INTO badge_editions (external_id, collection_id, low_ask, lock_rate_pct, burn_rate_pct) VALUES
  ('ekA1','00000000-0000-0000-0000-00000000cccc',50,10,5),('ekA2','00000000-0000-0000-0000-00000000cccc',30,20,8),('ekB','00000000-0000-0000-0000-00000000cccc',40,15,6);
INSERT INTO mv_topshot_set_play_catalog (external_id, fmv_usd) VALUES ('ekA1',45),('ekA2',35),('ekB',45);
INSERT INTO wallet_moments_cache (wallet_address, collection_id, edition_key) VALUES ('0xWALLET00000001','00000000-0000-0000-0000-00000000cccc','ekA1');

-- Top-level totals.
SELECT _assert_eq((get_challenge_plan('0xWALLET00000001','00000000-0000-0000-0000-0000000c0001')->>'totalRequired'), '3', 'totalRequired = challenge_slots count');
SELECT _assert_eq((get_challenge_plan('0xWALLET00000001','00000000-0000-0000-0000-0000000c0001')->>'ownedCount'), '1', 'owns 1 slot (slot1 via ekA1)');
SELECT _assert_eq((get_challenge_plan('0xWALLET00000001','00000000-0000-0000-0000-0000000c0001')->>'missingCount'), '2', 'missing 2 slots');
SELECT _assert_eq((get_challenge_plan('0xWALLET00000001','00000000-0000-0000-0000-0000000c0001')->>'unresolvedSlots'), '1', 'slot3 has 0 eligible -> 1 unresolved');
SELECT _assert_eq((get_challenge_plan('0xWALLET00000001','00000000-0000-0000-0000-0000000c0001')->>'completionPct'), '33.3', '1 of 3 filled');
-- INVERTED 2026-10-27: these pinned the defect — "slot3 NULL ignored" summed only the resolved slots, so netEv /
-- worthIt read a partial cost as the whole ("WORTH IT" on a cost missing slots). With an unresolved slot the cost,
-- netEv and worthIt are now UNKNOWN. (The fully-resolved netEv-160 control lives in get_active_challenges.sql.)
SELECT _assert_eq((get_challenge_plan('0xWALLET00000001','00000000-0000-0000-0000-0000000c0001')->>'costToComplete'), NULL, 'an unresolved slot makes cost-to-complete unknown, never the partial 40');
SELECT _assert_eq((get_challenge_plan('0xWALLET00000001','00000000-0000-0000-0000-0000000c0001')->>'netEv'), NULL, 'netEv is unknown on a partial cost');
SELECT _assert_eq((get_challenge_plan('0xWALLET00000001','00000000-0000-0000-0000-0000000c0001')->>'worthIt'), NULL, 'no WORTH IT verdict on a partial cost');

-- ── WALLET MATCHING IS EXACT-OR-LOWERCASE, same rewrite as get_active_challenges ──
-- Re-pinned 2026-08-22. This function drifted in the SAME pass as its sibling: the
-- `owned` CTE moved from `lower(wmc.wallet_address) = lower(p_wallet)` to
-- `wmc.wallet_address IN (p_wallet, lower(p_wallet))`, which is sargable (a lower()
-- on the column cannot use an index) but NARROWER — a stored address whose case
-- differs from both the argument and its lowercase form no longer matches, so its
-- slots read as unowned and costToComplete reads as full price.
-- (The other -57 chars are a dropped comment on the `pick` CTE, not logic.)
--
-- ⚠ MEASURED 2026-08-22 and currently harmless: 384 mixed-case wallets in
-- wallet_moments_cache, none with a lowercase duplicate; 436 wallets own a challenge
-- slot edition all-time; the two sets are DISJOINT. See known-issues #24 — the first
-- reading of this looked like a live defect and was refuted by a positive control.
SELECT _assert_eq((get_challenge_plan('0xwallet00000001','00000000-0000-0000-0000-0000000c0001')->>'ownedCount'), '0',
  'a differently-cased form of the SAME stored wallet does NOT match — ownership is
   exact-or-lowercase, not case-insensitive');
-- Re-pinned 2026-10-27: CH1 has an unresolved slot, so its cost is now UNKNOWN; the miss is read on missingCount.
SELECT _assert_eq((get_challenge_plan('0xwallet00000001','00000000-0000-0000-0000-0000000c0001')->>'missingCount'), '3',
  'and the miss shows up in what is still NEEDED: every slot reads unowned (3 missing rather than 2)');
SELECT _assert_eq((get_challenge_plan('0xWALLET00000001','00000000-0000-0000-0000-0000000c0001')->>'ownedCount'), '1',
  'while the exact stored form still matches — the control that keeps the two cases
   above from passing for the wrong reason');

-- Slots array + per-slot picks (look up by slotOrder, not position).
SELECT _assert_eq(jsonb_array_length(get_challenge_plan('0xWALLET00000001','00000000-0000-0000-0000-0000000c0001')->'slots')::text, '3', '3 slot objects');
-- slot1 FILLED, eligibleCount 2, pick = cheapest eligible (ekA2, $30) even though slot is filled.
SELECT _assert_eq((SELECT e->>'filled' FROM jsonb_array_elements(get_challenge_plan('0xWALLET00000001','00000000-0000-0000-0000-0000000c0001')->'slots') e WHERE (e->>'slotOrder')::int=1), 'true', 'slot1 filled');
SELECT _assert_eq((SELECT e->>'eligibleCount' FROM jsonb_array_elements(get_challenge_plan('0xWALLET00000001','00000000-0000-0000-0000-0000000c0001')->'slots') e WHERE (e->>'slotOrder')::int=1), '2', 'slot1 has 2 eligible');
SELECT _assert_eq((SELECT e->'pick'->>'externalId' FROM jsonb_array_elements(get_challenge_plan('0xWALLET00000001','00000000-0000-0000-0000-0000000c0001')->'slots') e WHERE (e->>'slotOrder')::int=1), 'ekA2', 'slot1 pick = the cheapest eligible (ekA2 $30)');
SELECT _assert_eq((SELECT e->'pick'->>'editionUrl' FROM jsonb_array_elements(get_challenge_plan('0xWALLET00000001','00000000-0000-0000-0000-0000000c0001')->'slots') e WHERE (e->>'slotOrder')::int=1), '/nba-top-shot/edition/ekA2', 'pick carries the /edition/ deep link');
-- slot2 UNFILLED, pick = ekB.
SELECT _assert_eq((SELECT e->>'filled' FROM jsonb_array_elements(get_challenge_plan('0xWALLET00000001','00000000-0000-0000-0000-0000000c0001')->'slots') e WHERE (e->>'slotOrder')::int=2), 'false', 'slot2 unfilled');
SELECT _assert_eq((SELECT e->'pick'->>'externalId' FROM jsonb_array_elements(get_challenge_plan('0xWALLET00000001','00000000-0000-0000-0000-0000000c0001')->'slots') e WHERE (e->>'slotOrder')::int=2), 'ekB', 'slot2 pick = ekB');
-- slot3 UNRESOLVED: 0 eligible, pick is JSON null.
SELECT _assert_eq((SELECT e->>'eligibleCount' FROM jsonb_array_elements(get_challenge_plan('0xWALLET00000001','00000000-0000-0000-0000-0000000c0001')->'slots') e WHERE (e->>'slotOrder')::int=3), '0', 'slot3 has 0 eligible');
SELECT _assert_eq((SELECT (e->'pick' = 'null'::jsonb)::text FROM jsonb_array_elements(get_challenge_plan('0xWALLET00000001','00000000-0000-0000-0000-0000000c0001')->'slots') e WHERE (e->>'slotOrder')::int=3), 'true', 'unresolved slot has a null pick');

-- Expired challenge -> ch CTE empty -> function returns a row with null challengeId.
UPDATE challenges SET ends_at = now() - interval '1 day' WHERE id='00000000-0000-0000-0000-0000000c0001';
SELECT _assert((get_challenge_plan('0xWALLET00000001','00000000-0000-0000-0000-0000000c0001')->>'challengeId') IS NULL, 'an expired challenge yields no challenge object');


-- ── ONE PACK PER COMPLETION FOR ATLAS QUESTS (re-pinned 2026-10-20) ── see get_active_challenges.sql.
-- CH1 above (no source, packsPerUser 2, netEv 160) is the control that the old multiplier still applies.
INSERT INTO challenges (id, collection_id, ends_at, slug, name, challenge_type, total_reward_allocation, completed_count, cached_reward_value, source) VALUES
  ('00000000-0000-0000-0000-0000000c0009','00000000-0000-0000-0000-00000000cccc', now()+interval '10 days','tsq-x','Quest X','set_locking', 340, 85, 129.00, 'atlas_quest');
INSERT INTO challenge_slots (challenge_id, slot_order, label) VALUES ('00000000-0000-0000-0000-0000000c0009',1,'Slot Q');
INSERT INTO challenge_slot_editions (challenge_id, slot_order, external_id) VALUES ('00000000-0000-0000-0000-0000000c0009',1,'ekQ');
INSERT INTO editions (external_id, collection_id, player_name, tier, thumbnail_url) VALUES ('ekQ','00000000-0000-0000-0000-00000000cccc','PlayerQ','COMMON','tQ');
INSERT INTO badge_editions (external_id, collection_id, low_ask, lock_rate_pct, burn_rate_pct) VALUES ('ekQ','00000000-0000-0000-0000-00000000cccc',471.43,0,0);
SELECT _assert((get_challenge_plan(NULL,'00000000-0000-0000-0000-0000000c0009')->>'netEv')::numeric = -342.43, 'atlas_quest: netEv = one pack 129.00 - cost 471.43, not 129 x 340/85');
SELECT _assert_eq((get_challenge_plan(NULL,'00000000-0000-0000-0000-0000000c0009')->>'worthIt'), 'false', 'atlas_quest: worthIt false');


-- ── A STEP CAN ASK FOR SEVERAL MOMENTS, AND SOME QUESTS ASK FOR ANY ONE STEP (2026-12-24) ──
-- D1: "lock 3" over m1 $1, m2 $2, m3 $4, m4 $8. W1 holds one m1. W2 holds three copies of m1.
-- D2: the same step, distinct editions required. D3: two steps, any one needed: step 1 = lock 3 (as D1), step 2 = m4.
INSERT INTO challenges (id, collection_id,  ends_at, slug, name, challenge_type, source, slots_needed, reward_tiers, reward_label) VALUES
  ('00000000-0000-0000-0000-0000000d0001','00000000-0000-0000-0000-00000000aaaa',  now()+interval '1 day','d1','D1','set_locking','atlas_quest',NULL,'[{"label":"Omega /1","cap":1,"claimed":1},{"label":"Standard","cap":null,"claimed":null}]','Standard'),
  ('00000000-0000-0000-0000-0000000d0002','00000000-0000-0000-0000-00000000aaaa',  now()+interval '2 days','d2','D2','set_locking','atlas_quest',NULL,NULL,NULL),
  ('00000000-0000-0000-0000-0000000d0003','00000000-0000-0000-0000-00000000aaaa',  now()+interval '3 days','d3','D3','set_locking','atlas_quest',1,NULL,NULL);
INSERT INTO challenge_slots (challenge_id, slot_order, target_count, distinct_editions) VALUES
  ('00000000-0000-0000-0000-0000000d0001',1,3,false),('00000000-0000-0000-0000-0000000d0002',1,3,true),
  ('00000000-0000-0000-0000-0000000d0003',1,3,false),('00000000-0000-0000-0000-0000000d0003',2,NULL,NULL);
INSERT INTO badge_editions (external_id, collection_id, low_ask) VALUES
  ('m1','00000000-0000-0000-0000-00000000aaaa',1),('m2','00000000-0000-0000-0000-00000000aaaa',2),
  ('m3','00000000-0000-0000-0000-00000000aaaa',4),('m4','00000000-0000-0000-0000-00000000aaaa',8);
INSERT INTO challenge_slot_editions (challenge_id, slot_order, external_id)
  SELECT c::uuid, 1, m FROM (VALUES ('00000000-0000-0000-0000-0000000d0001'),('00000000-0000-0000-0000-0000000d0002'),('00000000-0000-0000-0000-0000000d0003')) x(c), (VALUES ('m1'),('m2'),('m3'),('m4')) y(m);
INSERT INTO challenge_slot_editions (challenge_id, slot_order, external_id) VALUES ('00000000-0000-0000-0000-0000000d0003',2,'m4');

INSERT INTO wallet_moments_cache (edition_key, collection_id, wallet_address, is_locked) VALUES
  ('m1','00000000-0000-0000-0000-00000000aaaa','0xw1',true),
  ('m1','00000000-0000-0000-0000-00000000aaaa','0xw2',false),('m1','00000000-0000-0000-0000-00000000aaaa','0xw2',true),('m1','00000000-0000-0000-0000-00000000aaaa','0xw2',NULL);
CREATE FUNCTION pg_temp.pl(w text, n int) RETURNS jsonb LANGUAGE sql AS $f$ SELECT get_challenge_plan(w, ('00000000-0000-0000-0000-0000000d000' || n)::uuid) $f$;
SELECT _assert((pg_temp.pl('',1)->>'costToComplete')::numeric = 7, 'plan, lock 3: 1+2+4');
SELECT _assert_eq((pg_temp.pl('',1)->'slots'->0->'picks')::text::jsonb->2->>'externalId', 'm3', 'three picks, cheapest first');
SELECT _assert_eq(jsonb_array_length(pg_temp.pl('',1)->'slots'->0->'picks')::text, '3', 'exactly the Moments still needed');
SELECT _assert((pg_temp.pl('0xw1',1)->>'costToComplete')::numeric = 6, 'holding one: 2+4');
SELECT _assert_eq(pg_temp.pl('0xw1',1)->'slots'->0->>'filled', 'false', 'one of three does not finish the step');
SELECT _assert_eq(pg_temp.pl('0xw1',1)->'slots'->0->>'haveCount', '1', 'has 1');
SELECT _assert_eq(pg_temp.pl('0xw1',1)->'slots'->0->'picks'->0->>'externalId', 'm2', 'picks skip what is held');
SELECT _assert_eq(pg_temp.pl('0xw2',1)->>'momentsLocked', '1', 'locked copies are counted apart from held ones (NULL lock = not known locked)');
SELECT _assert((pg_temp.pl('0xw2',1)->>'costToComplete')::numeric = 0, 'finished: 0 more');
SELECT _assert_eq(pg_temp.pl('0xw2',2)->'slots'->0->>'haveCount', '1', 'distinct editions: copies count once');
SELECT _assert((pg_temp.pl('',3)->>'costToComplete')::numeric = 7, 'any one step: the cheaper one');
SELECT _assert_eq(pg_temp.pl('0xnobody',1)->>'walletIndexed', 'false', 'never-read wallet is flagged');
SELECT _assert_eq(pg_temp.pl('',1)->>'walletIndexed', NULL, 'no wallet asked');

-- ── A LISTING BEATS AN ESTIMATE, HOWEVER CHEAP THE ESTIMATE (2026-12-26) ── "Lock Up an Ultimate" cost $125, RPC's
-- estimate for a 1-of-1 nobody was selling, while the cheapest Ultimate for sale was $380.
-- u1: nobody selling, estimate 125. u2: listed at 380, estimate 248.
-- E1 "lock 1" over both. E2: only u1 can fill it. E3: "lock 2" over both.
INSERT INTO challenges (id, collection_id, ends_at, slug, name, challenge_type, source) VALUES
  ('00000000-0000-0000-0000-0000000e0001','00000000-0000-0000-0000-00000000bbbb', now()+interval '1 days','e1','E1','set_locking','atlas_quest'),
  ('00000000-0000-0000-0000-0000000e0002','00000000-0000-0000-0000-00000000bbbb', now()+interval '2 days','e2','E2','set_locking','atlas_quest'),
  ('00000000-0000-0000-0000-0000000e0003','00000000-0000-0000-0000-00000000bbbb', now()+interval '3 days','e3','E3','set_locking','atlas_quest');
INSERT INTO challenge_slots (challenge_id, slot_order, target_count) VALUES
  ('00000000-0000-0000-0000-0000000e0001',1,1),('00000000-0000-0000-0000-0000000e0002',1,1),('00000000-0000-0000-0000-0000000e0003',1,2);
INSERT INTO badge_editions (external_id, collection_id, low_ask) VALUES ('u1','00000000-0000-0000-0000-00000000bbbb',NULL),('u2','00000000-0000-0000-0000-00000000bbbb',380);
INSERT INTO mv_topshot_set_play_catalog (external_id, fmv_usd) VALUES ('u1',125),('u2',248);
INSERT INTO challenge_slot_editions (challenge_id, slot_order, external_id) VALUES
  ('00000000-0000-0000-0000-0000000e0001',1,'u1'),('00000000-0000-0000-0000-0000000e0001',1,'u2'),
  ('00000000-0000-0000-0000-0000000e0002',1,'u1'),
  ('00000000-0000-0000-0000-0000000e0003',1,'u1'),('00000000-0000-0000-0000-0000000e0003',1,'u2');
CREATE FUNCTION pg_temp.le(n int) RETURNS jsonb LANGUAGE sql AS $f$ SELECT get_challenge_plan('', ('00000000-0000-0000-0000-0000000e000' || n)::uuid) $f$;
SELECT _assert((pg_temp.le(1)->>'costToComplete')::numeric = 380, 'plan: the cheapest LISTED Moment (380), never the 125 estimate for one nobody sells');
SELECT _assert_eq(pg_temp.le(1)->'slots'->0->'picks'->0->>'externalId', 'u2', 'the list names the Moment that can be bought');
SELECT _assert_eq(pg_temp.le(1)->'slots'->0->'pick'->>'externalId', 'u2', 'and so does the single pick');
SELECT _assert((pg_temp.le(2)->>'costToComplete')::numeric = 125, 'control: with nothing listed for the step, the estimate still prices it');
SELECT _assert((pg_temp.le(3)->>'costToComplete')::numeric = 505, 'lock 2 with one listed: the listing, then the estimate for the rest (380+125)');
SELECT _assert_eq(pg_temp.le(3)->'slots'->0->'picks'->0->>'externalId', 'u2', 'listed first');

SELECT '✓ get_challenge_plan invariants pass' AS result;
ROLLBACK;
