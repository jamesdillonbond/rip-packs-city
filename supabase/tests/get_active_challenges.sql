-- DB invariant: public.get_active_challenges(text,uuid) -- backs the LIVE Top Shot
-- challenges tab + the concierge get_challenges tool. For each active, non-expired
-- challenge it computes per-slot cost (min of badge floor low_ask / catalog fmv),
-- wallet ownership, cost-to-complete (sum of UNOWNED slot costs), completion %,
-- and the packs-per-user-weighted netEv / worthIt verdict shown to users. Pinned:
-- the active + non-expired gate, per-slot MIN cost, wallet-scoped ownership (and
-- the wallet-NULL 'own nothing' path), cost-to-complete over UNOWNED slots, the
-- totals/completion math, and the netEv/worthIt formula.
--
-- The function DDL below is a VERBATIM copy of the committed migration
-- (supabase/migrations/20261028003726_audit_20261027_challenge_worth_it_never_on_a_partial_cost.sql;
-- re-pinned 2026-10-20 from 20260822 — the one-pack-per-completion arm for source='atlas_quest');
-- __tests__/db-invariants-drift-guard.test.ts fails CI if this copy drifts, and the
-- md5 of pg_get_functiondef was confirmed byte-identical to LIVE prod on 2026-08-01
-- (1bb18544686f8c61ef8d018101481c7d).
--
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE TABLE challenges (id uuid, collection_id uuid, status text, ends_at timestamptz, slug text, name text, challenge_type text, image_url text, set_name text, reward_kind text, reward_label text, total_reward_allocation int, completed_count int, cached_entry_floor numeric, cached_reward_value numeric, source text, reward_tiers jsonb, slots_needed int);
CREATE TABLE badge_editions (external_id text, collection_id uuid, low_ask numeric);
CREATE TABLE challenge_slot_editions (challenge_id uuid, slot_order int, external_id text);
CREATE TABLE challenge_slots (challenge_id uuid, slot_order int, target_count int, distinct_editions boolean);
CREATE TABLE mv_topshot_set_play_catalog (external_id text, fmv_usd numeric);
CREATE TABLE wallet_moments_cache (edition_key text, collection_id uuid, wallet_address text);

-- >>> BEGIN verbatim get_active_challenges (keep byte-identical to the migration) >>>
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
-- <<< END verbatim get_active_challenges <<<

-- CH1 active: alloc 10 / completed 5 -> packsPerUser 2; reward_value 100. 2 slots.
--   slot1 edition ekA (floor 30, fmv 25 -> cost 30), slot2 ekB (floor 40, fmv 45 -> cost 40).
--   wallet W owns ekA (slot1) -> slot1 owned, slot2 not. cost_to_complete = 40.
-- CH2 status ended -> excluded. CH3 ends_at past -> excluded.
INSERT INTO challenges (id, collection_id, status, ends_at, slug, name, challenge_type, total_reward_allocation, completed_count, cached_entry_floor, cached_reward_value) VALUES
  ('00000000-0000-0000-0000-0000000c0001','00000000-0000-0000-0000-00000000cccc','active', now()+interval '10 days','ch1','Challenge 1','set', 10, 5, 50, 100),
  ('00000000-0000-0000-0000-0000000c0002','00000000-0000-0000-0000-00000000cccc','ended',  now()+interval '10 days','ch2','Challenge 2','set', 10, 5, 50, 100),
  ('00000000-0000-0000-0000-0000000c0003','00000000-0000-0000-0000-00000000cccc','active', now()-interval '1 day',  'ch3','Challenge 3','set', 10, 5, 50, 100);
INSERT INTO challenge_slots (challenge_id, slot_order) VALUES ('00000000-0000-0000-0000-0000000c0001',1),('00000000-0000-0000-0000-0000000c0001',2);
INSERT INTO challenge_slot_editions (challenge_id, slot_order, external_id) VALUES ('00000000-0000-0000-0000-0000000c0001',1,'ekA'),('00000000-0000-0000-0000-0000000c0001',2,'ekB');
INSERT INTO badge_editions (external_id, collection_id, low_ask) VALUES ('ekA','00000000-0000-0000-0000-00000000cccc',30),('ekB','00000000-0000-0000-0000-00000000cccc',40);
INSERT INTO mv_topshot_set_play_catalog (external_id, fmv_usd) VALUES ('ekA',25),('ekB',45);
INSERT INTO wallet_moments_cache (edition_key, collection_id, wallet_address) VALUES ('ekA','00000000-0000-0000-0000-00000000cccc','0xWALLET00000001');

