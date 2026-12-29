-- PREPARED, NOT APPLIED (12-29 10:22 AM PT: the approval prompt got no answer). To finish:
--   1. apply everything below this block as migration audit_20261229_wallet_changes_from_the_chain, commit it under
--      supabase/migrations/ with the recorded version;
--   2. move 20261229-wallet-changes-from-the-chain.test.sql to supabase/tests/wallet_changes.sql (fix the path in its
--      header) and register the three functions in __tests__/db-invariants-drift-guard.test.ts;
--   3. add { "path": "/api/cron/wallet-changes", "schedule": "* * * * *" } to vercel.json (the code is already on main).
-- Tested locally: 14 planted defects, all caught.

-- 2026-12-29 — a saved wallet's binder follows the chain within about a minute, whatever changed it.
--
-- Why (Trevor, 10:11 AM PT: "Make sure things show up and are refreshed immediately upon opening packs, marketplace
-- transactions, and anything else that would change assets in the wallet"): yesterday's lane (saved_wallet_trade_walks)
-- follows recorded SALES every 10 minutes, so a pack pull, a gift, a trade, a burn or a lock waited for the 12 h wave
-- unless its owner opened the binder.
--
-- /api/cron/wallet-changes (every minute) reads the Deposit and Withdraw events of the four collections and their packs
-- from the chain, which is every way an item can enter or leave a wallet, and hands the touched wallets to
-- queue_wallet_changes(). Only wallets somebody saved or follows are kept. claim_wallet_change_walks() hands out that ONE
-- collection's ordinary walk, which reads the chain and corrects the binder.
-- ⛔ Nothing here writes a binder row from an event: the walk decides what is held.
--
-- wallet_change_queue holds one row per wallet and collection, kept a day so the spacing below survives between bursts.
-- Spacing between walks: 45 s up to 2,000 held, 2 min up to 8,000, 6 min up to 20,000, 20 min above, doubling while walks
-- do not finish clean (a wallet too large for the chain script must not be asked every minute).
-- Settled = a clean walk that STARTED after the last event (dispatched_at), or one stamped 3 minutes after it.
--
-- fill_recent_arrivals() names how what just arrived got here (price paid, pulled from a pack) as soon as the sale or the
-- opening is on file. It only calls fill_acquisitions_for_moments(), which writes nothing it cannot prove.
--
-- Revert: revert the route commit and its vercel.json cron; then DROP FUNCTION public.queue_wallet_changes(jsonb),
--   public.claim_wallet_change_walks(integer), public.fill_recent_arrivals(integer); DROP TABLE public.wallet_change_queue;
--   DELETE FROM public.event_cursor WHERE id = 'wallet_changes';
--   DELETE FROM public.pipeline_cadence_watchlist WHERE pipeline = 'wallet-changes';

CREATE TABLE public.wallet_change_queue (
  wallet text NOT NULL,
  collection_id uuid NOT NULL,
  last_event_at timestamptz NOT NULL,
  events integer NOT NULL DEFAULT 0,
  dispatched_at timestamptz,
  attempts integer NOT NULL DEFAULT 0,
  PRIMARY KEY (wallet, collection_id)
);
ALTER TABLE public.wallet_change_queue ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wallet_change_queue FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.wallet_change_queue TO service_role;
COMMENT ON TABLE public.wallet_change_queue IS 'Saved or followed wallets whose holdings changed on chain, per collection, and when their last walk was sent. Kept one day. Service role only.';

CREATE OR REPLACE FUNCTION public.queue_wallet_changes(p_events jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $f$
DECLARE v_out jsonb; v_w text;
BEGIN
  -- p_events: [{w, slug, kind: 'moment' | 'pack', in, out, at}], one row per wallet, collection and kind
  CREATE TEMP TABLE _wc ON COMMIT DROP AS
  SELECT e.w, c.id AS cid, e.slug, e.kind, e."in" AS n_in, e."out" AS n_out, e.at
    FROM jsonb_to_recordset(p_events) AS e(w text, slug text, kind text, "in" int, "out" int, at timestamptz)
    JOIN public.collections c ON c.slug = e.slug
   WHERE e.w ~ '^0x[0-9a-f]{16}$' AND e.kind IN ('moment', 'pack') AND e.at IS NOT NULL
     AND (EXISTS (SELECT 1 FROM public.saved_wallets s WHERE lower(s.wallet_addr) = e.w) -- solana-lower: flow-only (e.w is 0x + 16 hex)
       OR EXISTS (SELECT 1 FROM public.followed_wallets f WHERE lower(f.wallet_addr) = e.w)); -- solana-lower: flow-only (as above)

  INSERT INTO public.wallet_change_queue AS q (wallet, collection_id, last_event_at, events)
  SELECT w, cid, max(at), sum(coalesce(n_in, 0) + coalesce(n_out, 0)) FROM _wc WHERE kind = 'moment' GROUP BY w, cid
  ON CONFLICT (wallet, collection_id) DO UPDATE
     SET last_event_at = greatest(q.last_event_at, excluded.last_event_at), events = q.events + excluded.events;

  -- A pack that arrived may be a gift or a reward, which no sale record names: ask Dapper's index what the wallet holds
  -- (at most once an hour per wallet, inside the function).
  FOR v_w IN SELECT DISTINCT w FROM _wc WHERE kind = 'pack' AND n_in > 0 LOOP
    PERFORM public.request_wallet_pack_sync(v_w);
  END LOOP;
  -- All Day openings are read by their own half-hourly job (jobid 20): run it now.
  IF EXISTS (SELECT 1 FROM _wc WHERE kind = 'pack' AND slug = 'nfl_all_day' AND n_out > 0) THEN
    PERFORM net.http_get(
      url := 'https://bxcqstmqfzmuolpuynti.supabase.co/functions/v1/ingest-allday-pack-opens?mode=forward',
      headers := jsonb_build_object('x-rpc-gate-key', public.cron_gate_key('ingest-allday-pack-opens')),
      timeout_milliseconds := 90000);
  END IF;

  DELETE FROM public.wallet_change_queue WHERE last_event_at < now() - interval '1 day';
  SELECT jsonb_build_object(
    'wallets', count(DISTINCT w),
    'moments', coalesce(jsonb_agg(DISTINCT slug) FILTER (WHERE kind = 'moment'), '[]'::jsonb),
    'packs', coalesce(jsonb_agg(DISTINCT slug) FILTER (WHERE kind = 'pack'), '[]'::jsonb)) INTO v_out FROM _wc;
  DROP TABLE _wc;
  RETURN v_out;
END $f$;

CREATE OR REPLACE FUNCTION public.claim_wallet_change_walks(p_limit integer DEFAULT 6)
RETURNS TABLE (wallet text, collection_slug text, held integer, attempt integer)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $f$
#variable_conflict use_column
BEGIN
  RETURN QUERY
  WITH s AS (
    SELECT q.wallet, q.collection_id, q.last_event_at, q.dispatched_at, q.attempts, k.last_clean_walk_at AS walked,
           coalesce(k.observed_count, 0) AS n
      FROM public.wallet_change_queue q
      LEFT JOIN public.wmc_clean_walks k ON k.wallet_address = q.wallet AND k.collection_id = q.collection_id
  ), due AS (
    SELECT s.wallet, s.collection_id, s.n,
           CASE WHEN s.dispatched_at IS NULL OR s.walked > s.dispatched_at THEN 1 ELSE s.attempts + 1 END AS next_attempt
      FROM s
     WHERE NOT coalesce(s.dispatched_at >= s.last_event_at AND s.walked > s.dispatched_at, false)
       AND NOT coalesce(s.walked > s.last_event_at + interval '3 minutes', false)
       AND (s.dispatched_at IS NULL OR s.dispatched_at < now()
            - CASE WHEN s.n > 20000 THEN interval '20 minutes' WHEN s.n > 8000 THEN interval '6 minutes'
                   WHEN s.n > 2000 THEN interval '2 minutes' ELSE interval '45 seconds' END
              -- one retry keeps the spacing; after that each unfinished walk doubles it, up to 64 times
              * CASE WHEN s.walked > s.dispatched_at THEN 1 ELSE power(2, least(greatest(s.attempts - 1, 0), 6)) END)
     ORDER BY s.dispatched_at NULLS FIRST, s.last_event_at, s.wallet
     LIMIT greatest(coalesce(p_limit, 6), 0)
  ), claimed AS (
    UPDATE public.wallet_change_queue q SET dispatched_at = now(), attempts = due.next_attempt
      FROM due WHERE q.wallet = due.wallet AND q.collection_id = due.collection_id
    RETURNING q.wallet, q.collection_id, due.n, q.attempts
  )
  SELECT claimed.wallet, c.slug::text, claimed.n::int, claimed.attempts
    FROM claimed JOIN public.collections c ON c.id = claimed.collection_id ORDER BY claimed.n, claimed.wallet;
END $f$;

CREATE OR REPLACE FUNCTION public.fill_recent_arrivals(p_minutes integer DEFAULT 30)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $f$
DECLARE r record; v jsonb; v_groups int := 0; v_filled int := 0; v_open int := 0;
BEGIN
  FOR r IN
    SELECT b.wallet, b.collection_id, (array_agg(b.moment_id ORDER BY b.found_at DESC))[1:300] AS ids
      FROM public.binder_arrivals b
     WHERE b.found_at > now() - make_interval(mins => least(greatest(coalesce(p_minutes, 30), 1), 1440))
       AND NOT EXISTS (SELECT 1 FROM public.moment_acquisitions m
                        WHERE m.nft_id = b.moment_id AND m.wallet = b.wallet AND m.collection_id = b.collection_id
                          AND m.acquisition_method IS DISTINCT FROM 'unknown')
     GROUP BY b.wallet, b.collection_id ORDER BY max(b.found_at) DESC LIMIT 20
  LOOP
    v := public.fill_acquisitions_for_moments(r.wallet, r.collection_id, r.ids);
    v_groups := v_groups + 1;
    v_open := v_open + cardinality(r.ids);
    v_filled := v_filled + coalesce(jsonb_array_length(v -> 'filled_ids'), 0);
  END LOOP;
  RETURN jsonb_build_object('groups', v_groups, 'asked', v_open, 'filled', v_filled);
END $f$;

REVOKE EXECUTE ON FUNCTION public.queue_wallet_changes(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.claim_wallet_change_walks(integer) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.fill_recent_arrivals(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.queue_wallet_changes(jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_wallet_change_walks(integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.fill_recent_arrivals(integer) TO service_role;

INSERT INTO public.pipeline_cadence_watchlist (pipeline, max_silent_minutes, severity, notes, is_active, max_minutes_without_success)
VALUES ('wallet-changes', 15, 'medium', 'Vercel cron every minute (/api/cron/wallet-changes): saved and followed wallets re-read when the chain shows a change. Backstop: the 12 h wave and the check on visit.', true, 30)
ON CONFLICT (pipeline) DO NOTHING;
