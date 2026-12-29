// lib/dune/gacha-onchain-cohorts.ts
//
// The on-chain gacha returns board, Courtyard first (Trevor, 2026-12-13: "On-chain returns only").
// PUBLIC POLYGON DATA ONLY — no platform API (Courtyard ToS §11.1/§14.8; docs/strategy/features/gacha-and-vaulted-cards.md).
//
// One Dune query, saved (non-temp), run daily by /api/cron/gacha-onchain-cohorts-dune. It returns one row per
// (pull_date, path, price_usd) for a CLOSED pull window — every pull date is ≥ 8 days old, so its 7-day sell-back
// window has fully elapsed and a row never changes after it lands:
//
//   path 'pack_contract'         pulls minted in a tx sent to the pack contract and paid in USDC to the payment
//                                wallet in that same tx. price_usd = tx USDC ÷ cards minted in the tx. These rows are
//                                the ONLY rows the return figure uses.
//   path 'pack_contract_unpaid'  pack-contract pulls whose tx carries no USDC (paid off-chain, or free). Card count only.
//   path 'relayer'               pulls minted through the relayer contract. Its on-chain USDC covers only part of its
//                                pulls (its 7-day "return" measured 121 % on 12-05), so it is never in a return figure.
//                                Card count only.
//
// Sold back = the same card token moved to Courtyard (treasury or payment wallet) in a tx where the buyback router pays
// out USDC, on the pull date or within the 7 UTC days after it; USDC back per card = the router's USDC in that tx ÷ the
// cards it moved. (Definitions follow 9297858.)
//
// Saved as Dune query 9304703 (non-temp; GACHA_COHORTS_QUERY_ID). VERIFIED 2026-12-14 ~4 PM PT: its 2026-12-05
// pack-contract rows sum to exactly the 9297858 cohort (90,338 Cards · $1,102,676 paid · 86,616 sold back in 7 days ·
// $830,677 back → 75.3 %). A days_back=3 run cost 2.3 credits (medium engine). This constant mirrors the saved SQL;
// edit both together.

/** Card ERC-721 on Polygon. A pull mints a new token from 0x0 to the buyer. */
export const COURTYARD_CARD_CONTRACT = "0x251be3a17af4892035c37ebf5890f4a4d889dcad"

export const GACHA_PLATFORMS = ["courtyard"] as const
export type GachaPlatform = (typeof GACHA_PLATFORMS)[number]

export const GACHA_PATHS = ["pack_contract", "pack_contract_unpaid", "relayer"] as const
export type GachaPath = (typeof GACHA_PATHS)[number]

/**
 * The first pull date the board holds. Measured 2026-12-14 on the 60-day backfill: pulls before ~2026-10-26 show 0 %
 * sold back, because Courtyard's buybacks did not yet run through the router this query reads (10-26 pulls: 26 %,
 * 10-27 onward: 82–96 %). A 0 % there would be a false claim, so earlier dates are skipped, never written. 11-02 is the
 * first Monday after the router came on, so every week on the board is a whole one.
 */
export const COHORT_FLOOR = "2026-11-02"

/** Daily runs re-read this many closed pull dates (idempotent upserts); a backfill passes more. */
export const DAILY_DAYS_BACK = 3
export const MAX_DAYS_BACK = 60

/**
 * The saved Dune query (Dune SQL / Trino). `{{days_back}}` is a Dune number parameter (default 3); the route passes
 * it through dune-proxy's query_parameters. Addresses below are public contracts, not anything shown on the page.
 */
