-- audit_20261213_prune_stale_wmc_daily_120s_slices
--
-- The wmc prune (pg_cron job 199) moves from one 450 s run on Sundays to a 120 s slice every day.
--
-- Measured 12-13 ~11 AM PT (generic-plan EXPLAIN ANALYZE BUFFERS of the per-wallet select, one wallet with
-- 19,574 stale rows): 18.9 s, 18.7 s of it in 16,260 block reads. The Candy proof join hashes 393 rows once
-- (0.3 ms) and is not the cost. Backlog: 963,337 rows in 526 wallets, about 15 minutes of reads, so the
-- 450 s weekly run (20261213150628) would have stopped early for several Sundays. During the killed run
-- at 2:20 AM PT 12-13, job 968 (2:23 AM PT daily, 183-224 s on the three nights before) also hit 600 s and
-- neighbours ran 2-7x long (correlated, not proven).
--
-- Changes:
--   * budget 450 s -> 120 s (rpc.prune_wmc_budget_s still overrides it);
--   * a run that stops at the budget AFTER deleting something logs ok=true with stopped_early=true and
--     wallets_not_reached (a finished slice); a stop that deleted nothing logs ok=false;
--   * schedule `20 10 * * 0` -> `54 13 * * *` (5:54 AM PST daily). Hour 13 UTC is the second-quietest
--     by busy cron-seconds (4,788 s/day; 4-day sample), and :54 has the least other-job time inside a
--     150 s window (61 s avg, longest neighbour 15 s) on those days;
--   * the job moves from postgres with a `SET statement_timeout = '600s'; SELECT ...` command to cron_heavy
--     (600 s from the role) with a ONE-statement command: a two-statement pg_cron command can freeze the
--     scheduler (database.md). Same jobname; the jobid changes (it was 199). cron_heavy already holds EXECUTE.
-- Selection (the 14-day bound twice, seeded/saved exemptions, the Candy proof rule) is unchanged.
-- The pipeline keeps the name weekly-wmc-prune (watchers key on it); the name is now vestigial.
-- Built 12-13 ~12:30 PM PT (patch in the Project); applied 12-13 ~10:30 PM PT by the evening Cowork pass.
-- Base guard: live prosrc md5 must be 1f78977c1a0a801cb9c1f23ea4564af3 (20261213150628). New body md5
-- 2f9c5d4df4a068cb642dea282619dc06.
--
-- Revert: re-apply the function from 20261213150628_audit_20261213_prune_stale_wmc_stops_at_a_budget.sql, then
--   SET LOCAL ROLE cron_heavy; SELECT cron.unschedule('rpc-weekly-wmc-prune');
--   SELECT cron.schedule('rpc-weekly-wmc-prune', '20 10 * * 0', 'SELECT public.prune_stale_wmc()'); RESET ROLE;
set local lock_timeout = '3s';

DO $guard$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.prune_stale_wmc()'::regprocedure)
     NOT IN ('1f78977c1a0a801cb9c1f23ea4564af3', '2f9c5d4df4a068cb642dea282619dc06') THEN
    RAISE EXCEPTION 'base guard: prune_stale_wmc changed since 20261213150628 — re-read it before replacing';
  END IF;
END
$guard$;

CREATE OR REPLACE FUNCTION public.prune_stale_wmc()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET statement_timeout TO '600s'
AS $function$
DECLARE
  v_started timestamptz := clock_timestamp();
  v_stale_cache_deleted integer := 0;
  v_wallets_pruned integer := 0;
  v_wallet text;
  v_chunk integer;
  v_candy constant uuid := '209ade70-32c5-4470-bc7c-4793d660f713';
  v_candy_prefixes text[];
  v_candy_floors timestamptz[];
  v_candy_other_floor timestamptz;
  -- 2026-12-13: the run stops cleanly at a budget instead of being killed. Sun 12-13 2:20 AM PT it hit the
  -- 600 s statement_timeout: one transaction, so all ~960k deletes rolled back and no pipeline_runs row was
  -- written (the 12-06 run deleted 217k in 76 s). Now the budget is checked before each wallet: a run that
  -- runs out keeps every wallet already pruned, logs how many wallets remain, and the next
  -- run picks up the rest (a pruned wallet is no longer a candidate).
  v_wallets   text[];
  v_stop_at   integer;   -- the first wallet NOT reached (a FOR variable is local to its loop)
  v_n         integer;
  v_budget_s  numeric;
  v_deadline  timestamptz;
  v_stopped   boolean := false;
