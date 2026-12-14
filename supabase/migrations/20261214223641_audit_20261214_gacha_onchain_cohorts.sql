-- audit_20261214_gacha_onchain_cohorts
--
-- 2026-12-14 (Claude Code cloud; Trevor 12-13 ~6:40 PM PT: "On-chain returns only"; 12-14: "Build it inert now").
-- Storage for the PUBLIC on-chain gacha returns board, Courtyard first (docs/strategy/features/gacha-and-vaulted-cards.md).
-- PUBLIC POLYGON DATA ONLY: every row is an aggregate of public chain records read through Dune. Nothing here holds
-- platform API data, card names, card values, odds, wallet addresses or transaction hashes.
--
--   Writer:  /api/cron/gacha-onchain-cohorts-dune (Dune saved query, lib/dune/gacha-onchain-cohorts.ts), service role.
--   Reader:  v_insights_gacha_onchain_weekly (security_invoker) → /api/public/insights/gacha + /insights/gacha.
--
-- INERT AT SHIP: the Dune query is not yet saved/verified (the Dune connector was signed out 12-14), so the lane's
-- dune_budget_allocation row is created DISABLED and the table starts empty. The board renders its "no closed
-- week yet" state until the first verified run lands.
--
-- One row per (platform, path, pull_date, price_usd). A pull date is only written once it is CLOSED (≥ 8 days old),
-- so its 7-day sell-back window is complete; re-runs upsert the same values.
--   path 'pack_contract'        USDC-paid pack-contract pulls: the only rows in any return figure.
--   path 'pack_contract_unpaid' pack-contract pulls with no on-chain USDC: card count only (price_usd 0).
--   path 'relayer'              relayer-path pulls (payment only partly on-chain): card count only (price_usd 0).
--
-- REVERT:
--   DROP VIEW IF EXISTS public.v_insights_gacha_onchain_weekly;
--   DROP TABLE IF EXISTS public.gacha_onchain_cohorts;
--   DELETE FROM public.dune_budget_allocation WHERE pipeline = 'gacha-onchain-cohorts-dune';
SET LOCAL lock_timeout = '3s';

CREATE TABLE IF NOT EXISTS public.gacha_onchain_cohorts (
  platform           text          NOT NULL CHECK (platform IN ('courtyard')),
  chain              text          NOT NULL CHECK (chain IN ('polygon')),
  path               text          NOT NULL CHECK (path IN ('pack_contract', 'pack_contract_unpaid', 'relayer')),
  pull_date          date          NOT NULL,
  price_usd          numeric(10,2) NOT NULL CHECK (price_usd >= 0),
  cards_pulled       integer       NOT NULL CHECK (cards_pulled >= 0),
  usdc_paid          numeric(14,2) CHECK (usdc_paid >= 0),
  cards_sold_back_7d integer       CHECK (cards_sold_back_7d >= 0 AND cards_sold_back_7d <= cards_pulled),
  usdc_back_7d       numeric(14,2) CHECK (usdc_back_7d >= 0),
  dune_query_id      text,
  dune_execution_id  text,
  computed_at        timestamptz   NOT NULL DEFAULT now(),
  PRIMARY KEY (platform, path, pull_date, price_usd),
  -- return rows carry every money column; count-only rows carry none (never a fabricated 0)
  CONSTRAINT gacha_onchain_cohorts_shape_chk CHECK (
    (path = 'pack_contract' AND price_usd > 0 AND usdc_paid IS NOT NULL AND cards_sold_back_7d IS NOT NULL AND usdc_back_7d IS NOT NULL)
    OR (path <> 'pack_contract' AND price_usd = 0 AND usdc_paid IS NULL AND cards_sold_back_7d IS NULL AND usdc_back_7d IS NULL)
  )
);
COMMENT ON TABLE public.gacha_onchain_cohorts IS
  'Courtyard pull cohorts from PUBLIC Polygon records (Dune): per pull date x path x price, cards pulled, USDC paid, '
  'cards sold back within 7 days and USDC paid back. No platform API data. Writer: /api/cron/gacha-onchain-cohorts-dune. audit_20261214.';

ALTER TABLE public.gacha_onchain_cohorts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.gacha_onchain_cohorts FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.gacha_onchain_cohorts TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.gacha_onchain_cohorts TO service_role;
CREATE POLICY gacha_onchain_cohorts_read ON public.gacha_onchain_cohorts FOR SELECT TO anon, authenticated USING (true);

-- Board view: one row per (platform, path, week, price). Weeks start Monday (date_trunc). A week is complete when it
-- holds 7 pull dates; the board's headline uses the latest COMPLETE week only.
CREATE VIEW public.v_insights_gacha_onchain_weekly WITH (security_invoker = on) AS
SELECT
  c.platform,
  c.path,
  (date_trunc('week', c.pull_date::timestamp))::date AS week_start,
  c.price_usd,
  count(DISTINCT c.pull_date)::int                    AS days,
  max(c.pull_date)                                    AS last_pull_date,
  sum(c.cards_pulled)::bigint                         AS cards_pulled,
  sum(c.usdc_paid)                                    AS usdc_paid,
  sum(c.cards_sold_back_7d)::bigint                   AS cards_sold_back_7d,
  sum(c.usdc_back_7d)                                 AS usdc_back_7d,
  max(c.computed_at)                                  AS computed_at
FROM public.gacha_onchain_cohorts c
GROUP BY 1, 2, 3, 4;
COMMENT ON VIEW public.v_insights_gacha_onchain_weekly IS
  'Public board read for /insights/gacha: gacha_onchain_cohorts by Monday week. security_invoker. audit_20261214.';
REVOKE ALL ON public.v_insights_gacha_onchain_weekly FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.v_insights_gacha_onchain_weekly TO anon, authenticated, service_role;

INSERT INTO public.dune_budget_allocation (pipeline, reserved_datapoints, cap_datapoints, min_start_datapoints, enabled, note)
VALUES (
  'gacha-onchain-cohorts-dune', 0, 100000, 0, false,
  '2026-12-14 (Claude Code): Courtyard on-chain pull cohorts for /insights/gacha. DISABLED until the saved Dune query '
  'reproduces the 12-05 cohort (9297858) within ~2 % and its per-run credits are read back (target 1-3 credits/run, '
  'one-time backfill of up to 60 days under ~80 credits). Enable = go-live. REVERT: delete this row.'
)
ON CONFLICT (pipeline) DO NOTHING;
