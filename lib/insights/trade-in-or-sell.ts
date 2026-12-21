// lib/insights/trade-in-or-sell.ts
//
// Shared read for the public /insights/trade-in-or-sell tool (route + client): for each NBA Top Shot edition a
// wallet holds, what Top Shot's two trade-in programs count one Moment at, beside what selling it now would keep.
//
// One DB read, public.get_topshot_trade_in_or_sell (migration 20261221034114, jsonb), then Top Shot's OFFICIAL
// auction values layered on the editions eligible in an auction open now (annotateOfficialValues, the same reader
// the auction board uses). No new math: every figure is one the two trade-in boards already publish.
//
//   Top Shot This credit  Top Shot's own average sale price — what the Series 2026-27 Top Shot This trade-in
//                         counts ($10 of one player's ASP = one pack). Source of /insights/trade-in.
//   Auction bid value     Top Shot's official value when the edition is eligible in an auction open now;
//                         otherwise RPC's reconstruction of Top Shot's median rule, labelled an estimate. Source
//                         of /insights/trade-in-auctions.
//   Sell now              the lowest live ask minus Top Shot's seller fee (lib/marketplace-fees.ts, the one home
//                         of that rate) — what a seller who matches the cheapest listing keeps.
//
// ⛔ HONESTY. A missing figure stays null and renders "—", never $0. An edition with no ask, or with neither
// trade-in figure, is COUNTED by the function and never listed. A wallet read that is not the function's object
// shape is a FAILED read, never an empty wallet. A trade-in credit is not cash: the copy says what each program
// does with it, and that the verdict compares credit against money kept.

import { netProceeds, sellerFeeFor } from "@/lib/marketplace-fees"
import { annotateOfficialValues, type OpenAuctionsClient } from "@/lib/insights/trade-in-open-auctions"

/** The function's own default cap; it clamps at 2,000. */
export const TRADE_IN_OR_SELL_LIMIT = 1000

/** Below this many dollars on every side a row is a few-cent common; the default view hides those. */
export const SMALL_ROW_USD = 1

/** Differences under a cent are a tie, never a verdict. */
const TIE_USD = 0.01

export type TradeInProgram = "top_shot_this" | "auction"
export type TradeInOrSellVerdict = "trade_in" | "sell"

export type TradeInOrSellRow = {
  edition_id: string
  external_id: string
  player_name: string | null
  team_name: string | null
  set_name: string | null
  tier: string | null
  series: number | null
  printing: string
  /** Moments of this edition the wallet holds. */
  moments: number
  /** Top Shot's average sale price: the Top Shot This credit per Moment. */
  asp: number | null
  asp_at: string | null
  /** RPC's reconstruction of the auction bid value. */
  bid_value: number | null
  bid_at: string | null
  low_ask: number
  /** Top Shot's own bid value in an auction open now (annotateOfficialValues). */
  official_value?: number | null
  official_auction?: string | null
  official_closes_at?: string | null
}

export type ScoredTradeInOrSellRow = TradeInOrSellRow & {
  /** What a seller matching the lowest ask keeps after Top Shot's fee, per Moment. */
  sell_net: number
  /** The auction figure used: official when present, else the estimate. */
  auction_value: number | null
  auction_official: boolean
  /** The larger trade-in figure and the program it belongs to. */
  best_trade_in: number
  best_program: TradeInProgram
  /** best_trade_in − sell_net, per Moment. Positive = a trade-in counts it above what a sale keeps. */
  edge: number
  verdict: TradeInOrSellVerdict
}

export type TradeInOrSell = {
  wallet: string
  moments: number
  editions: number
  editions_compared: number
  editions_no_ask: number
  editions_no_value: number
  oldest_bid_at: string | null
  rows: TradeInOrSellRow[]
}

function num(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}
function pos(v: unknown): number | null {
  const n = num(v)
  return n != null && n > 0 ? n : null
}
function str(v: unknown): string | null {
  return typeof v === "string" && v !== "" ? v : null
}

/** A row the function could not have produced (no ask, no trade-in figure, no edition) is dropped, never $0. */
export function normalizeTradeInOrSellRow(raw: unknown): TradeInOrSellRow | null {
  if (!raw || typeof raw !== "object") return null
  const r = raw as Record<string, unknown>
  const editionId = str(r.edition_id)
  const externalId = str(r.external_id)
  const lowAsk = pos(r.low_ask)
  const asp = pos(r.asp)
  const bid = pos(r.bid_value)
  const moments = pos(r.moments)
  if (!editionId || !externalId || lowAsk == null || moments == null || (asp == null && bid == null)) return null
  return {
    edition_id: editionId,
    external_id: externalId,
    player_name: str(r.player_name),
    team_name: str(r.team_name),
    set_name: str(r.set_name),
    tier: str(r.tier),
    series: num(r.series),
    printing: str(r.printing) ?? "Standard",
    moments,
    asp,
    asp_at: asp != null ? str(r.asp_at) : null,
    bid_value: bid,
    bid_at: bid != null ? str(r.bid_at) : null,
    low_ask: lowAsk,
  }
}