-- WITH WALLET: only CH1 active; owns slot1, needs slot2 ($40).
SELECT _assert_eq((get_active_challenges('0xWALLET00000001','00000000-0000-0000-0000-00000000cccc')->>'activeCount'), '1', 'only the active, non-expired challenge counts (ended + expired excluded)');
SELECT _assert_eq((get_active_challenges('0xWALLET00000001','00000000-0000-0000-0000-00000000cccc')->'challenges'->0->>'totalRequired'), '2', 'totalRequired = challenge_slots count');
SELECT _assert_eq((get_active_challenges('0xWALLET00000001','00000000-0000-0000-0000-00000000cccc')->'challenges'->0->>'ownedCount'), '1', 'wallet owns 1 slot (ekA)');
SELECT _assert_eq((get_active_challenges('0xWALLET00000001','00000000-0000-0000-0000-00000000cccc')->'challenges'->0->>'missingCount'), '1', 'missing 1 slot');
SELECT _assert_eq((get_active_challenges('0xWALLET00000001','00000000-0000-0000-0000-00000000cccc')->'challenges'->0->>'completionPct'), '50.0', '50% complete');
SELECT _assert((get_active_challenges('0xWALLET00000001','00000000-0000-0000-0000-00000000cccc')->'challenges'->0->>'costToComplete')::numeric = 40, 'cost-to-complete = the one UNOWNED slot cost (min(floor40,fmv45)=40)');
SELECT _assert((get_active_challenges('0xWALLET00000001','00000000-0000-0000-0000-00000000cccc')->'challenges'->0->>'packsPerUser')::numeric = 2, 'packsPerUser = alloc/completed = 2');
SELECT _assert((get_active_challenges('0xWALLET00000001','00000000-0000-0000-0000-00000000cccc')->'challenges'->0->>'netEv')::numeric = 160, 'netEv = reward 100 * packsPerUser 2 - cost 40 = 160');
SELECT _assert_eq((get_active_challenges('0xWALLET00000001','00000000-0000-0000-0000-00000000cccc')->'challenges'->0->>'worthIt'), 'true', 'positive netEv -> worthIt true');

-- WITHOUT WALLET: owns nothing -> cost-to-complete = both slots (30+40=70), 0% complete.
SELECT _assert_eq((get_active_challenges(NULL,'00000000-0000-0000-0000-00000000cccc')->'challenges'->0->>'ownedCount'), '0', 'null wallet owns nothing');
SELECT _assert((get_active_challenges(NULL,'00000000-0000-0000-0000-00000000cccc')->'challenges'->0->>'costToComplete')::numeric = 70, 'null wallet cost-to-complete = both slot costs (30+40)');
SELECT _assert_eq((get_active_challenges(NULL,'00000000-0000-0000-0000-00000000cccc')->'challenges'->0->>'completionPct'), '0.0', 'null wallet 0% complete');

-- Empty collection -> activeCount 0, challenges [].
SELECT _assert_eq((get_active_challenges(NULL,'00000000-0000-0000-0000-00000000dddd')->>'activeCount'), '0', 'no challenges -> activeCount 0');
SELECT _assert_eq((get_active_challenges(NULL,'00000000-0000-0000-0000-00000000dddd')->'challenges')::text, '[]', 'no challenges -> [] not null');

