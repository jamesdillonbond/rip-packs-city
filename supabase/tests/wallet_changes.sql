-- DB invariant (2026-12-29): a saved wallet's binder follows the chain. Pins:
--   queue_wallet_changes(): keeps only wallets somebody saved or follows; one row per wallet and collection; a pack event
--     queues no binder walk; an arrived pack asks for the wallet's pack list, a left All Day pack runs its openings job.
--   claim_wallet_change_walks(): due until a walk that STARTED after the last event ended clean; spaced by size, doubling
--     while walks do not finish; a wallet never walked is due.
--   fill_recent_arrivals(): asks only for recent arrivals with no known origin, per wallet and collection.
-- The function DDL is VERBATIM from supabase/migrations/20261229184810_audit_20261229_wallet_changes_from_the_chain.sql; __tests__/db-invariants-drift-guard.test.ts fails CI on
-- drift. Runs in a rolled-back transaction.
BEGIN;
CREATE OR REPLACE FUNCTION pg_temp._eq(a text, b text, m text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF a IS DISTINCT FROM b THEN RAISE EXCEPTION 'ASSERT FAILED: % — got [%], want [%]', m, a, b; END IF; END $$;
CREATE SCHEMA IF NOT EXISTS net;
CREATE TABLE public.collections (id uuid, slug text);
CREATE TABLE public.saved_wallets (wallet_addr text);
CREATE TABLE public.followed_wallets (wallet_addr text);
CREATE TABLE public.wmc_clean_walks (wallet_address text, collection_id uuid, last_clean_walk_at timestamptz, observed_count int);
CREATE TABLE public.binder_arrivals (wallet text, collection_id uuid, moment_id text, found_at timestamptz);
CREATE TABLE public.moment_acquisitions (nft_id text, wallet text, collection_id uuid, acquisition_method text);
CREATE TABLE public._calls (what text);
CREATE FUNCTION public.request_wallet_pack_sync(p_wallet text, p_force boolean DEFAULT false) RETURNS jsonb LANGUAGE sql AS $$ INSERT INTO public._calls VALUES ('sync ' || p_wallet); SELECT '{}'::jsonb $$;
CREATE FUNCTION public.cron_gate_key(p text) RETURNS text LANGUAGE sql AS $$ SELECT 'k' $$;
CREATE FUNCTION net.http_get(url text, headers jsonb, timeout_milliseconds int) RETURNS bigint LANGUAGE sql AS $$ INSERT INTO public._calls VALUES ('http ' || split_part(url, '/v1/', 2)); SELECT 1::bigint $$;
CREATE FUNCTION public.fill_acquisitions_for_moments(p_wallet text, p_collection_id uuid, p_nft_ids text[]) RETURNS jsonb LANGUAGE sql AS $$ INSERT INTO public._calls VALUES ('fill ' || p_wallet || ' ' || array_to_string(p_nft_ids, ',')); SELECT jsonb_build_object('filled_ids', jsonb_build_array(p_nft_ids[1])) $$;
CREATE TABLE public.wallet_change_queue (
  wallet text NOT NULL,
  collection_id uuid NOT NULL,
  last_event_at timestamptz NOT NULL,
  events integer NOT NULL DEFAULT 0,
  dispatched_at timestamptz,
  attempts integer NOT NULL DEFAULT 0,
  PRIMARY KEY (wallet, collection_id)
);

-- >>> BEGIN verbatim queue_wallet_changes >>>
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
-- <<< END verbatim queue_wallet_changes <<<

-- >>> BEGIN verbatim claim_wallet_change_walks >>>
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
-- <<< END verbatim claim_wallet_change_walks <<<

-- >>> BEGIN verbatim fill_recent_arrivals >>>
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
-- <<< END verbatim fill_recent_arrivals <<<

DO $$
DECLARE c_ts constant uuid := '95f28a17-224a-4025-96ad-adf8a4c63bfd'; c_ad constant uuid := 'dee28451-5d62-409e-a1ad-a83f763ac070';
  w1 constant text := '0x1111111111111111'; w2 constant text := '0x2222222222222222'; w3 constant text := '0x3333333333333333';
  v jsonb;
BEGIN
  INSERT INTO public.collections VALUES (c_ts, 'nba_top_shot'), (c_ad, 'nfl_all_day');
  INSERT INTO public.saved_wallets VALUES (upper(w1)), (w1);
  UPDATE public.saved_wallets SET wallet_addr = '0X1111111111111111' WHERE wallet_addr <> w1;
  INSERT INTO public.followed_wallets VALUES (w2);
  v := public.queue_wallet_changes(jsonb_build_array(
    jsonb_build_object('w', w1, 'slug', 'nba_top_shot', 'kind', 'moment', 'in', 3, 'out', 0, 'at', now() - interval '20 seconds'),
    jsonb_build_object('w', w2, 'slug', 'nfl_all_day', 'kind', 'moment', 'in', 0, 'out', 1, 'at', now() - interval '10 seconds'),
    jsonb_build_object('w', w3, 'slug', 'nba_top_shot', 'kind', 'moment', 'in', 1, 'out', 0, 'at', now()),
    jsonb_build_object('w', w1, 'slug', 'nba_top_shot', 'kind', 'pack', 'in', 1, 'out', 0, 'at', now()),
    jsonb_build_object('w', w3, 'slug', 'nfl_all_day', 'kind', 'pack', 'in', 1, 'out', 1, 'at', now())));
  PERFORM pg_temp._eq(v->>'wallets', '2', 'only saved and followed wallets');
  PERFORM pg_temp._eq(v->>'moments', '["nba_top_shot", "nfl_all_day"]', 'collections whose items moved');
  PERFORM pg_temp._eq(v->>'packs', '["nba_top_shot"]', 'collections whose packs moved, for a kept wallet');
  PERFORM pg_temp._eq((SELECT string_agg(right(wallet, 1) || ':' || events, ',' ORDER BY wallet) FROM public.wallet_change_queue), '1:3,2:1', 'one row each; a pack queues no walk');
  PERFORM pg_temp._eq((SELECT string_agg(what, ',') FROM public._calls), 'sync ' || w1, 'an arrived pack asks for the pack list; a stranger''s All Day pack does nothing');
  TRUNCATE public._calls;
  PERFORM public.queue_wallet_changes(jsonb_build_array(jsonb_build_object('w', w2, 'slug', 'nfl_all_day', 'kind', 'pack', 'in', 0, 'out', 1, 'at', now())));
  PERFORM pg_temp._eq((SELECT string_agg(what, ',') FROM public._calls), 'http ingest-allday-pack-opens?mode=forward', 'a left All Day pack reads the openings now');
  PERFORM pg_temp._eq(public.queue_wallet_changes('[]'::jsonb)->>'wallets', '0', 'a quiet minute');
  -- a second event for the same wallet moves the time forward, never back
  PERFORM public.queue_wallet_changes(jsonb_build_array(jsonb_build_object('w', w1, 'slug', 'nba_top_shot', 'kind', 'moment', 'in', 1, 'out', 0, 'at', now() - interval '1 hour')));
  PERFORM pg_temp._eq((SELECT (last_event_at = now() - interval '20 seconds')::text || events FROM public.wallet_change_queue WHERE wallet = w1), 'true4', 'the latest event is kept');

  -- never walked: due at once, then spaced
  PERFORM pg_temp._eq((SELECT string_agg(right(wallet, 1) || collection_slug || attempt, ',' ORDER BY wallet) FROM public.claim_wallet_change_walks(6)), '1nba_top_shot1,2nfl_all_day1', 'both due');
  PERFORM pg_temp._eq((SELECT count(*)::text FROM public.claim_wallet_change_walks(6)), '0', 'not handed out twice inside the spacing');
  -- the walk has not finished: asked again after the spacing, then half as often
  UPDATE public.wallet_change_queue SET dispatched_at = now() - interval '50 seconds' WHERE wallet = w1;
  PERFORM pg_temp._eq((SELECT string_agg(attempt::text, ',') FROM public.claim_wallet_change_walks(6)), '2', 'second try after 45 s');
  UPDATE public.wallet_change_queue SET dispatched_at = now() - interval '50 seconds' WHERE wallet = w1;
  PERFORM pg_temp._eq((SELECT count(*)::text FROM public.claim_wallet_change_walks(6)), '0', 'the third waits twice as long');
  UPDATE public.wallet_change_queue SET dispatched_at = now() - interval '95 seconds' WHERE wallet = w1;
  PERFORM pg_temp._eq((SELECT string_agg(attempt::text, ',') FROM public.claim_wallet_change_walks(6)), '3', 'and then goes');
  -- finished clean after it was sent: settled
  UPDATE public.wallet_change_queue SET dispatched_at = now() - interval '15 seconds', last_event_at = now() - interval '20 seconds' WHERE wallet = w1;
  INSERT INTO public.wmc_clean_walks VALUES (w1, c_ts, now() - interval '5 seconds', 100);
  UPDATE public.wallet_change_queue SET dispatched_at = now() - interval '10 minutes', last_event_at = now() - interval '11 minutes' WHERE wallet = w1;
  UPDATE public.wmc_clean_walks SET last_clean_walk_at = now() - interval '9 minutes 50 seconds';
  PERFORM pg_temp._eq((SELECT count(*)::text FROM public.claim_wallet_change_walks(6) WHERE wallet = w1), '0', 'a clean walk that started after the event settles it');
  -- an event while that walk ran: the walk may have read the chain before it, so it is due again, as a first attempt
  UPDATE public.wallet_change_queue SET last_event_at = now() - interval '9 minutes 55 seconds' WHERE wallet = w1;
  PERFORM pg_temp._eq((SELECT string_agg(attempt::text, ',') FROM public.claim_wallet_change_walks(6) WHERE wallet = w1), '1', 'an event during the walk is not settled by it');
  -- somebody else's walk well after the event settles it too
  UPDATE public.wallet_change_queue SET dispatched_at = NULL, last_event_at = now() - interval '20 minutes' WHERE wallet = w1;
  PERFORM pg_temp._eq((SELECT count(*)::text FROM public.claim_wallet_change_walks(6) WHERE wallet = w1), '0', 'the ordinary wave settles it');
  -- spacing by size
  UPDATE public.wallet_change_queue SET last_event_at = now(), dispatched_at = now() - interval '5 minutes', attempts = 1 WHERE wallet = w1;
  UPDATE public.wmc_clean_walks SET last_clean_walk_at = now() - interval '4 minutes', observed_count = 9000;
  PERFORM pg_temp._eq((SELECT count(*)::text FROM public.claim_wallet_change_walks(6) WHERE wallet = w1), '0', '9,000 held: not yet at 5 minutes');
  UPDATE public.wmc_clean_walks SET observed_count = 7000;
  PERFORM pg_temp._eq((SELECT held::text FROM public.claim_wallet_change_walks(6) WHERE wallet = w1), '7000', '7,000 held: due at 5 minutes');
  -- the limit, longest waiting first
  UPDATE public.wallet_change_queue SET dispatched_at = NULL, last_event_at = now() - interval '1 minute';
  UPDATE public.wallet_change_queue SET last_event_at = now() - interval '2 minutes' WHERE wallet = w2;
  PERFORM pg_temp._eq((SELECT string_agg(right(wallet, 1), ',') FROM public.claim_wallet_change_walks(1)), '2', 'the longest waiting goes first');
  -- a day old: dropped
  UPDATE public.wallet_change_queue SET last_event_at = now() - interval '25 hours' WHERE wallet = w2;
  PERFORM public.queue_wallet_changes('[]'::jsonb);
  PERFORM pg_temp._eq((SELECT string_agg(right(wallet, 1), ',') FROM public.wallet_change_queue), '1', 'a day later the row goes');

  TRUNCATE public._calls;
  INSERT INTO public.binder_arrivals VALUES (w1, c_ts, 'a', now()), (w1, c_ts, 'b', now()), (w1, c_ts, 'old', now() - interval '2 hours'), (w1, c_ad, 'a', now()), (w2, c_ts, 'u', now());
  INSERT INTO public.moment_acquisitions VALUES ('a', w1, c_ts, 'marketplace'), ('u', w2, c_ts, 'unknown'), ('a', w2, c_ad, 'marketplace');
  PERFORM pg_temp._eq(public.fill_recent_arrivals(30)::text, '{"asked": 3, "filled": 3, "groups": 3}', 'three groups asked');
  PERFORM pg_temp._eq((SELECT string_agg(what, ',' ORDER BY what) FROM public._calls), 'fill ' || w1 || ' a,fill ' || w1 || ' b,fill ' || w2 || ' u', 'known origins and old arrivals are left alone');
  RAISE NOTICE '✓ wallet changes';
END $$;
ROLLBACK;
