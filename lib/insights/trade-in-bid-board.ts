// lib/insights/trade-in-bid-board.ts
//
// Shared read for the public /insights/trade-in-auctions board (page + /api/public route).
//
// Top Shot's TRADE-IN AUCTIONS (Rookie Debut, WNBA Vault Packs, Constellations, Signature Style …) rank bids by the
// total BID VALUE of the Moments a collector commits. Since 2026-12-01 Top Shot sets each edition's bid value as the
// MEDIAN of its recent sales — the last 30 days, or the last 10 sales if that is more — ignoring sales older than a
// year, counting each buyer's latest purchase only, and leaving out sell-backs. Every Moment in an edition shares it
// (#1 and jersey serials too); an edition with no qualifying sale has no value and cannot be committed.
//
// ⛔ This is NOT the figure the Top Shot This board uses. That program counts Top Shot's average sale price (Atlas
// `averageSalePriceCents`), which RPC measured on 2026-12-11 to be the average of the last 10 sales (79/120 editions
// to the cent) — a different number from the auction median (median gap 9.9 %). So the two boards stay separate.
//
// The value here is RPC's RECONSTRUCTION of Top Shot's published rule from RPC's own sales ledger
// (public.topshot_trade_in_bid_values, refreshed every 10 min; migration 20261212002341). Every surface labels it an
// estimate and says when it was computed. No FMV and no confidence. A row with no low ask keeps its bid value and
// shows "—" for the ask, never $0.

import { retryEmptyWithAccentRegex } from "@/lib/search/accent-regex"

export const BID_SORTS = ["ratio", "bid", "edge"] as const
export type BidSort = (typeof BID_SORTS)[number]

/** Minimum-bid chips: commons at a few cents swamp the "most bid per dollar" sort. */
export const MIN_BID_CHOICES = [0, 1, 10, 50] as const
/** The page's default view (server rows and the client's first state must agree). */
export const DEFAULT_MIN_BID = 1

/**
 * League filter. WNBA Vault Pack trade-in auctions (live since 2026-12-02) take WNBA Moments, so a collector bidding
 * there wants the WNBA slice. League is written by the refresh via public.topshot_league_for (#219, the one SQL home
 * of the rule; migration 20261212035236). "all" applies no filter.
 */
export const BID_LEAGUES = ["all", "nba", "wnba"] as const
export type BidLeague = (typeof BID_LEAGUES)[number]
export function parseBidLeague(raw: string | null | undefined): BidLeague {
  const v = String(raw ?? "").trim().toLowerCase()
  return (BID_LEAGUES as readonly string[]).includes(v) ? (v as BidLeague) : "all"
}

export type BidRow = {
  edition_id: string
  external_id: string
  player_name: string | null
  team_name: string | null
  set_name: string | null
  printing: string
  tier: string | null
  series: number | null
  circulation_count: number | null
  bid_value: number
  bid_sales: number
  last_sale_at: string | null
  bid_at: string | null
  low_ask: number | null
  /** bid value ÷ lowest ask; null when no ask. */
  bid_to_ask: number | null
  /** bid value − lowest ask; null when no ask. */
  bid_minus_ask: number | null
  /** "NBA" | "WNBA"; null when the set is unknown (never guessed). */
  league: "NBA" | "WNBA" | null
  /**
   * Top Shot's OWN bid value for this edition in an auction that is open now (lib/insights/trade-in-open-auctions.ts).
   * Absent / null = not eligible in an open auction, or that read did not complete: either way no claim is made.
   */
  official_value?: number | null
  official_auction?: string | null
  /** When that auction closes; the page stops showing the official value on the reader's clock at this time. */
  official_closes_at?: string | null
}

export type BidWalletTier = { tier: string; moments: number; with_value: number; total: number }
export type BidWalletTop = {
  edition_key: string
  player_name: string | null
  set_name: string | null
  tier: string | null
  series: number | null
  printing: string
  bid_value: number
  moments: number
  total: number
}
export type BidWallet = {
  wallet: string
  moments: number
  moments_with_value: number
  moments_not_yet_computed: number
  total_bid_value: number
  oldest_value_at: string | null
  by_tier: BidWalletTier[]
  top: BidWalletTop[]
}

const COLS = [
  "edition_id", "external_id", "player_name", "team_name", "set_name", "printing", "tier", "series",
  "circulation_count", "bid_value", "bid_sales", "last_sale_at", "bid_at", "low_ask", "bid_to_ask", "bid_minus_ask",
  "league",
].join(", ")

function num(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}
function str(v: unknown): string | null {
  return typeof v === "string" && v !== "" ? v : null
}

/** A row without a positive bid value is dropped, never rendered as $0. A missing ask stays null. */
export function normalizeBidRow(raw: Record<string, unknown>): BidRow | null {
  const bid = num(raw.bid_value)
  if (bid == null || bid <= 0) return null
  const ask = num(raw.low_ask)
  const askOk = ask != null && ask > 0
  return {
    edition_id: String(raw.edition_id ?? ""),
    external_id: String(raw.external_id ?? ""),
    player_name: str(raw.player_name),
    team_name: str(raw.team_name),
    set_name: str(raw.set_name),
    printing: str(raw.printing) ?? "Standard",
    tier: str(raw.tier),
    series: num(raw.series),
    circulation_count: num(raw.circulation_count),
    bid_value: bid,
    bid_sales: num(raw.bid_sales) ?? 0,
    last_sale_at: str(raw.last_sale_at),
    bid_at: str(raw.bid_at),
    low_ask: askOk ? ask : null,
    bid_to_ask: askOk ? num(raw.bid_to_ask) : null,
    bid_minus_ask: askOk ? num(raw.bid_minus_ask) : null,
    league: raw.league === "NBA" || raw.league === "WNBA" ? raw.league : null,
  }
}

