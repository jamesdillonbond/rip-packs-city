-- audit_20261213_prune_stale_wmc_stops_at_a_budget
--
-- The weekly prune (pg_cron job 199, Sun 2:20 AM PT) was killed at its 600 s statement_timeout on Sun 12-13.
-- It runs as ONE transaction, so the kill rolled back every delete it had made (~960k candidate rows: Top Shot
-- 783k / 517 wallets, All Day 161k / 290, Pinnacle, Golazos, UFC; Candy 0) and log_pipeline_run never ran, so
-- pipeline_runs has no row for the night. Earlier runs: 12-06 217k in 76 s, 11-29 1.28M in 97 s.
--
-- Now the budget is checked before each wallet (450 s, 75 % of the 600 s the function sets). A run that runs
-- out stops, keeps every wallet already pruned, logs ok=false with `stopped_early` and `wallets_not_reached`,
-- and returns. A pruned wallet is no longer a candidate, so the next run carries on with the rest. Selection
-- (the 14-day bound twice, seeded/saved exemptions, the Candy proof rule) is unchanged. Candidate wallets are
-- now visited in wallet_address order (was the hash order of DISTINCT). rpc.prune_wmc_budget_s overrides the
-- budget for the pin; it is unset in production.
--
-- Revert: re-apply the function from 20261206170423_audit_20261206_prune_stale_wmc_candy_needs_proof.sql.
set local lock_timeout = '3s';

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
  -- runs out keeps every wallet already pruned, logs ok=false with how many wallets remain, and the next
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
  -- Budget: 450 s (75 % of the 600 s above), so the stop, the log row and the commit all land before the kill.
  -- rpc.prune_wmc_budget_s overrides it (the pin uses 0 to exercise the stop); unset in production.
  v_budget_s := coalesce(nullif(current_setting('rpc.prune_wmc_budget_s', true), '')::numeric, 450);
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
    p_ok := NOT v_stopped,
    p_error := CASE WHEN v_stopped THEN 'time budget reached: ' || (v_n - v_stop_at + 1) || ' of ' || v_n || ' candidate wallets not reached' END,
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
    'ok', NOT v_stopped,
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
