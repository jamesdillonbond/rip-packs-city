// lib/insights/panini-top-of-market.ts
//
// Panini Top of Market (2026-12-13) — the 50 highest published Panini prices that at least 3 counted sales
// stand behind: 3+ counted sales AND a price at or under the median of the last 3 of them (20261213201639;
// the first cut tested the count alone, which let 61 cards priced above that median onto the board).
// ⚠ The header of 20261213201639 names a /2 LeBron card ($5,021, last counted sale $8) as the case. That card
// PASSES the rule: its counted sales are $5,021, $10,000 and $8, median $5,021. The example was mine and wrong. Reads the one-row table panini_top_of_market_board (rebuilt hourly by pg_cron
// rpc-panini-top-of-market → refresh_panini_top_of_market()). Pure parse + a throwing fetch: the page and the
// JSON twin both call fetchPaniniTopOfMarket; a failed read THROWS so neither can render "no cards".
//
// Why a sales floor: a Panini price above $10,000 publishes only when 3+ sales between accounts not flagged
// for trading the same cards back and forth stand behind it (12-06). The board applies that count to every
// row, so a 1/1 priced off an ask with no sale behind it is not ranked beside cards that have traded.
// A counted sale leaves out any sale with a flagged account on either side. Accounts are never named.
//
// `lowAskUsd` is an ask RPC confirmed in the last 7 days; null means none confirmed, never "not for sale".

import { errorKeepingCode } from "@/lib/error-keeping-code"

export interface PaniniTopCard {
  rank: number
  externalId: string
  player: string | null
  set: string | null
  product: string | null
  productSlug: string | null
  sport: string | null
  mintCap: number | null
  fmvUsd: number
  pricedAt: string | null
  sales: number
  lastSaleUsd: number | null
  lastSaleAt: string | null
  /** Median of the card's last 3 counted sales; the price is at or under it. */
  median3Usd: number | null
  lowAskUsd: number | null
  listed: number | null
  askConfirmedAt: string | null
}

export interface PaniniTopOfMarketPayload {
  cards: PaniniTopCard[]
  /** Editions priced at or above `floorUsd`, before the sales floor. */
  candidates: number | null
  /** Of those, editions with at least `minSales` counted sales. */
  withSales: number | null
  /** Of those, editions priced at or under the median of their last 3 counted sales: the board's population. */
  backed: number | null
  over10k: number | null
  /** Cards whose counted sales back a price above $10,000 but which carry no published price yet. */
  pendingOver10k: number | null
  floorUsd: number | null
  minSales: number | null
  computedAt: string | null
}

export const EMPTY_PANINI_TOP_OF_MARKET: PaniniTopOfMarketPayload = {
  cards: [],
  candidates: null,
  withSales: null,
  backed: null,
  over10k: null,
  pendingOver10k: null,
  floorUsd: null,
  minSales: null,
  computedAt: null,
}

export const PANINI_TOP_OF_MARKET_METHOD =
  "Ranked by RPC's published price (FMV) for the card, highest first. A card is listed only when at least 3 counted sales are on record for it and its price is at or under the median of the last 3 of them. A counted sale leaves out any sale where the buyer or the seller is an account RPC has flagged for trading the same cards back and forth, so sales and last-sale figures here can be lower than the raw history on the card's page. Panini sales reach RPC days after they happen, so a recent sale may not be counted yet. Lowest ask is an ask RPC confirmed in the last 7 days; a dash means none was confirmed, not that the card is unlisted. Accounts are never named."

// The repo's untyped supabase client convention (see panini-set-completers.ts).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any

function num(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}
function str(v: unknown): string | null {
  return typeof v === "string" && v !== "" ? v : null
}

/** PURE. The table's jsonb payload → the board shape. A missing field stays null, never 0-as-measured. */
export function parsePaniniTopOfMarket(payload: unknown, computedAt: string | null): PaniniTopOfMarketPayload {
  const p = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>
  const raw = Array.isArray(p.cards) ? (p.cards as Record<string, unknown>[]) : []
  const cards: PaniniTopCard[] = []
  for (const r of raw) {
    const externalId = str(r.external_id)
    const fmv = num(r.fmv_usd)
    const sales = num(r.sales)
    // A row with no key, no positive price or no sales count cannot be ranked or linked: drop it.
    if (!externalId || fmv == null || !(fmv > 0) || sales == null) continue
    const ask = num(r.low_ask_usd)
    cards.push({
      rank: 0,
      externalId,
      player: str(r.player),
      set: str(r.set),
      product: str(r.product),
      productSlug: str(r.product_slug),
      sport: str(r.sport),
      mintCap: num(r.mint_cap),
      fmvUsd: fmv,
      pricedAt: str(r.priced_at),
      sales: Math.round(sales),
      lastSaleUsd: num(r.last_sale_usd),
      lastSaleAt: str(r.last_sale_at),
      median3Usd: num(r.median3_usd),
      lowAskUsd: ask != null && ask > 0 ? ask : null,
      listed: num(r.listed),
      askConfirmedAt: str(r.ask_confirmed_at),
    })
  }
  cards.sort((a, b) => b.fmvUsd - a.fmvUsd || b.sales - a.sales || (a.externalId < b.externalId ? -1 : 1))
  cards.forEach((c, i) => { c.rank = i + 1 })
  return {
    cards,
    candidates: num(p.candidates),
    withSales: num(p.with_sales),
    backed: num(p.backed),
    over10k: num(p.over_10k),
    pendingOver10k: num(p.pending_over_10k),
    floorUsd: num(p.floor_usd),
    minSales: num(p.min_sales),
    computedAt,
  }
}

/** Reads the board row. THROWS on a failed read. No row yet = the empty payload with computedAt null (unbuilt). */
export async function fetchPaniniTopOfMarket(db: Db): Promise<PaniniTopOfMarketPayload> {
  const { data, error } = await db
    .from("panini_top_of_market_board")
    .select("payload, computed_at")
    .eq("id", 1)
    .maybeSingle()
  if (error) throw errorKeepingCode(error)
  if (!data) return EMPTY_PANINI_TOP_OF_MARKET
  return parsePaniniTopOfMarket(data.payload, (data.computed_at as string) ?? null)
}

/** "2026-07-24T01:05:01+00:00" → "Jul 2026". Month only: the sale's PT day can differ from its UTC day. */
export function paniniSaleMonth(iso: string | null): string | null {
  if (!iso) return null
  const m = /^(\d{4})-(\d{2})/.exec(iso)
  if (!m) return null
  const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
  const name = names[Number(m[2]) - 1]
  return name ? `${name} ${m[1]}` : null
}