BEGIN
  -- Belt-and-suspenders: robust even if invoked by a role with a tighter default
  -- (service_role 30s); cron_heavy already defaults to 600s.
  PERFORM set_config('statement_timeout', '600000', true);
  -- Budget: 120 s a run, DAILY (since 20261214062158; was 450 s weekly). The delete is bound by cold reads
  -- (~1 block a row, ~1 ms a read), so a 450 s run held the disk for 7 minutes and its neighbours ran 2-7x
  -- long. The clock starts before the candidate scan (~26 s), so about 90 s goes to deletes.
  -- rpc.prune_wmc_budget_s overrides it (the pin uses 0 to exercise the stop); unset in production.
  v_budget_s := coalesce(nullif(current_setting('rpc.prune_wmc_budget_s', true), '')::numeric, 120);
  v_deadline := v_started + make_interval(secs => v_budget_s);

  -- 2026-12-06: a stale Candy row is deleted only on PROOF the card is gone. Candy holdings are
  -- refreshed by the collections census (candy_touch_wmc_seen re-stamps a card it sees once its
  -- last_seen_at is over 3 days old), so a census that cannot read its provider (Helius DAS
  -- `429 max usage reached` since 12-04) leaves every Candy row ageing exactly as if it had been
  -- sold, and 14 days later this sweep would delete them all. Fails OPEN:
  --   * a row in a collection the census walks: only if it was last seen more than 3 days before
  --     that collection's last CLEAN walk began (the walk saw every card it holds; a card it saw
  --     would carry a later stamp). No clean walk on record -> never;
  --   * any other Candy row (the registry sets, keys no census collection owns): only if it was
  --     last seen more than 3 days before the moment EVERY census collection had last finished a
  --     walk. Any census collection never walked -> never;
  --   * two census collections sharing a prefix: the one with the OLDEST clean walk decides (NULL first).
  -- In a healthy week both floors sit within a few days of now, so the 14-day bound decides as
  -- before; while the provider is dark they freeze, and the sweep spares Candy. The floors are
  -- read ONCE and hash-joined: a per-row lookup over ~1.4M Candy rows did not finish in 60 s.
  SELECT array_agg(f.edition_prefix ORDER BY f.edition_prefix), array_agg(f.floor ORDER BY f.edition_prefix)
    INTO v_candy_prefixes, v_candy_floors
    FROM (
      SELECT DISTINCT ON (c.edition_prefix) c.edition_prefix,
             c.last_census_clean_walk_started_at - interval '3 days' AS floor
        FROM public.candy_collections c
       WHERE c.kind <> 'test' AND c.census = false AND c.set_id IS NOT NULL AND c.edition_prefix IS NOT NULL
       ORDER BY c.edition_prefix, c.last_census_clean_walk_started_at ASC NULLS FIRST
    ) f;
  SELECT CASE WHEN count(*) > 0 AND count(*) FILTER (WHERE c.last_census_at IS NULL) = 0
              THEN min(c.last_census_at) - interval '3 days' END
    INTO v_candy_other_floor
    FROM public.candy_collections c
   WHERE c.kind <> 'test' AND c.census = false AND c.set_id IS NOT NULL AND c.edition_prefix IS NOT NULL;

  v_wallets := ARRAY(
    SELECT DISTINCT w.wallet_address
    FROM public.wallet_moments_cache w
    LEFT JOIN unnest(v_candy_prefixes, v_candy_floors) AS f(edition_prefix, floor)
      ON w.collection_id = v_candy
     AND f.edition_prefix = regexp_replace(w.edition_key, ':[^:]*$', '')
    WHERE w.last_seen_at < now() - interval '14 days'
      AND NOT EXISTS (
        SELECT 1 FROM seeded_wallets sw
        WHERE sw.wallet_address = w.wallet_address
          AND sw.is_active = true
      )
      -- 2026-11-02 (#227): a collector's SAVED wallet is never pruned either. A
      -- skip-cached walk does not refresh last_seen_at on rows it already holds,
      -- so 14 days after a moment was first cached this sweep deleted it while it
      -- was still held, and the portfolio snapshot read the hole (356 of 3,164).
      -- Sold moments on a saved wallet are retired by the walk's delete-not-seen.
      AND NOT EXISTS (
        SELECT 1 FROM saved_wallets sv
        WHERE sv.wallet_addr = w.wallet_address
      )
      AND (w.collection_id IS DISTINCT FROM v_candy
           OR w.last_seen_at < CASE WHEN f.edition_prefix IS NOT NULL THEN f.floor ELSE v_candy_other_floor END)
    ORDER BY w.wallet_address);
  v_n := coalesce(array_length(v_wallets, 1), 0);

  FOR v_i IN 1 .. v_n LOOP
    -- Checked BEFORE a wallet: stop with every earlier wallet's deletes kept.
    IF clock_timestamp() > v_deadline THEN
      v_stopped := true;
      v_stop_at := v_i;
      EXIT;
    END IF;
    v_wallet := v_wallets[v_i];
    DELETE FROM public.wallet_moments_cache d
    WHERE d.id IN (
      SELECT w.id
        FROM public.wallet_moments_cache w
        LEFT JOIN unnest(v_candy_prefixes, v_candy_floors) AS f(edition_prefix, floor)
          ON w.collection_id = v_candy
         AND f.edition_prefix = regexp_replace(w.edition_key, ':[^:]*$', '')
       WHERE w.wallet_address = v_wallet
         AND w.last_seen_at < now() - interval '14 days'
         AND (w.collection_id IS DISTINCT FROM v_candy
              OR w.last_seen_at < CASE WHEN f.edition_prefix IS NOT NULL THEN f.floor ELSE v_candy_other_floor END)
    );
    GET DIAGNOSTICS v_chunk = ROW_COUNT;
    v_stale_cache_deleted := v_stale_cache_deleted + v_chunk;
    IF v_chunk > 0 THEN
      v_wallets_pruned := v_wallets_pruned + 1;
    END IF;
  END LOOP;

  PERFORM public.log_pipeline_run(
    p_pipeline := 'weekly-wmc-prune',
    p_started_at := v_started,
    p_rows_written := v_stale_cache_deleted,
    -- A stop after deleting something is a finished SLICE (the backlog is in extra); a stop that
    -- deleted nothing made no progress and is a failed run.
    p_ok := (NOT v_stopped) OR v_stale_cache_deleted > 0,
    p_error := CASE WHEN v_stopped AND v_stale_cache_deleted = 0
                    THEN 'time budget reached before any delete: ' || (v_n - v_stop_at + 1) || ' of ' || v_n || ' candidate wallets not reached' END,
    p_extra := jsonb_build_object(
      'stale_cache_deleted', v_stale_cache_deleted,
      'wallets_pruned',      v_wallets_pruned,
      'candidate_wallets',   v_n,
      'stopped_early',       v_stopped,
      'wallets_not_reached', CASE WHEN v_stopped THEN v_n - v_stop_at + 1 ELSE 0 END,
      'budget_s',            v_budget_s,
      'candy_other_floor',   v_candy_other_floor,
      'candy_collections_without_clean_walk',
        (SELECT count(*) FROM unnest(v_candy_floors) AS x(floor) WHERE x.floor IS NULL)
    )
  );

  RETURN jsonb_build_object(
    'ok', (NOT v_stopped) OR v_stale_cache_deleted > 0,
    'stale_cache_deleted', v_stale_cache_deleted,
    'wallets_pruned',      v_wallets_pruned,
    'stopped_early',       v_stopped,
    'wallets_not_reached', CASE WHEN v_stopped THEN v_n - v_stop_at + 1 ELSE 0 END,
    'candy_other_floor',   v_candy_other_floor,
    'duration_ms', (EXTRACT(EPOCH FROM (clock_timestamp() - v_started)) * 1000)::integer
  );
END;
$function$;
-- anon-exec: unchanged (prune_stale_wmc) — CREATE OR REPLACE of an existing fn; ACL preserved, verified has_function_privilege anon = false, authenticated = false (12-13).

SELECT cron.unschedule('rpc-weekly-wmc-prune');

SET LOCAL ROLE cron_heavy;
SELECT cron.schedule('rpc-weekly-wmc-prune', '54 13 * * *', 'SELECT public.prune_stale_wmc()');
RESET ROLE;

DO $mig$
BEGIN
  IF md5((SELECT prosrc FROM pg_proc WHERE oid = 'public.prune_stale_wmc()'::regprocedure)) <> '2f9c5d4df4a068cb642dea282619dc06' THEN
    RAISE EXCEPTION 'post-condition: prune_stale_wmc body md5 mismatch';
  END IF;
  IF NOT has_function_privilege('cron_heavy', 'public.prune_stale_wmc()', 'EXECUTE') THEN
    RAISE EXCEPTION 'post-condition: cron_heavy cannot execute prune_stale_wmc()';
  END IF;
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-weekly-wmc-prune'
        AND username = 'cron_heavy' AND schedule = '54 13 * * *' AND active
        AND command = 'SELECT public.prune_stale_wmc()') <> 1
     OR (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-weekly-wmc-prune') <> 1 THEN
    RAISE EXCEPTION 'post-condition: the cron_heavy prune job did not land exactly once';
  END IF;
END
$mig$;