-- ── WALLET MATCHING IS EXACT-OR-LOWERCASE, which is NARROWER than it was ──
-- Re-pinned 2026-08-22. The ONLY drift in this function was one line — the
-- ownership join moved from
--     lower(o.wallet_address) = lower(p_wallet)        -- any case matched
-- to
--     o.wallet_address IN (p_wallet, lower(p_wallet))  -- sargable, but narrower
-- The rewrite makes the predicate index-usable; wrapping the column in lower()
-- cannot use an index on wallet_address. It is ALSO a semantic narrowing: a stored
-- address whose case differs from BOTH the argument and its lowercase form no
-- longer matches, so its slots read as UNOWNED and costToComplete reads as full
-- price — on the "is this challenge worth it" verdict.
--
-- ⚠ MEASURED 2026-08-22, and currently HARMLESS: wallet_moments_cache holds 25,447
-- mixed-case rows across 384 wallets, NONE of which has a lowercase duplicate; 436
-- wallets own at least one challenge slot edition all-time; and the two sets are
-- DISJOINT. All 31 challenges are `ended` (latest 2026-07-16) besides.
-- ⚠ The first pass at this read as a live defect and was refuted only by a POSITIVE
-- CONTROL: "0 affected wallets" was vacuous because the active-challenge population
-- is empty. The 436 figure is the control that makes the zero mean something.
--
-- Pinned so the narrowing stops being silent: if ingest ever writes a mixed-case
-- address for a wallet that owns a slot, THIS is the line that decides.
SELECT _assert_eq(
  (get_active_challenges('0xwallet00000001','00000000-0000-0000-0000-00000000cccc')->'challenges'->0->>'ownedCount'),
  '0',
  'a differently-cased form of the SAME stored wallet does NOT match — ownership is
   exact-or-lowercase, not case-insensitive');
SELECT _assert_eq(
  (get_active_challenges('0xWALLET00000001','00000000-0000-0000-0000-00000000cccc')->'challenges'->0->>'ownedCount'),
  '1',
  'while the exact stored form still matches — the control that keeps the case above
   from passing for the wrong reason');


-- ── ONE PACK PER COMPLETION FOR ATLAS QUESTS (re-pinned 2026-10-20) ──
-- An Atlas QuestService challenge (source='atlas_quest') pays ONE pack per completion; its
-- total_reward_allocation is a CAP on completions, not a pool split among completers. The first
-- ingest read Run It Back: Origins as netEv +44.57 / worthIt=true from 129 x 340/85 - 471.43; one
-- pack against that cost is -342.43. Same numbers here, in their own collection; CH1 above (no
-- source) is the control that the old multiplier still applies everywhere else.
INSERT INTO challenges (id, collection_id, status, ends_at, slug, name, challenge_type, total_reward_allocation, completed_count, cached_entry_floor, cached_reward_value, source) VALUES
  ('00000000-0000-0000-0000-0000000c0009','00000000-0000-0000-0000-00000000eeee','active', now()+interval '10 days','tsq-x','Quest X','set_locking', 340, 85, 471.43, 129.00, 'atlas_quest');
INSERT INTO challenge_slots (challenge_id, slot_order) VALUES ('00000000-0000-0000-0000-0000000c0009',1);
INSERT INTO challenge_slot_editions (challenge_id, slot_order, external_id) VALUES ('00000000-0000-0000-0000-0000000c0009',1,'ekQ');
INSERT INTO badge_editions (external_id, collection_id, low_ask) VALUES ('ekQ','00000000-0000-0000-0000-00000000eeee',471.43);
SELECT _assert((get_active_challenges(NULL,'00000000-0000-0000-0000-00000000eeee')->'challenges'->0->>'packsPerUser')::numeric = 1, 'atlas_quest: packsPerUser is 1, not alloc/completed (340/85 = 4)');
SELECT _assert((get_active_challenges(NULL,'00000000-0000-0000-0000-00000000eeee')->'challenges'->0->>'netEv')::numeric = -342.43, 'atlas_quest: netEv = one pack 129.00 - cost 471.43');
SELECT _assert_eq((get_active_challenges(NULL,'00000000-0000-0000-0000-00000000eeee')->'challenges'->0->>'worthIt'), 'false', 'atlas_quest: the old multiplier''s false worthIt=true is gone');

-- ── A PARTIAL COST IS NOT A COST (2026-10-27) ──────────────────────────────────────────────────────────────
-- One priced slot ($10) and one UNRESOLVED slot (no edition mapped) against a $100 reward: the old body summed the
-- resolved slot only and read netEv +90 / WORTH IT. Cost, netEv and worthIt are unknown until every slot is priced.
INSERT INTO challenges (id, collection_id, status, ends_at, slug, name, challenge_type, total_reward_allocation, completed_count, cached_entry_floor, cached_reward_value, source) VALUES
  ('00000000-0000-0000-0000-0000000c0010','00000000-0000-0000-0000-0000000ffff0','active', now()+interval '10 days','tsq-p','Quest P','set_locking', 1, 1, 10, 100.00, 'atlas_quest');
INSERT INTO challenge_slots (challenge_id, slot_order) VALUES ('00000000-0000-0000-0000-0000000c0010',1),('00000000-0000-0000-0000-0000000c0010',2);
INSERT INTO challenge_slot_editions (challenge_id, slot_order, external_id) VALUES ('00000000-0000-0000-0000-0000000c0010',1,'ekP');
INSERT INTO badge_editions (external_id, collection_id, low_ask) VALUES ('ekP','00000000-0000-0000-0000-0000000ffff0',10);
SELECT _assert_eq((get_active_challenges(NULL,'00000000-0000-0000-0000-0000000ffff0')->'challenges'->0->>'unresolvedSlots'), '1', 'partial: one unresolved slot');
SELECT _assert_eq((get_active_challenges(NULL,'00000000-0000-0000-0000-0000000ffff0')->'challenges'->0->>'costToComplete'), NULL, 'partial: cost unknown, never the resolved slot alone');
SELECT _assert_eq((get_active_challenges(NULL,'00000000-0000-0000-0000-0000000ffff0')->'challenges'->0->>'worthIt'), NULL, 'partial: no WORTH IT verdict');


-- ── A STEP CAN ASK FOR SEVERAL MOMENTS, AND SOME QUESTS ASK FOR ANY ONE STEP (2026-12-24) ──
-- D1: "lock 3" over m1 $1, m2 $2, m3 $4, m4 $8. W1 holds one m1. W2 holds three copies of m1.
-- D2: the same step, distinct editions required. D3: two steps, any one needed: step 1 = lock 3 (as D1), step 2 = m4.
INSERT INTO challenges (id, collection_id, status, ends_at, slug, name, challenge_type, source, slots_needed, reward_tiers, reward_label) VALUES
  ('00000000-0000-0000-0000-0000000d0001','00000000-0000-0000-0000-00000000aaaa', 'active', now()+interval '1 day','d1','D1','set_locking','atlas_quest',NULL,'[{"label":"Omega /1","cap":1,"claimed":1},{"label":"Standard","cap":null,"claimed":null}]','Standard'),
  ('00000000-0000-0000-0000-0000000d0002','00000000-0000-0000-0000-00000000aaaa', 'active', now()+interval '2 days','d2','D2','set_locking','atlas_quest',NULL,NULL,NULL),
  ('00000000-0000-0000-0000-0000000d0003','00000000-0000-0000-0000-00000000aaaa', 'active', now()+interval '3 days','d3','D3','set_locking','atlas_quest',1,NULL,NULL);
INSERT INTO challenge_slots (challenge_id, slot_order, target_count, distinct_editions) VALUES
  ('00000000-0000-0000-0000-0000000d0001',1,3,false),('00000000-0000-0000-0000-0000000d0002',1,3,true),
  ('00000000-0000-0000-0000-0000000d0003',1,3,false),('00000000-0000-0000-0000-0000000d0003',2,NULL,NULL);
INSERT INTO badge_editions (external_id, collection_id, low_ask) VALUES
  ('m1','00000000-0000-0000-0000-00000000aaaa',1),('m2','00000000-0000-0000-0000-00000000aaaa',2),
  ('m3','00000000-0000-0000-0000-00000000aaaa',4),('m4','00000000-0000-0000-0000-00000000aaaa',8);
INSERT INTO challenge_slot_editions (challenge_id, slot_order, external_id)
  SELECT c::uuid, 1, m FROM (VALUES ('00000000-0000-0000-0000-0000000d0001'),('00000000-0000-0000-0000-0000000d0002'),('00000000-0000-0000-0000-0000000d0003')) x(c), (VALUES ('m1'),('m2'),('m3'),('m4')) y(m);
INSERT INTO challenge_slot_editions (challenge_id, slot_order, external_id) VALUES ('00000000-0000-0000-0000-0000000d0003',2,'m4');

INSERT INTO wallet_moments_cache (edition_key, collection_id, wallet_address) VALUES
  ('m1','00000000-0000-0000-0000-00000000aaaa','0xw1'),
  ('m1','00000000-0000-0000-0000-00000000aaaa','0xw2'),('m1','00000000-0000-0000-0000-00000000aaaa','0xw2'),('m1','00000000-0000-0000-0000-00000000aaaa','0xw2');
CREATE FUNCTION pg_temp.ch(w text, s text) RETURNS jsonb LANGUAGE sql AS $f$
  SELECT x FROM jsonb_array_elements(get_active_challenges(w,'00000000-0000-0000-0000-00000000aaaa')->'challenges') x WHERE x->>'slug' = s $f$;
SELECT _assert((pg_temp.ch(NULL,'d1')->>'costToComplete')::numeric = 7, 'lock 3: the three cheapest editions 1+2+4, not one Moment at 1');
SELECT _assert((pg_temp.ch('0xw1','d1')->>'costToComplete')::numeric = 6, 'holding one of three: the next two cheapest not held (2+4)');
SELECT _assert_eq(pg_temp.ch('0xw1','d1')->>'ownedCount', '0', 'one Moment of three does NOT finish the step');
SELECT _assert_eq(pg_temp.ch('0xw1','d1')->>'momentsHeld', '1', 'and the progress is 1 of 3 Moments');
SELECT _assert_eq(pg_temp.ch('0xw1','d1')->>'momentsRequired', '3', '3 Moments required');
SELECT _assert_eq(pg_temp.ch('0xw2','d1')->>'ownedCount', '1', 'three copies finish a step that does not ask for different ones');
SELECT _assert((pg_temp.ch('0xw2','d1')->>'costToComplete')::numeric = 0, 'a finished challenge costs 0 more, not unknown');
SELECT _assert_eq(pg_temp.ch('0xw2','d2')->>'momentsHeld', '1', 'distinct editions required: three copies of one count once');
SELECT _assert((pg_temp.ch(NULL,'d3')->>'costToComplete')::numeric = 7, 'any one of two steps: the cheaper step (7), not 7 + 8');
SELECT _assert_eq(pg_temp.ch(NULL,'d3')->>'totalRequired', '1', 'one step required');
SELECT _assert_eq(pg_temp.ch(NULL,'d3')->>'totalSlots', '2', 'of two listed');
SELECT _assert_eq(pg_temp.ch(NULL,'d1')->'rewardTiers'->0->>'claimed', '1', 'the reward ladder reaches the reader');
SELECT _assert_eq(get_active_challenges('0xnobody','00000000-0000-0000-0000-00000000aaaa')->>'walletIndexed', 'false', 'a wallet RPC never read is not "holds none"');
SELECT _assert_eq(get_active_challenges('0xw1','00000000-0000-0000-0000-00000000aaaa')->>'walletIndexed', 'true', 'control: an indexed wallet');
SELECT _assert_eq(get_active_challenges(NULL,'00000000-0000-0000-0000-00000000aaaa')->>'walletIndexed', NULL, 'no wallet asked');

-- ── A LISTING BEATS AN ESTIMATE, HOWEVER CHEAP THE ESTIMATE (2026-12-26) ── "Lock Up an Ultimate" cost $125, RPC's
-- estimate for a 1-of-1 nobody was selling, while the cheapest Ultimate for sale was $380.
-- u1: nobody selling, estimate 125. u2: listed at 380, estimate 248.
-- E1 "lock 1" over both. E2: only u1 can fill it. E3: "lock 2" over both.
INSERT INTO challenges (id, collection_id, status, ends_at, slug, name, challenge_type, source) VALUES
  ('00000000-0000-0000-0000-0000000e0001','00000000-0000-0000-0000-00000000bbbb', 'active', now()+interval '1 days','e1','E1','set_locking','atlas_quest'),
  ('00000000-0000-0000-0000-0000000e0002','00000000-0000-0000-0000-00000000bbbb', 'active', now()+interval '2 days','e2','E2','set_locking','atlas_quest'),
  ('00000000-0000-0000-0000-0000000e0003','00000000-0000-0000-0000-00000000bbbb', 'active', now()+interval '3 days','e3','E3','set_locking','atlas_quest');
INSERT INTO challenge_slots (challenge_id, slot_order, target_count) VALUES
  ('00000000-0000-0000-0000-0000000e0001',1,1),('00000000-0000-0000-0000-0000000e0002',1,1),('00000000-0000-0000-0000-0000000e0003',1,2);
INSERT INTO badge_editions (external_id, collection_id, low_ask) VALUES ('u1','00000000-0000-0000-0000-00000000bbbb',NULL),('u2','00000000-0000-0000-0000-00000000bbbb',380);
INSERT INTO mv_topshot_set_play_catalog (external_id, fmv_usd) VALUES ('u1',125),('u2',248);
INSERT INTO challenge_slot_editions (challenge_id, slot_order, external_id) VALUES
  ('00000000-0000-0000-0000-0000000e0001',1,'u1'),('00000000-0000-0000-0000-0000000e0001',1,'u2'),
  ('00000000-0000-0000-0000-0000000e0002',1,'u1'),
  ('00000000-0000-0000-0000-0000000e0003',1,'u1'),('00000000-0000-0000-0000-0000000e0003',1,'u2');
CREATE FUNCTION pg_temp.le(s text) RETURNS numeric LANGUAGE sql AS $f$
  SELECT (x->>'costToComplete')::numeric FROM jsonb_array_elements(get_active_challenges(NULL,'00000000-0000-0000-0000-00000000bbbb')->'challenges') x WHERE x->>'slug' = s $f$;
SELECT _assert(pg_temp.le('e1') = 380, 'the cheapest LISTED Moment (380), never the 125 estimate for one nobody sells');
SELECT _assert(pg_temp.le('e2') = 125, 'control: with nothing listed for the step, the estimate still prices it');
SELECT _assert(pg_temp.le('e3') = 505, 'lock 2 with one listed: the listing, then the estimate for the rest (380+125)');

SELECT '✓ get_active_challenges invariants pass' AS result;
ROLLBACK;
