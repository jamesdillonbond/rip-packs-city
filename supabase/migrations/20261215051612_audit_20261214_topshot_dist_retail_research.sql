-- audit_20261214_topshot_dist_retail_research — 2026-12-14 ~9:30 PM PT (Cowork cloud; Trevor: "Research online for the
-- pack price. We need to have this done for everyone and get full coverage"; 8:51 PM PT "Proceed").
--
-- 1. match_wallet_reconstructed_rips v2: a candidate drop must have a KNOWN slot count equal to the burst's pull count.
--    First run (68 saved wallets, 56,767 bursts, 8:56 PM PT): drops with no slot count and no start in Dapper's record
--    acted as wildcards -- Starter Pack (Release 3) was the best match for 550 bursts of 1 to 28 Moments from 2021 to
--    2026, Cleveland Cavaliers Pack February for 295 -- naming packs they never were. Backtest (4,000 known Top Shot
--    opens), price_prob >= 0.7: 2,716 priced, 2,458 (90.5 %) right, vs 2,795 / 2,555 (91.4 %) with wildcards, whose
--    harm a backtest of modern packs cannot see (they all carry slots).
-- 2. topshot_dist_retail_research: a price for a Top Shot drop Dapper's records carry none for. Two bases, each row says
--    which: 'online' (an NBA Top Shot blog post, URL in source) and 'siblings' (every priced drop of the same series
--    agrees; a Base Set release takes the price both neighbouring releases share). is_reward = the series is $0.
--    Read by get_wallet_pack_history v42 for reconstructed opens only (cost labelled an estimate). slots / start_time:
--    the series' slot count and start when every sibling agrees, so the matcher (v2) can still weigh a drop whose own
--    record has none -- without letting it match any burst at any time.
--    Online, 2026-12-14: Team Packs 2024-02-28 "$2.00 Team Packs", 2 Moments (blog.nbatopshot.com/posts/team-packs-remixed)
--    -- 29 of 30 "<Team> Pack February" drops already carry $2; Base Set packs "$9 USD" in 2021
--    (blog.nbatopshot.com/posts/reserving-packs, /posts/base-set-pack-pre-order). Searches for Starter Pack (Release 3),
--    Chance Hit packs, NBA / WNBA Stars 2025, Base Set (Series 1, Releases 2-5) found no price: left unpriced.
--
-- Revert: DROP TABLE public.topshot_dist_retail_research (after reverting get_wallet_pack_history to v41);
--         re-apply match_wallet_reconstructed_rips from 20261215045317.
-- anon-exec: unchanged (match_wallet_reconstructed_rips) — CREATE OR REPLACE of an existing fn; ACL preserved (REVOKEd in 20261215045317).

SET LOCAL lock_timeout = '3s';

CREATE TABLE IF NOT EXISTS public.topshot_dist_retail_research (
  dist_id       text        PRIMARY KEY,
  retail_usd    numeric,
  is_reward     boolean     NOT NULL DEFAULT false,
  slots         integer,
  start_time    timestamptz,
  basis         text        NOT NULL CHECK (basis IN ('online', 'siblings')),
  source        text        NOT NULL,
  researched_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.topshot_dist_retail_research IS
  'Researched retail for Top Shot drops Dapper''s records carry no price for (basis online = a cited page, siblings = every priced drop of the same series agrees). Read by get_wallet_pack_history (v42) for reconstructed opens only.';
ALTER TABLE public.topshot_dist_retail_research ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.topshot_dist_retail_research FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.topshot_dist_retail_research TO service_role;

WITH d AS (
  SELECT pd.dist_id, pd.title,
         coalesce(public.pack_retail_usd(pd.metadata->>'retail_price_usd', pd.title), nullif(apm.retail_usd, 0)) AS r,
         CASE WHEN pd.metadata->>'number_of_pack_slots' ~ '^\d+$' THEN (pd.metadata->>'number_of_pack_slots')::int END AS slots,
         CASE WHEN pg_input_is_valid(pd.metadata->>'start_time', 'timestamptz') THEN (pd.metadata->>'start_time')::timestamptz END AS st
  FROM public.pack_distributions pd
  LEFT JOIN public.atlas_pack_market apm ON apm.dist_id = pd.dist_id AND apm.product = 'nba'
  WHERE pd.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
), st AS (
  SELECT d.*,
         CASE WHEN d.title ~ ' Pack February$'                THEN ' Pack February'
              WHEN d.title ~ ' Pack \(Summer 2024\)$'        THEN ' Pack (Summer 2024)'
              WHEN d.title ~ ' 2023 NBA Playoffs '            THEN '2023 NBA Playoffs'
              WHEN d.title ~ ' Honors \(Series 2024-25\)$'   THEN 'Honors (Series 2024-25)'
              WHEN d.title ~ '^Signature Victory: '           THEN 'Signature Victory'
              WHEN d.title ~ ' Single Moment Pack$'           THEN ' Single Moment Pack'
         END AS stem
  FROM d
), agree AS (
  SELECT stem, min(r) AS r,
         -- the series' slot count / start, only when every sibling that carries one agrees
         CASE WHEN min(slots) = max(slots) THEN min(slots) END AS slots,
         CASE WHEN min(st) = max(st) THEN min(st) END AS st
  FROM st WHERE stem IS NOT NULL AND r IS NOT NULL
  GROUP BY stem HAVING min(r) = max(r) AND count(*) >= 3
)
INSERT INTO public.topshot_dist_retail_research (dist_id, retail_usd, is_reward, slots, start_time, basis, source)
SELECT st.dist_id, a.r, a.r = 0, a.slots, a.st,
       CASE WHEN st.stem = ' Pack February' THEN 'online' ELSE 'siblings' END,
       CASE WHEN st.stem = ' Pack February'
            THEN 'https://blog.nbatopshot.com/posts/team-packs-remixed ("All 30 NBA teams will have $2.00 Team Packs", 2024-02-28); every priced sibling agrees'
            ELSE 'every priced drop titled "…' || trim(st.stem) || '" (' || (SELECT count(*) FROM st s2 WHERE s2.stem = st.stem AND s2.r IS NOT NULL) || ') is $' || a.r END
FROM st JOIN agree a ON a.stem = st.stem
WHERE st.r IS NULL
ON CONFLICT (dist_id) DO NOTHING;

-- Base Set (Series 1, Release 8): Releases 6, 7 and 9 are all $9 (Dapper's record, UFix64) -- a release between two
-- agreeing neighbours takes their price. Releases 2-5 sit between $12 (Release 1) and $9 (Release 6): left unpriced.
INSERT INTO public.topshot_dist_retail_research (dist_id, retail_usd, is_reward, slots, basis, source)
SELECT pd.dist_id, 9, false, 5, 'siblings',
       'Base Set (Series 1) Releases 6, 7 and 9 are $9 in Dapper''s record; Release 8 sits between them. Base Set packs "$9 USD" (https://blog.nbatopshot.com/posts/reserving-packs)'
FROM public.pack_distributions pd
WHERE pd.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd' AND pd.title = 'Base Set (Series 1, Release 8)'
  AND public.pack_retail_usd(pd.metadata->>'retail_price_usd', pd.title) IS NULL
ON CONFLICT (dist_id) DO NOTHING;

DO $assert$ BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.match_wallet_reconstructed_rips(text)'::regprocedure)
     NOT IN ('8dcb0004eb63c14ed8925ba7ff85d012', '64d81503c31adbe2bebee85075a245f0') THEN
    RAISE EXCEPTION 'match_wallet_reconstructed_rips drifted -- re-read the live body before replacing';
  END IF;
END $assert$;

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
    -- v2: slot count / start / price from topshot_dist_retail_research where Dapper's record has none
    SELECT pd.dist_id, pd.title,
           coalesce(CASE WHEN pd.metadata->>'number_of_pack_slots' ~ '^\d+$' THEN (pd.metadata->>'number_of_pack_slots')::int END,
                    rs.slots) AS slots,
           coalesce(CASE WHEN pg_input_is_valid(pd.metadata->>'start_time', 'timestamptz') THEN (pd.metadata->>'start_time')::timestamptz
                         WHEN pd.metadata->>'start_time' ~ '^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d \+0000'
                           THEN left(pd.metadata->>'start_time', 19)::timestamp AT TIME ZONE 'UTC' END,
                    rs.start_time) AS st,
           CASE WHEN pd.title ILIKE '%trade ticket%' THEN 'ticket:' || coalesce(public.pack_retail_usd(pd.metadata->>'retail_price_usd')::text, '?')
                ELSE coalesce(public.pack_retail_usd(pd.metadata->>'retail_price_usd', pd.title)::text,
                              rs.retail_usd::text, '?') END AS price_key
    FROM public.pack_distributions pd
    LEFT JOIN public.topshot_dist_retail_research rs ON rs.dist_id = pd.dist_id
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
    -- v2 (2026-12-14): the drop's slot count must be KNOWN and equal the burst's. A drop with no slot count
    -- matched bursts of any size (1 to 28 Moments, 2021-2026 -- Starter Pack (Release 3) took 550), so it
    -- named packs that were never it. Backtest: priced-right 90.5 % at the same 0.7 bar.
    AND d.slots = b.n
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
