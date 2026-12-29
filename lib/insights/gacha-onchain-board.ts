// lib/insights/gacha-onchain-board.ts
//
// Read + arithmetic for the public on-chain gacha returns board (/insights/gacha, /api/public/insights/gacha).
// Courtyard first. PUBLIC POLYGON DATA ONLY (docs/strategy/features/gacha-and-vaulted-cards.md): the source is
// v_insights_gacha_onchain_weekly, aggregates of gacha_onchain_cohorts, written from a Dune query over public chain
// records. No platform API data, no card names or values, no odds, no wallet addresses or transaction hashes, and no
// pricing confidence.
//
// Return % = USDC paid back within 7 days ÷ USDC paid, over pack-contract pulls paid in USDC on-chain. A kept card
// counts as $0 back, so the figure understates what keepers hold. Relayer-path pulls and pulls with no on-chain
// payment are counted as Cards only and never enter a return figure.

export const GACHA_PLATFORM_LABEL: Record<string, string> = { courtyard: "Courtyard" }

/** How many Monday-weeks the board reads back. */
export const BOARD_WEEKS = 12
/** The per-price table covers this many of the latest complete weeks. */
export const PRICE_TABLE_WEEKS = 4
/**
 * A price point with fewer Cards than this over the price table's weeks is folded into one "other prices" row. Odd
 * per-Card prices come from multi-Card or discounted transactions (tx USDC ÷ Cards): measured 2026-12-14, 56 of 99 price
 * points held 1,061 of 1,035,447 Cards, each a row of noise.
 */
export const MIN_PRICE_CARDS = 100

export interface GachaWeeklyRow {
  platform: string
  path: "pack_contract" | "pack_contract_unpaid" | "relayer"
  week_start: string
  price_usd: number
  days: number
  last_pull_date: string
  cards_pulled: number
  usdc_paid: number | null
  cards_sold_back_7d: number | null
  usdc_back_7d: number | null
  computed_at: string | null
}

export interface GachaWeek {
  week_start: string
  /** Pull dates present (7 = a complete week). */
  days: number
  complete: boolean
  cards_pulled: number
  usdc_paid: number
  cards_sold_back_7d: number
  usdc_back_7d: number
  /** usdc_back_7d ÷ usdc_paid; null when nothing was paid. */
  return_pct: number | null
  /** cards_sold_back_7d ÷ cards_pulled; null when no cards. */
  sold_back_share: number | null
  /** Count-only paths: never in return_pct. */
  relayer_cards: number
  unpaid_cards: number
}

export interface GachaPricePoint {
  price_usd: number
  cards_pulled: number
  usdc_paid: number
  cards_sold_back_7d: number
  usdc_back_7d: number
  return_pct: number | null
  sold_back_share: number | null
}

export interface GachaBoard {
  /** Newest first. */
  weeks: GachaWeek[]
  /** The newest week holding all 7 pull dates, or null. */
  latestComplete: GachaWeek | null
  /** Per price point over the latest PRICE_TABLE_WEEKS complete weeks, cheapest first. */
  prices: GachaPricePoint[]
  /** Price points under MIN_PRICE_CARDS, summed into one row (price_usd null); null when there are none. */
  priceOther: (Omit<GachaPricePoint, "price_usd"> & { price_usd: null; points: number }) | null
  /** The complete weeks the price table covers, newest first. */
  priceWeeks: string[]
  /** Newest pull date held (YYYY-MM-DD), or null. */
  lastPullDate: string | null
  /** Newest computed_at across the rows read, or null. */
  computedAt: string | null
}

function n(v: unknown): number {
  const x = typeof v === "number" ? v : Number(v)
  return Number.isFinite(x) ? x : 0
}
const ratio = (a: number, b: number): number | null => (b > 0 ? a / b : null)

export function normalizeWeeklyRow(raw: Record<string, unknown>): GachaWeeklyRow | null {
  const path = raw.path
  if (path !== "pack_contract" && path !== "pack_contract_unpaid" && path !== "relayer") return null
  if (typeof raw.week_start !== "string" || typeof raw.platform !== "string") return null
  const opt = (v: unknown) => (v == null ? null : n(v))
  return {
    platform: raw.platform,
    path,
    week_start: raw.week_start.slice(0, 10),
    price_usd: n(raw.price_usd),
    days: n(raw.days),
    last_pull_date: typeof raw.last_pull_date === "string" ? raw.last_pull_date.slice(0, 10) : "",
    cards_pulled: n(raw.cards_pulled),
    usdc_paid: opt(raw.usdc_paid),
    cards_sold_back_7d: opt(raw.cards_sold_back_7d),
    usdc_back_7d: opt(raw.usdc_back_7d),
    computed_at: typeof raw.computed_at === "string" ? raw.computed_at : null,
  }
}