export const GACHA_COHORTS_SQL = `-- RPC: Courtyard on-chain pull cohorts (Polygon). Public chain data only.
-- One row per (pull_date, path, price_usd) for pull dates in [current_date - 7 - days_back, current_date - 8],
-- so every pull date's 7-day sell-back window (pull date .. pull date + 7, UTC days) has closed.
-- Definitions follow Dune 9297858 (the 2026-12-05 cohort check).
WITH bounds AS (
  SELECT
    date_add('day', 1 - CAST({{days_back}} AS integer), date_add('day', -8, current_date)) AS first_pull_date,
    date_add('day', -8, current_date) AS last_pull_date
),
mints AS (
  SELECT n.tx_hash, n.block_date AS pull_date, n.token_id
  FROM nft.transfers n CROSS JOIN bounds b
  WHERE n.blockchain = 'polygon'
    AND n.block_date BETWEEN b.first_pull_date AND b.last_pull_date
    AND n.contract_address = 0x251be3a17af4892035c37ebf5890f4a4d889dcad
    AND n."from" = 0x0000000000000000000000000000000000000000
),
pull_tx AS (
  SELECT t.hash AS tx_hash,
    CASE WHEN t."to" = 0x07d79f0f6879f4d555431573320236628d16083e THEN 'pack_contract' ELSE 'relayer' END AS path
  FROM polygon.transactions t CROSS JOIN bounds b
  WHERE t.block_date BETWEEN b.first_pull_date AND b.last_pull_date
    AND t."to" IN (0x07d79f0f6879f4d555431573320236628d16083e, 0x730f168c2f682cb077cca1dae12a389183f74aa1)
    AND t.hash IN (SELECT tx_hash FROM mints)
),
paid AS (
  -- buyer -> Courtyard (payment wallet or treasury) in USDC, 6 dp; the internal hop between the two is excluded
  SELECT u.evt_tx_hash AS tx_hash, sum(u.value) / 1e6 AS usdc
  FROM erc20_polygon.evt_Transfer u CROSS JOIN bounds b
  WHERE u.evt_block_date BETWEEN b.first_pull_date AND b.last_pull_date
    AND u.contract_address = 0x3c499c542cef5e3811e1192ce70d8cc03d5c3359
    AND u."to" IN (0x776023a4573bd972c4c3e2a76f611d3c2bef516e, 0x66dbff2ce099d19b4e8c5dc8b254ec7aeaf5e642)
    AND u."from" NOT IN (0x776023a4573bd972c4c3e2a76f611d3c2bef516e, 0x66dbff2ce099d19b4e8c5dc8b254ec7aeaf5e642)
    AND u.evt_tx_hash IN (SELECT tx_hash FROM pull_tx)
  GROUP BY 1
),
pulls AS (
  SELECT m.token_id, m.pull_date, p.path,
    COALESCE(pd.usdc, 0) / count(*) OVER (PARTITION BY m.tx_hash) AS paid_per_card
  FROM mints m JOIN pull_tx p ON p.tx_hash = m.tx_hash LEFT JOIN paid pd ON pd.tx_hash = m.tx_hash
),
bb_tx AS (
  -- buyback router pays USDC out in the same tx as the card moves back to Courtyard
  SELECT u.evt_tx_hash AS tx_hash, sum(u.value) / 1e6 AS usdc
  FROM erc20_polygon.evt_Transfer u CROSS JOIN bounds b
  WHERE u.evt_block_date BETWEEN b.first_pull_date AND date_add('day', 7, b.last_pull_date)
    AND u.contract_address = 0x3c499c542cef5e3811e1192ce70d8cc03d5c3359
    AND u."from" = 0x7c57a44474ddd74c055ae5ad08b3c9d22d64e50e
  GROUP BY 1
),
bb_card AS (
  SELECT n.token_id, n.block_date AS back_date, n.block_time,
    bt.usdc / count(*) OVER (PARTITION BY n.tx_hash) AS usdc_per_card
  FROM nft.transfers n JOIN bb_tx bt ON bt.tx_hash = n.tx_hash CROSS JOIN bounds b
  WHERE n.blockchain = 'polygon'
    AND n.block_date BETWEEN b.first_pull_date AND date_add('day', 7, b.last_pull_date)
    AND n.contract_address = 0x251be3a17af4892035c37ebf5890f4a4d889dcad
    AND n."to" IN (0x66dbff2ce099d19b4e8c5dc8b254ec7aeaf5e642, 0x776023a4573bd972c4c3e2a76f611d3c2bef516e)
),
first_back AS (
  SELECT p.token_id, min_by(bk.usdc_per_card, bk.block_time) AS back_usdc
  FROM pulls p
  JOIN bb_card bk ON bk.token_id = p.token_id
    AND bk.back_date BETWEEN p.pull_date AND date_add('day', 7, p.pull_date)
  WHERE p.path = 'pack_contract' AND p.paid_per_card > 0
  GROUP BY 1
)
SELECT CAST(p.pull_date AS varchar) AS pull_date, 'pack_contract' AS path, round(p.paid_per_card, 2) AS price_usd,
  count(*) AS cards_pulled, round(sum(p.paid_per_card), 2) AS usdc_paid,
  count(f.token_id) AS cards_sold_back_7d, round(COALESCE(sum(f.back_usdc), 0), 2) AS usdc_back_7d
FROM pulls p LEFT JOIN first_back f ON f.token_id = p.token_id
WHERE p.path = 'pack_contract' AND p.paid_per_card > 0
GROUP BY 1, 3
UNION ALL
SELECT CAST(pull_date AS varchar), CASE WHEN path = 'relayer' THEN 'relayer' ELSE 'pack_contract_unpaid' END, 0,
  count(*), CAST(NULL AS double), CAST(NULL AS bigint), CAST(NULL AS double)
FROM pulls
WHERE path = 'relayer' OR paid_per_card = 0
GROUP BY 1, 2
ORDER BY 1, 2, 3`

