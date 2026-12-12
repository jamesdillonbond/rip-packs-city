-- audit_20261211_candy_house_wallet_candidates_arm
--
-- Trevor, 2026-12-11 5:45 PM PT: "Keep going" (Candy roadmap, 12-11 block item 1). Twice now a Candy-owned wallet
-- ranked as Candy's #1 collector until someone noticed by hand: the October buyback wallet (Bh43uN…, found 11-08) and
-- the November–December one (8nD7st…, found 12-11, 20261212002631). The next buyback window will use another new
-- wallet. `check_candy_treasury_divergence` was written for this class and has NO caller (0 functions, 0 cron jobs,
-- 0 code references, measured 12-11).
--
-- WHAT A CANDIDATE IS (census only, no chain read): a Candy wallet that
--   * gained ≥ 500 census rows in the last 7 days,
--   * is not a known Candy wallet (candy_house_wallets), not in candy_holder_board_exclusions, and not already
--     reviewed (candy_wallet_reviews), and
--   * has no Candy sale (as buyer or seller), no listing, no offer and no pack trade.
-- Measured 12-11 ~5:55 PM PT before 8nD7st… was excluded it would have been the top row (4,463 new rows in 7 days).
--
-- ⚠ A CANDIDATE IS NOT A VERDICT — trace it on chain. Measured the same evening: the only other candidate,
-- J3XXFw… (894 cards, first seen 12-08, 0 trades), received its cards as 585 Core **CreateV2** mints in 9 minutes
-- (12-08 ~5:05 PM PT), fee payer Candy's 2K9BZn…, authority 7wixES… — a late migration minting a customer's legacy
-- 2022 Leadoff ICONs into their new Candy Wallet: a COLLECTOR. A buyback wallet instead receives Core **Transfer**s,
-- each signed by the card's previous owner (many different signers) with Candy paying the fee. So:
--   CreateV2 into the wallet (minted to it)            → collector  → candy_wallet_reviews verdict 'collector'
--   Transfer from many owners, Candy fee payer          → Candy's    → candy_holder_board_exclusions (candy_buyback /
--                                                                     candy_inventory), as 20261212002631 did
-- Either way the wallet leaves the candidate list, so the arm clears.
--
-- OBJECTS
--   * candy_wallet_reviews — a reviewed wallet's verdict (collector | candy_house), seeded with J3XXFw… (collector).
--   * candy_house_wallet_candidates — the current candidate list (rewritten each run: write first, then delete what
--     this run did not write).
--   * refresh_candy_house_wallet_candidates() — computes the list and writes metric candy_house_wallet_candidates to
--     rpc_trust_health_precompute. No exception handler: a killed run writes nothing, and the view reads a precompute
--     older than 24 h as 999 (breach), so a dead lane is visible.
--   * pg_cron rpc-candy-house-wallet-candidates '49 3,15 * * *' (7:49 AM / 7:49 PM PT; 12 h spacing so one missed run
--     never ages the precompute past 24 h). One statement. Measured cold ~22 s (~264k buffers, the 7-day slice of
--     wallet_moments_cache's Candy rows); the postgres role's 120 s budget covers it.
--   * v_rpc_trust_health gains ONE arm, candy_house_wallet_candidates (breach_at 1), inserted into the LIVE definition
--     by a DO block at the single anchor where the raw CTE closes (asserted to occur exactly once), the same method as
--     20261104155301. security_invoker re-asserted.
--
-- Rollback:
--   SELECT cron.unschedule('rpc-candy-house-wallet-candidates');
--   re-apply the live v_rpc_trust_health definition without the candy_house_wallet_candidates arm (DO block: remove the
--   text between the arm's UNION ALL and its catches literal), then ALTER VIEW public.v_rpc_trust_health SET (security_invoker = on);
--   DELETE FROM public.rpc_trust_health_precompute WHERE metric = 'candy_house_wallet_candidates';
--   DROP FUNCTION public.refresh_candy_house_wallet_candidates();
--   DROP TABLE public.candy_house_wallet_candidates; DROP TABLE public.candy_wallet_reviews;

CREATE TABLE public.candy_wallet_reviews (
  wallet_address text PRIMARY KEY,
  verdict text NOT NULL CHECK (verdict IN ('collector', 'candy_house')),
  reason text NOT NULL,
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  reviewed_by text NOT NULL,
  reviewed_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.candy_wallet_reviews ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.candy_wallet_reviews FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.candy_wallet_reviews TO service_role;
COMMENT ON TABLE public.candy_wallet_reviews IS
  'Candy wallets traced on chain after the candy_house_wallet_candidates arm flagged them. verdict collector = keep ranking it (e.g. a late migration minted to a customer: Core CreateV2 into the wallet); candy_house = Candy property, which also needs a candy_holder_board_exclusions row. 2026-12-11.';

INSERT INTO public.candy_wallet_reviews (wallet_address, verdict, reason, evidence, reviewed_by) VALUES
  ('J3XXFwQYBSUet7hKF1H6AQRbFJu2kstjWib3iqvsCj7a', 'collector',
   'Late Candy migration: 585 Core CreateV2 mints into this wallet in 9 minutes (12-08 ~5:05 PM PT), fee payer Candy 2K9BZn, authority 7wixES — a customer''s legacy ICONs minted to their new Candy Wallet, not cards moved in from other owners.',
   jsonb_build_object('measured_at','2026-12-11','census_cards',894,'first_seen','2026-12-08','top_set','2022 Leadoff ICONs (787)',
     'chain_txs',585,'instruction','CreateV2','fee_payer','2K9BZn (Candy)','authority','7wixES (Candy)',
     'market_activity',jsonb_build_object('sales',0,'listings',0)),
   'Cowork under Trevor''s request, 2026-12-11');

CREATE TABLE public.candy_house_wallet_candidates (
  wallet_address text PRIMARY KEY,
  new_rows_7d integer NOT NULL,
  total_rows integer NOT NULL,
  first_seen timestamptz,
  computed_at timestamptz NOT NULL
);
ALTER TABLE public.candy_house_wallet_candidates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.candy_house_wallet_candidates FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.candy_house_wallet_candidates TO service_role;
COMMENT ON TABLE public.candy_house_wallet_candidates IS
  'Candy wallets that look like Candy property from the census alone (>= 500 new rows in 7 d, no market activity, not known or reviewed). Written by refresh_candy_house_wallet_candidates(); count feeds the trust arm candy_house_wallet_candidates. Trace each on chain before acting (see the migration header). 2026-12-11.';

CREATE FUNCTION public.refresh_candy_house_wallet_candidates()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_run timestamptz := clock_timestamp();
  v_n integer;
BEGIN
  INSERT INTO public.candy_house_wallet_candidates (wallet_address, new_rows_7d, total_rows, first_seen, computed_at)
  SELECT r.wallet_address, r.new_7d,
         (SELECT count(*)::int FROM public.wallet_moments_cache w
           WHERE w.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'::uuid AND w.wallet_address = r.wallet_address),
         (SELECT min(w.created_at) FROM public.wallet_moments_cache w
           WHERE w.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'::uuid AND w.wallet_address = r.wallet_address),
         v_run
  FROM (
    SELECT w.wallet_address, count(*)::int AS new_7d
    FROM public.wallet_moments_cache w
    WHERE w.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'::uuid
      AND w.created_at > now() - interval '7 days'
    GROUP BY w.wallet_address
    HAVING count(*) >= 500
  ) r
  WHERE r.wallet_address NOT IN (SELECT h.wallet_address FROM public.candy_house_wallets h WHERE h.wallet_address IS NOT NULL)
    AND r.wallet_address NOT IN (SELECT x.wallet_address FROM public.candy_holder_board_exclusions x)
    AND r.wallet_address NOT IN (SELECT v.wallet_address FROM public.candy_wallet_reviews v)
    AND NOT EXISTS (SELECT 1 FROM public.sales s
                     WHERE s.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'::uuid
                       AND (s.buyer_address = r.wallet_address OR s.seller_address = r.wallet_address))
    AND NOT EXISTS (SELECT 1 FROM public.candy_listings l WHERE l.seller = r.wallet_address)
    AND NOT EXISTS (SELECT 1 FROM public.candy_offers o WHERE o.buyer = r.wallet_address)
    AND NOT EXISTS (SELECT 1 FROM public.candy_pack_sales p WHERE p.buyer = r.wallet_address OR p.seller = r.wallet_address)
  ON CONFLICT (wallet_address) DO UPDATE
    SET new_rows_7d = EXCLUDED.new_rows_7d, total_rows = EXCLUDED.total_rows,
        first_seen = EXCLUDED.first_seen, computed_at = EXCLUDED.computed_at;

  -- Write first, then retire only what this run did not write (R123 ordering).
  DELETE FROM public.candy_house_wallet_candidates WHERE computed_at < v_run;

  SELECT count(*)::int INTO v_n FROM public.candy_house_wallet_candidates;

  INSERT INTO public.rpc_trust_health_precompute (metric, value, computed_at, duration_ms)
  VALUES ('candy_house_wallet_candidates', v_n, now(),
          (extract(epoch FROM clock_timestamp() - v_run) * 1000)::int)
  ON CONFLICT (metric) DO UPDATE
    SET value = EXCLUDED.value, computed_at = EXCLUDED.computed_at, duration_ms = EXCLUDED.duration_ms;

  RETURN v_n;
END;
$fn$;

REVOKE ALL ON FUNCTION public.refresh_candy_house_wallet_candidates() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_candy_house_wallet_candidates() TO service_role;
COMMENT ON FUNCTION public.refresh_candy_house_wallet_candidates() IS
  'Candy house-wallet detector (2026-12-11): rewrites candy_house_wallet_candidates and the trust metric candy_house_wallet_candidates. Caller: pg_cron rpc-candy-house-wallet-candidates (49 3,15 * * *).';

DO $do$
DECLARE
  v_def text := pg_get_viewdef('public.v_rpc_trust_health'::regclass);
  v_anchor text := E'\n        )\n SELECT metric,\n    value,\n    breach_at,';
  v_arm text := E'\n        UNION ALL\n         SELECT ''candy_house_wallet_candidates''::text AS text,\n            COALESCE(( SELECT pre.value\n                   FROM pre\n                  WHERE (pre.metric = ''candy_house_wallet_candidates''::text)), (999)::numeric) AS "coalesce",\n            (1)::numeric AS "numeric",\n            ''CANDY HOUSE WALLETS (2026-12-11). Candy wallets that look like Candy property from the census: >= 500 new census rows in 7 days, no sale, listing, offer or pack trade, and not known (candy_house_wallets), excluded or reviewed (candy_wallet_reviews). Twice a Candy ICON-buyback wallet ranked as the #1 Candy collector (Bh43uN Oct, 8nD7st Nov-Dec: top owner of 449 editions, Top Fan on 615 player pages) until found by hand. List: candy_house_wallet_candidates. NOT A VERDICT - trace on chain: Core CreateV2 into the wallet (a late migration minted to a customer) = collector, add to candy_wallet_reviews; Core Transfers in from many owners with Candy paying the fee = Candy property, add to candy_holder_board_exclusions (see 20261212002631). 999 = the twice-daily lane (rpc-candy-house-wallet-candidates) has not written in 24 h.''::text AS text';
  v_count int;
BEGIN
  v_count := (length(v_def) - length(replace(v_def, v_anchor, ''))) / length(v_anchor);
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'v_rpc_trust_health anchor found % times (expected 1) — re-read the live view', v_count;
  END IF;
  IF strpos(v_def, '''candy_house_wallet_candidates''::text') > 0 THEN
    RAISE EXCEPTION 'arm candy_house_wallet_candidates already present';
  END IF;
  EXECUTE 'CREATE OR REPLACE VIEW public.v_rpc_trust_health AS ' || replace(v_def, v_anchor, v_arm || v_anchor);
  EXECUTE 'ALTER VIEW public.v_rpc_trust_health SET (security_invoker = on)';
END
$do$;

SELECT cron.schedule(
  'rpc-candy-house-wallet-candidates',
  '49 3,15 * * *',
  $cron$SELECT public.refresh_candy_house_wallet_candidates()$cron$
);