/** A wallet answer that is not the function's object shape is a FAILED read, never an empty wallet. */
export function normalizeTradeInOrSell(raw: unknown, fallbackWallet: string): TradeInOrSell | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const j = raw as Record<string, unknown>
  const moments = num(j.moments)
  const editions = num(j.editions)
  if (moments == null || editions == null || !Array.isArray(j.rows)) return null
  return {
    wallet: str(j.wallet) ?? fallbackWallet,
    moments,
    editions,
    editions_compared: num(j.editions_compared) ?? 0,
    editions_no_ask: num(j.editions_no_ask) ?? 0,
    editions_no_value: num(j.editions_no_value) ?? 0,
    oldest_bid_at: str(j.oldest_bid_at),
    rows: (j.rows as unknown[]).map(normalizeTradeInOrSellRow).filter((r): r is TradeInOrSellRow => r !== null),
  }
}

const TOPSHOT_FEE = sellerFeeFor("nba_top_shot")

/** Top Shot's seller fee as a fraction; the page states it. */
export const TOPSHOT_SELLER_FEE_PCT = TOPSHOT_FEE?.pct ?? null

/**
 * The comparison for one row. Returns null when Top Shot's fee is not on record — a sale figure without its fee
 * would overstate what a seller keeps, in the direction that flatters selling.
 */
export function scoreTradeInOrSellRow(row: TradeInOrSellRow): ScoredTradeInOrSellRow | null {
  if (!TOPSHOT_FEE) return null
  const sellNet = Math.round(netProceeds(row.low_ask, TOPSHOT_FEE) * 100) / 100
  const official = row.official_value != null && row.official_value > 0 ? row.official_value : null
  const auctionValue = official ?? row.bid_value
  if (row.asp == null && auctionValue == null) return null
  // The larger figure wins; an exact tie names Top Shot This, whose figure is always Top Shot's own.
  const program: TradeInProgram =
    auctionValue != null && (row.asp == null || auctionValue > row.asp) ? "auction" : "top_shot_this"
  const best = program === "auction" ? (auctionValue as number) : (row.asp as number)
  const edge = Math.round((best - sellNet) * 100) / 100
  return {
    ...row,
    sell_net: sellNet,
    auction_value: auctionValue,
    auction_official: official != null,
    best_trade_in: best,
    best_program: program,
    edge,
    verdict: edge >= TIE_USD ? "trade_in" : "sell",
  }
}

/** Trade-in wins first (largest edge per Moment), then the rest (closest to a trade-in first). Deterministic. */
export function scoreAndSort(rows: TradeInOrSellRow[]): ScoredTradeInOrSellRow[] {
  return rows
    .map(scoreTradeInOrSellRow)
    .filter((r): r is ScoredTradeInOrSellRow => r !== null)
    .sort((a, b) => b.edge - a.edge || a.external_id.localeCompare(b.external_id))
}

/** True when every figure on the row is under SMALL_ROW_USD (a few-cent common either way). */
export function isSmallRow(r: ScoredTradeInOrSellRow): boolean {
  return r.best_trade_in < SMALL_ROW_USD && r.low_ask < SMALL_ROW_USD
}

export type TradeInOrSellClient = OpenAuctionsClient

export async function fetchTradeInOrSell(
  db: TradeInOrSellClient,
  wallet: string,
  limit: number = TRADE_IN_OR_SELL_LIMIT,
): Promise<{ data: TradeInOrSell | null; error: { message?: string } | null }> {
  const { data, error } = await db.rpc("get_topshot_trade_in_or_sell", { p_wallet: wallet, p_limit: limit })
  if (error) return { data: null, error }
  const w = normalizeTradeInOrSell(data, wallet)
  if (!w) return { data: null, error: { message: "unexpected trade-in-or-sell read shape" } }
  // A failed or slow official read leaves the rows as read: each then shows the estimate, labelled as one.
  const rows = await annotateOfficialValues(db, w.rows)
  return { data: { ...w, rows }, error: null }
}

export function tradeInOrSellEditionHref(externalId: string): string {
  return `/nba-top-shot/edition/${encodeURIComponent(externalId)}`
}