/** A wallet answer that is not the function's object shape is a FAILED read, never an empty wallet. */
export function normalizeBidWallet(raw: unknown, fallbackWallet: string): BidWallet | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const j = raw as Record<string, unknown>
  const moments = num(j.moments)
  const total = num(j.total_bid_value)
  if (moments == null || total == null) return null
  const byTier = (Array.isArray(j.by_tier) ? (j.by_tier as Array<Record<string, unknown>>) : [])
    .map((t) => ({
      tier: str(t.tier) ?? "UNKNOWN",
      moments: num(t.moments) ?? 0,
      with_value: num(t.with_value) ?? 0,
      total: num(t.total) ?? 0,
    }))
  const top = (Array.isArray(j.top) ? (j.top as Array<Record<string, unknown>>) : [])
    .map((t): BidWalletTop | null => {
      const bid = num(t.bid_value)
      const key = str(t.edition_key)
      if (bid == null || bid <= 0 || !key) return null
      return {
        edition_key: key,
        player_name: str(t.player_name),
        set_name: str(t.set_name),
        tier: str(t.tier),
        series: num(t.series),
        printing: str(t.printing) ?? "Standard",
        bid_value: bid,
        moments: num(t.moments) ?? 1,
        total: num(t.total) ?? bid,
      }
    })
    .filter((t): t is BidWalletTop => t !== null)
  return {
    wallet: str(j.wallet) ?? fallbackWallet,
    moments,
    moments_with_value: num(j.moments_with_value) ?? 0,
    moments_not_yet_computed: num(j.moments_not_yet_computed) ?? 0,
    total_bid_value: total,
    oldest_value_at: str(j.oldest_value_at),
    by_tier: byTier,
    top,
  }
}

export function bidEditionHref(externalId: string): string {
  return `/nba-top-shot/edition/${encodeURIComponent(externalId)}`
}

type BoardQuery = {
  select: (cols: string) => BoardQuery
  ilike: (col: string, pattern: string) => BoardQuery
  eq: (col: string, value: string) => BoardQuery
  filter: (col: string, op: string, value: string) => BoardQuery
  gte: (col: string, value: number) => BoardQuery
  not: (col: string, op: string, value: null) => BoardQuery
  order: (col: string, opts: { ascending: boolean; nullsFirst?: boolean }) => BoardQuery
  limit: (n: number) => PromiseLike<{ data: Array<Record<string, unknown>> | null; error: { message?: string } | null }>
}
export type BidBoardClient = {
  from: (t: string) => BoardQuery
  rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
}

/** Strips LIKE wildcards from a typed player (or set) filter so a user cannot widen the match. */
export function cleanBidPlayer(raw: string | null | undefined): string {
  return String(raw ?? "").replace(/[%_\\]/g, "").replace(/\s+/g, " ").trim().slice(0, 60)
}

export function parseMinBid(raw: string | null | undefined): number {
  const n = Number(raw)
  return Number.isFinite(n) && n > 0 ? Math.min(n, 100000) : 0
}

export async function fetchBidBoard(
  db: BidBoardClient,
  opts: { player?: string | null; sort: BidSort; minBid?: number; league?: BidLeague; set?: string | null; limit: number },
): Promise<{ data: BidRow[] | null; error: { message?: string } | null }> {
  const player = cleanBidPlayer(opts.player)
  const minBid = opts.minBid && opts.minBid > 0 ? opts.minBid : 0
  const league = opts.league ?? "all"
  const set = cleanBidPlayer(opts.set)
  const build = (accentRegex: string | null) => {
    let q = db.from("v_insights_trade_in_bid").select(COLS)
    if (accentRegex) q = q.filter("player_name", "imatch", accentRegex)
    else if (player) q = q.ilike("player_name", `%${player}%`)
    if (minBid > 0) q = q.gte("bid_value", minBid)
    if (league !== "all") q = q.eq("league", league.toUpperCase())
    if (set) q = q.ilike("set_name", `%${set}%`)
    switch (opts.sort) {
      case "bid":
        q = q.order("bid_value", { ascending: false })
        break
      case "edge":
        // dollars of bid value above what the cheapest copy costs; rows without an ask cannot rank here
        q = q.not("bid_minus_ask", "is", null).order("bid_minus_ask", { ascending: false })
        break
      default:
        q = q.not("bid_to_ask", "is", null).order("bid_to_ask", { ascending: false })
    }
    // UNIQUE tiebreak so a page never reorders between reads
    return q.order("edition_id", { ascending: true }).limit(opts.limit)
  }
  const first = await build(null)
  const { data, error } = await retryEmptyWithAccentRegex(player, first, (rx) => build(rx))
  if (error) return { data: null, error }
  return { data: (data ?? []).map(normalizeBidRow).filter((r): r is BidRow => r !== null), error: null }
}

export const BID_WALLET_TOP = 50

export async function fetchBidWallet(
  db: BidBoardClient,
  wallet: string,
  limit: number = BID_WALLET_TOP,
): Promise<{ data: BidWallet | null; error: { message?: string } | null }> {
  const { data, error } = await db.rpc("get_topshot_trade_in_bid_wallet", { p_wallet: wallet, p_limit: limit })
  if (error) return { data: null, error }
  const w = normalizeBidWallet(data, wallet)
  if (!w) return { data: null, error: { message: "unexpected wallet read shape" } }
  return { data: w, error: null }
}