/** Pure: rows from the weekly view → the board. Days per week = the max across that week's paths and prices. */
export function buildGachaBoard(rows: GachaWeeklyRow[]): GachaBoard {
  const byWeek = new Map<string, GachaWeek>()
  let computedAt: string | null = null
  let lastPullDate: string | null = null
  for (const r of rows) {
    if (r.computed_at && (!computedAt || r.computed_at > computedAt)) computedAt = r.computed_at
    if (r.last_pull_date && (!lastPullDate || r.last_pull_date > lastPullDate)) lastPullDate = r.last_pull_date
    let w = byWeek.get(r.week_start)
    if (!w) {
      w = { week_start: r.week_start, days: 0, complete: false, cards_pulled: 0, usdc_paid: 0, cards_sold_back_7d: 0, usdc_back_7d: 0, return_pct: null, sold_back_share: null, relayer_cards: 0, unpaid_cards: 0 }
      byWeek.set(r.week_start, w)
    }
    w.days = Math.max(w.days, r.days)
    if (r.path === "relayer") w.relayer_cards += r.cards_pulled
    else if (r.path === "pack_contract_unpaid") w.unpaid_cards += r.cards_pulled
    else {
      w.cards_pulled += r.cards_pulled
      w.usdc_paid += n(r.usdc_paid)
      w.cards_sold_back_7d += n(r.cards_sold_back_7d)
      w.usdc_back_7d += n(r.usdc_back_7d)
    }
  }
  const weeks = [...byWeek.values()].sort((a, b) => b.week_start.localeCompare(a.week_start))
  for (const w of weeks) {
    w.complete = w.days >= 7
    w.return_pct = ratio(w.usdc_back_7d, w.usdc_paid)
    w.sold_back_share = ratio(w.cards_sold_back_7d, w.cards_pulled)
  }
  const completeWeeks = weeks.filter((w) => w.complete && w.usdc_paid > 0)
  const priceWeeks = completeWeeks.slice(0, PRICE_TABLE_WEEKS).map((w) => w.week_start)
  const inPriceWeeks = new Set(priceWeeks)
  const byPrice = new Map<number, GachaPricePoint>()
  for (const r of rows) {
    if (r.path !== "pack_contract" || !inPriceWeeks.has(r.week_start)) continue
    let p = byPrice.get(r.price_usd)
    if (!p) {
      p = { price_usd: r.price_usd, cards_pulled: 0, usdc_paid: 0, cards_sold_back_7d: 0, usdc_back_7d: 0, return_pct: null, sold_back_share: null }
      byPrice.set(r.price_usd, p)
    }
    p.cards_pulled += r.cards_pulled
    p.usdc_paid += n(r.usdc_paid)
    p.cards_sold_back_7d += n(r.cards_sold_back_7d)
    p.usdc_back_7d += n(r.usdc_back_7d)
  }
  const all = [...byPrice.values()].sort((a, b) => a.price_usd - b.price_usd)
  const prices = all.filter((p) => p.cards_pulled >= MIN_PRICE_CARDS)
  const small = all.filter((p) => p.cards_pulled < MIN_PRICE_CARDS)
  let priceOther: GachaBoard["priceOther"] = null
  if (small.length) {
    const o = { price_usd: null, points: small.length, cards_pulled: 0, usdc_paid: 0, cards_sold_back_7d: 0, usdc_back_7d: 0, return_pct: null as number | null, sold_back_share: null as number | null }
    for (const p of small) {
      o.cards_pulled += p.cards_pulled
      o.usdc_paid += p.usdc_paid
      o.cards_sold_back_7d += p.cards_sold_back_7d
      o.usdc_back_7d += p.usdc_back_7d
    }
    o.return_pct = ratio(o.usdc_back_7d, o.usdc_paid)
    o.sold_back_share = ratio(o.cards_sold_back_7d, o.cards_pulled)
    priceOther = o
  }
  for (const p of prices) {
    p.return_pct = ratio(p.usdc_back_7d, p.usdc_paid)
    p.sold_back_share = ratio(p.cards_sold_back_7d, p.cards_pulled)
  }
  return { weeks, latestComplete: completeWeeks[0] ?? null, prices, priceOther, priceWeeks, lastPullDate, computedAt }
}

/** Monday of the week `weeksBack` weeks before `now` (UTC dates; the view's weeks are date_trunc('week')). */
export function boardSinceDate(now: Date, weeksBack = BOARD_WEEKS): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
  const dow = (d.getUTCDay() + 6) % 7 // Monday = 0
  d.setUTCDate(d.getUTCDate() - dow - 7 * weeksBack)
  return d.toISOString().slice(0, 10)
}

/**
 * Read the weekly rows for one platform. Returns `{ data: null, error }` on a failed read — never `[]`, so a caller
 * cannot render a failure as "no pulls". A row that fails to parse is a failed read too (the view and this parser
 * disagree).
 */
export async function fetchGachaWeekly(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any,
  opts: { platform: string; now?: Date },
): Promise<{ data: GachaWeeklyRow[] | null; error: { message: string } | null }> {
  const since = boardSinceDate(opts.now ?? new Date())
  const { data, error } = await db
    .from("v_insights_gacha_onchain_weekly")
    .select("platform, path, week_start, price_usd, days, last_pull_date, cards_pulled, usdc_paid, cards_sold_back_7d, usdc_back_7d, computed_at")
    .eq("platform", opts.platform)
    .gte("week_start", since)
    .order("week_start", { ascending: false })
    .order("path", { ascending: true })
    .order("price_usd", { ascending: true })
    .limit(1000)
  if (error) return { data: null, error }
  if (!Array.isArray(data)) return { data: null, error: { message: "gacha weekly read returned no array" } }
  const out: GachaWeeklyRow[] = []
  for (const raw of data) {
    const r = normalizeWeeklyRow(raw as Record<string, unknown>)
    if (!r) return { data: null, error: { message: "gacha weekly row failed to parse" } }
    out.push(r)
  }
  // ⚠ 1000 is PostgREST's clamp: a full page means rows may be missing, which would understate totals.
  if (out.length >= 1000) return { data: null, error: { message: "gacha weekly read hit the 1000-row page cap" } }
  return { data: out, error: null }
}
