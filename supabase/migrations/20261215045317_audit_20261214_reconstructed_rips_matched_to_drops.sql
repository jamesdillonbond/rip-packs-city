-- audit_20261214_reconstructed_rips_matched_to_drops — 2026-12-14 ~8:20 PM PT (Cowork cloud;
-- Trevor: "Research online for the pack price. We need to have this done for everyone and get full coverage").
--
-- WHY: a Top Shot pack opened with no pack NFT (custodial, 2020 → today) is reconstructed from its delivery
-- burst (wallet_reconstructed_rips: 56,767 rows on 68 saved wallets) with NO distribution, so the binder
-- showed "pack (no pack NFT, reconstructed)" and no cost. Dapper's drop records (pack_distributions:
-- retail, start, slots) and each drop's edition pool with counts (topshot_atlas_dist_editions) are already
-- here, so the drop a burst came from can be ESTIMATED.
--
-- METHOD (measured before shipping): for each candidate drop that holds the burst's editions (one miss
-- allowed for 3+ pulls), has the burst's pull count as its slot count, and started before the open (up to
-- 3 days late, penalised), score = Σ ln(count of the edition in the drop) − k·ln(drop size) + ln(drop size)
-- (the chance a random pack of that drop yields these editions, times the drop's share of packs). Candidates
-- are grouped by what they COST (retail, or Trade Tickets, or unknown); the group's share of the
-- likelihood is price_prob. Backtest on 4,000 Top Shot pack-NFT opens with a known drop (pulls named,
-- opened since 2026-06-15): 3,868 matched; at price_prob ≥ 0.7, 3,202 priced and 2,942 (91.9 %) priced
-- right; at ≥ 0.9, 2,554 and 94.9 %. The reader shows an estimate only at ≥ 0.7, labelled estimated.
--
-- WHAT:
--   1. topshot_dist_pool_weights — (dist, set, play) → copies in the drop (latest Atlas fetch per edition,
--      parallels summed); refresh_topshot_dist_pool_weights() rebuilds it (write first, delete stale).
--   2. wallet_reconstructed_rip_dists — the best drop per reconstructed burst + price_prob + candidates.
--   3. match_wallet_reconstructed_rips(wallet) and match_saved_wallet_reconstructed_rips() (daily cron,
--      after rebuild_saved_wallet_reconstructed_rips at 10:37 UTC).
--
-- Revert: SELECT cron.unschedule('rpc-match-reconstructed-rips'); DROP FUNCTION public.match_saved_wallet_reconstructed_rips();
--         DROP FUNCTION public.match_wallet_reconstructed_rips(text); DROP FUNCTION public.refresh_topshot_dist_pool_weights();
--         DROP TABLE public.wallet_reconstructed_rip_dists; DROP TABLE public.topshot_dist_pool_weights;
-- anon-exec: revoked (refresh_topshot_dist_pool_weights) — new function; REVOKE FROM PUBLIC, anon, authenticated below.
-- anon-exec: revoked (match_wallet_reconstructed_rips) — new function; REVOKE FROM PUBLIC, anon, authenticated below.
-- anon-exec: revoked (match_saved_wallet_reconstructed_rips) — new function; REVOKE FROM PUBLIC, anon, authenticated below.

SET LOCAL lock_timeout = '3s';

CREATE TABLE IF NOT EXISTS public.topshot_dist_pool_weights (
  dist_id      text        NOT NULL,
  set_id       integer     NOT NULL,
  play_id      integer     NOT NULL,
  w            numeric     NOT NULL,
  refreshed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (dist_id, set_id, play_id)
);
CREATE INDEX IF NOT EXISTS topshot_dist_pool_weights_edition ON public.topshot_dist_pool_weights (set_id, play_id);
COMMENT ON TABLE public.topshot_dist_pool_weights IS
  'Top Shot drop pools: copies of each (set, play) in each distribution (latest topshot_atlas_dist_editions fetch per Atlas edition, parallels summed). Feeds match_wallet_reconstructed_rips. Refreshed by refresh_topshot_dist_pool_weights().';
ALTER TABLE public.topshot_dist_pool_weights ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.topshot_dist_pool_weights FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.topshot_dist_pool_weights TO service_role;

CREATE TABLE IF NOT EXISTS public.wallet_reconstructed_rip_dists (
  wallet         text        NOT NULL,
  collection_id  uuid        NOT NULL REFERENCES public.collections(id),
  burst_id       text        NOT NULL,
  dist_id        text,
  price_prob     numeric,
  n_candidates   integer     NOT NULL DEFAULT 0,
  n_named        integer     NOT NULL DEFAULT 0,
  matched_at     timestamptz NOT NULL,
  PRIMARY KEY (wallet, collection_id, burst_id)
);
COMMENT ON TABLE public.wallet_reconstructed_rip_dists IS
  'Estimated drop of each reconstructed (no pack NFT) Top Shot pack open: best-scoring distribution and price_prob, the likelihood share of drops that cost the same (see migration 20261215042000). NULL dist_id = no candidate. Readers show the drop and its cost only at price_prob >= 0.7, labelled estimated.';
ALTER TABLE public.wallet_reconstructed_rip_dists ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wallet_reconstructed_rip_dists FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.wallet_reconstructed_rip_dists TO service_role;

CREATE OR REPLACE FUNCTION public.refresh_topshot_dist_pool_weights()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
SET statement_timeout TO '120s'
AS $function$
DECLARE
  v_started timestamptz := clock_timestamp();
  v_written int := 0;
  v_deleted int := 0;
BEGIN
  WITH latest AS (
    SELECT DISTINCT ON (dist_id, atlas_edition_id) dist_id, set_id, play_id, original_count
    FROM public.topshot_atlas_dist_editions
    WHERE set_id IS NOT NULL AND play_id IS NOT NULL
    ORDER BY dist_id, atlas_edition_id, fetched_at DESC
  ), agg AS (
    SELECT dist_id, set_id, play_id, sum(GREATEST(coalesce(original_count, 0), 0))::numeric AS w
    FROM latest GROUP BY 1, 2, 3
  ), ins AS (
    INSERT INTO public.topshot_dist_pool_weights (dist_id, set_id, play_id, w, refreshed_at)
    SELECT dist_id, set_id, play_id, w, v_started FROM agg WHERE w > 0
    ON CONFLICT (dist_id, set_id, play_id) DO UPDATE SET w = EXCLUDED.w, refreshed_at = EXCLUDED.refreshed_at
    RETURNING 1
  )
  SELECT count(*) INTO v_written FROM ins;

  DELETE FROM public.topshot_dist_pool_weights WHERE refreshed_at < v_started;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;

  RETURN jsonb_build_object('ok', true, 'written', v_written, 'retired', v_deleted);
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.refresh_topshot_dist_pool_weights() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_topshot_dist_pool_weights() TO postgres, service_role;

CREATE OR REPLACE FUNCTION public.match_wallet_reconstructed_rips(p_wallet text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
SET statement_timeout TO '300s'
AS $function$
DECLARE
  v_wallet  text := lower(trim(coalesce(p_wallet, '')));
  v_ts      uuid := '95f28a17-224a-4025-96ad-adf8a4c63bfd';
  v_started timestamptz := clock_timestamp();
  v_written int := 0;
  v_matched int := 0;
  v_confident int := 0;
  v_deleted int := 0;
BEGIN
  IF v_wallet = '' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'wallet required');
  END IF;

  CREATE TEMP TABLE IF NOT EXISTS _mrr_bursts (burst_id text PRIMARY KEY, opened_at timestamptz, n int) ON COMMIT DROP;
  CREATE TEMP TABLE IF NOT EXISTS _mrr_pulls (burst_id text, set_id int, play_id int) ON COMMIT DROP;
  CREATE TEMP TABLE IF NOT EXISTS _mrr_scored (burst_id text, dist_id text, price_key text, s float8) ON COMMIT DROP;
  TRUNCATE _mrr_bursts, _mrr_pulls, _mrr_scored;

  INSERT INTO _mrr_bursts
  SELECT burst_id, opened_at, moments_pulled
  FROM public.wallet_reconstructed_rips
  WHERE wallet = v_wallet AND collection_id = v_ts;

  -- each pull's (set, play): its mint (wallet_chain_mints), else the edition RPC has for it
  INSERT INTO _mrr_pulls
  SELECT b.burst_id, k.set_id, k.play_id
  FROM public.wallet_reconstructed_rips r
  JOIN _mrr_bursts b ON b.burst_id = r.burst_id
  CROSS JOIN LATERAL unnest(r.nft_ids) AS u(nft_id)
  CROSS JOIN LATERAL (
    SELECT coalesce(
      (SELECT cm.set_id || ':' || cm.play_id FROM public.wallet_chain_mints cm
        WHERE cm.collection_id = v_ts AND cm.nft_id = u.nft_id AND cm.set_id IS NOT NULL AND cm.play_id IS NOT NULL),
      (SELECT e.external_id FROM public.moments mo JOIN public.editions e ON e.id = mo.edition_id
        WHERE mo.collection_id = v_ts AND mo.nft_id = u.nft_id LIMIT 1),
      (SELECT w.edition_key FROM public.wallet_moments_cache w
        WHERE w.collection_id = v_ts AND w.moment_id = u.nft_id AND w.edition_key IS NOT NULL LIMIT 1)
    ) AS ext
  ) x
  CROSS JOIN LATERAL (
    SELECT split_part(x.ext, ':', 1)::int AS set_id,
           split_part(split_part(x.ext, ':', 2), ':', 1)::int AS play_id
  ) k
  WHERE r.wallet = v_wallet AND r.collection_id = v_ts
    AND x.ext ~ '^\d+:\d+';

  WITH np AS (
    SELECT burst_id, count(*) AS k FROM _mrr_pulls GROUP BY 1
  ), cand AS (
    SELECT p.burst_id, w.dist_id, count(*) AS hit, sum(ln(w.w)) AS slw
    FROM _mrr_pulls p
    JOIN public.topshot_dist_pool_weights w ON w.set_id = p.set_id AND w.play_id = p.play_id
    GROUP BY 1, 2
  ), tot AS (
    SELECT dist_id, sum(w) AS tot FROM public.topshot_dist_pool_weights GROUP BY 1
  ), d AS (
    SELECT pd.dist_id, pd.title,
           CASE WHEN pd.metadata->>'number_of_pack_slots' ~ '^\d+$' THEN (pd.metadata->>'number_of_pack_slots')::int END AS slots,
           CASE WHEN pg_input_is_valid(pd.metadata->>'start_time', 'timestamptz') THEN (pd.metadata->>'start_time')::timestamptz
                WHEN pd.metadata->>'start_time' ~ '^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d \+0000'
                  THEN left(pd.metadata->>'start_time', 19)::timestamp AT TIME ZONE 'UTC' END AS st,
           CASE WHEN pd.title ILIKE '%trade ticket%' THEN 'ticket:' || coalesce(public.pack_retail_usd(pd.metadata->>'retail_price_usd')::text, '?')
                ELSE coalesce(public.pack_retail_usd(pd.metadata->>'retail_price_usd', pd.title)::text, '?') END AS price_key
    FROM public.pack_distributions pd
    WHERE pd.collection_id = v_ts
  )
  INSERT INTO _mrr_scored
  SELECT b.burst_id, d.dist_id, d.price_key,
         c.slw + (n.k - c.hit) * ln(0.5) - n.k * ln(t.tot) + ln(t.tot)
           - CASE WHEN d.st > b.opened_at + interval '1 hour' THEN 3 ELSE 0 END
  FROM _mrr_bursts b
  JOIN np n ON n.burst_id = b.burst_id
  JOIN cand c ON c.burst_id = b.burst_id
  JOIN d ON d.dist_id = c.dist_id
  JOIN tot t ON t.dist_id = c.dist_id AND t.tot > 0
  WHERE c.hit >= n.k - CASE WHEN n.k >= 3 THEN 1 ELSE 0 END
    AND (d.slots IS NULL OR d.slots = b.n)
    AND (d.st IS NULL OR d.st <= b.opened_at + interval '3 days');

  WITH mx AS (
    SELECT burst_id, max(s) AS m, count(*) AS nc FROM _mrr_scored GROUP BY 1
  ), grp AS (
    SELECT sc.burst_id, sc.price_key, sum(exp(sc.s - mx.m)) AS pz, max(sc.s) AS best_s
    FROM _mrr_scored sc JOIN mx USING (burst_id) GROUP BY 1, 2
  ), z AS (
    SELECT burst_id, sum(pz) AS zz FROM grp GROUP BY 1
  ), bestgrp AS (
    SELECT DISTINCT ON (g.burst_id) g.burst_id, g.price_key, g.pz / z.zz AS prob
    FROM grp g JOIN z USING (burst_id)
    ORDER BY g.burst_id, g.pz DESC, g.best_s DESC
  ), bestdist AS (
    SELECT DISTINCT ON (sc.burst_id) sc.burst_id, sc.dist_id
    FROM _mrr_scored sc JOIN bestgrp bg ON bg.burst_id = sc.burst_id AND bg.price_key = sc.price_key
    ORDER BY sc.burst_id, sc.s DESC, sc.dist_id
  ), named AS (
    SELECT burst_id, count(*) AS k FROM _mrr_pulls GROUP BY 1
  ), ins AS (
    INSERT INTO public.wallet_reconstructed_rip_dists
      (wallet, collection_id, burst_id, dist_id, price_prob, n_candidates, n_named, matched_at)
    SELECT v_wallet, v_ts, b.burst_id, bd.dist_id, round(bg.prob::numeric, 4), coalesce(mx.nc, 0), coalesce(nm.k, 0), v_started
    FROM _mrr_bursts b
    LEFT JOIN bestgrp bg ON bg.burst_id = b.burst_id
    LEFT JOIN bestdist bd ON bd.burst_id = b.burst_id
    LEFT JOIN mx ON mx.burst_id = b.burst_id
    LEFT JOIN named nm ON nm.burst_id = b.burst_id
    ON CONFLICT (wallet, collection_id, burst_id) DO UPDATE
      SET dist_id = EXCLUDED.dist_id, price_prob = EXCLUDED.price_prob, n_candidates = EXCLUDED.n_candidates,
          n_named = EXCLUDED.n_named, matched_at = EXCLUDED.matched_at
    RETURNING dist_id, price_prob
  )
  SELECT count(*), count(dist_id), count(*) FILTER (WHERE price_prob >= 0.7)
    INTO v_written, v_matched, v_confident FROM ins;

  -- write first, then retire this wallet's rows this run did not write (bursts the rebuild retired)
  DELETE FROM public.wallet_reconstructed_rip_dists
   WHERE wallet = v_wallet AND matched_at < v_started;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;

  RETURN jsonb_build_object('ok', true, 'wallet', v_wallet, 'bursts', v_written, 'matched', v_matched,
                            'confident', v_confident, 'retired', v_deleted,
                            'ms', round(extract(epoch FROM clock_timestamp() - v_started) * 1000));
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.match_wallet_reconstructed_rips(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.match_wallet_reconstructed_rips(text) TO postgres, service_role;

CREATE OR REPLACE FUNCTION public.match_saved_wallet_reconstructed_rips()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_started timestamptz := clock_timestamp();
  w record;
  v_res jsonb;
  v_wallets int := 0;
  v_failed int := 0;
  v_bursts int := 0;
  v_confident int := 0;
  v_first_error text;
  v_pool jsonb;
BEGIN
  v_pool := public.refresh_topshot_dist_pool_weights();

  FOR w IN
    SELECT DISTINCT r.wallet FROM public.wallet_reconstructed_rips r
    WHERE r.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
    ORDER BY r.wallet
  LOOP
    BEGIN
      v_res := public.match_wallet_reconstructed_rips(w.wallet);
      v_wallets := v_wallets + 1;
      v_bursts := v_bursts + coalesce((v_res->>'bursts')::int, 0);
      v_confident := v_confident + coalesce((v_res->>'confident')::int, 0);
    EXCEPTION WHEN OTHERS THEN
      v_failed := v_failed + 1;
      v_first_error := coalesce(v_first_error, w.wallet || ': ' || left(SQLERRM, 200));
    END;
  END LOOP;

  INSERT INTO public.pipeline_runs (pipeline, started_at, finished_at, ok, rows_written, error, extra)
  VALUES ('match-reconstructed-rips', v_started, clock_timestamp(), v_failed = 0, v_bursts, v_first_error,
          jsonb_build_object('wallets', v_wallets, 'failed', v_failed, 'bursts', v_bursts,
                             'confident', v_confident, 'first_error', v_first_error, 'pool', v_pool));

  RETURN jsonb_build_object('ok', v_failed = 0, 'wallets', v_wallets, 'failed', v_failed,
                            'bursts', v_bursts, 'confident', v_confident, 'first_error', v_first_error);
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.match_saved_wallet_reconstructed_rips() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.match_saved_wallet_reconstructed_rips() TO postgres, service_role;

-- daily, 20 minutes after rebuild_saved_wallet_reconstructed_rips (jobid 620, 10:37 UTC = 2:37 AM PST)
SELECT cron.schedule('rpc-match-reconstructed-rips', '57 10 * * *',
                     $$SET statement_timeout = '900s'; SELECT public.match_saved_wallet_reconstructed_rips();$$);