/** The saved query id, from env. `null` (unset or not numeric) keeps the lane inert. */
export function gachaCohortsQueryId(env: Record<string, string | undefined> = process.env): string | null {
  const v = env.GACHA_COHORTS_QUERY_ID?.trim()
  return v && /^\d+$/.test(v) ? v : null
}

/**
 * Days a run must ask for so the newest stored pull date and today's newest CLOSED one (8 days ago, UTC) leave no gap.
 * 2026-12-28: the lane sat on Dune's spent monthly credits from 12-14 to 01-14, and a run always asked for 3 days, so
 * the four weeks in between would never have been loaded. Never fewer than requested; MAX_DAYS_BACK still caps it.
 */
export function daysBackToCloseGap(requested: number, newestStored: string | null, now: Date): number {
  if (!newestStored) return requested
  const newest = Date.parse(`${newestStored.slice(0, 10)}T00:00:00Z`)
  if (!Number.isFinite(newest)) return requested
  const newestClosed = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - 8 * 86_400_000
  const missing = Math.round((newestClosed - newest) / 86_400_000)
  return Math.min(MAX_DAYS_BACK, Math.max(requested, missing))
}

/** Clamp a requested days_back to [1, MAX_DAYS_BACK]; anything unparseable is the daily default. */
export function clampDaysBack(raw: string | null | undefined): number {
  const n = Number(raw)
  if (!Number.isFinite(n) || n < 1) return DAILY_DAYS_BACK
  return Math.min(MAX_DAYS_BACK, Math.floor(n))
}

export interface GachaCohortRow {
  platform: GachaPlatform
  chain: "polygon"
  path: GachaPath
  pull_date: string
  price_usd: number
  cards_pulled: number
  usdc_paid: number | null
  cards_sold_back_7d: number | null
  usdc_back_7d: number | null
}

function num(v: unknown): number | null {
  if (v == null || v === "") return null
  const n = typeof v === "number" ? v : Number(v)
  return Number.isFinite(n) ? n : null
}

/**
 * One Dune result row → a table row, or null when it cannot be keyed or is internally impossible. A null row fails
 * the run (the query and this parser disagree) — it is never silently dropped.
 */
export function normalizeCohortRow(raw: Record<string, unknown>): GachaCohortRow | null {
  const pullDate = typeof raw.pull_date === "string" ? raw.pull_date.slice(0, 10) : null
  const path = typeof raw.path === "string" ? (raw.path as GachaPath) : null
  const price = num(raw.price_usd)
  const cards = num(raw.cards_pulled)
  if (!pullDate || !/^\d{4}-\d{2}-\d{2}$/.test(pullDate)) return null
  if (!path || !GACHA_PATHS.includes(path)) return null
  if (price == null || price < 0 || cards == null || cards < 0 || !Number.isInteger(cards)) return null
  if (path !== "pack_contract") {
    return { platform: "courtyard", chain: "polygon", path, pull_date: pullDate, price_usd: 0, cards_pulled: cards, usdc_paid: null, cards_sold_back_7d: null, usdc_back_7d: null }
  }
  const paid = num(raw.usdc_paid)
  const soldBack = num(raw.cards_sold_back_7d)
  const back = num(raw.usdc_back_7d)
  if (price <= 0 || paid == null || paid < 0 || soldBack == null || soldBack < 0 || soldBack > cards || back == null || back < 0) return null
  return {
    platform: "courtyard",
    chain: "polygon",
    path,
    pull_date: pullDate,
    price_usd: Math.round(price * 100) / 100,
    cards_pulled: cards,
    usdc_paid: paid,
    cards_sold_back_7d: soldBack,
    usdc_back_7d: back,
  }
}
