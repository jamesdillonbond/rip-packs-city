// lib/insights/trade-in-auction-results.ts
//
// "What winning took" on /insights/trade-in-auctions (2026-12-24): Top Shot's finished trade-in auctions, the lowest
// bid that won, and — where the prize is one Moment — that Moment's lowest ask today.
//
// Source: topshot_atlas_auctions, the hourly copy of Top Shot's own auction list (AuctionService/ListAuctions). The
// lot's `clearingPrice` is the lowest winning bid: cents for an auction bid with Moments, a plain count for one bid with
// Trade Tickets. Checked 2026-12-24 against the 12-07 Origins Case, whose clearing price 851167 is the $8,511.67 the
// auction closed at.
//
// WHAT IT DOES NOT SAY. A bid is counted at Top Shot's value for the Moments traded in, which is not cash; and the ask is
// today's, not the ask when the auction closed. Both are stated beside the numbers. A missing ask is "—", never $0.
//
// Left out: auctions with no winner, hidden ones, and the "earn one per $10" trade-ins (25,000 spots), where everyone
// who trades in gets the reward and there is no bid to beat.

import { TOPSHOT_MARKET_COLLECTION_ID as TOPSHOT_COLLECTION_UUID } from "@/lib/market/edition-market-arms"
import { errorKeepingCode } from "@/lib/error-keeping-code"

export type AuctionResult = {
  auction_id: string
  title: string
  ended_at: string
  winners: number
  /** Prizes each winner got (3 packs, a 30-Moment set). */
  per_winner: number
  /** Lowest winning bid in dollars of Top Shot value; null for a Trade Ticket auction. */
  lowest_winning_usd: number | null
  lowest_winning_tickets: number | null
  /** Set only when each winner got exactly one Moment of a known edition. */
  prize_external_id: string | null
  prize_low_ask: number | null
}

/** Auctions with more spots than this take everybody; they are not bids. */
export const MAX_COMPETITIVE_SPOTS = 1000
export const RESULTS_SHOWN = 6
const READ_LIMIT = 200

type RawAuction = {
  auction_id?: unknown
  title?: unknown
  state?: unknown
  currency?: unknown
  hidden?: unknown
  current_end_at?: unknown
  lots?: unknown
  featured_prize?: unknown
}

type Parsed = AuctionResult & { atlas_edition_id: string | null; upgrade_player: string | null }

export function int(v: unknown): number | null {
  const s = typeof v === "number" ? String(v) : typeof v === "string" ? v : ""
  return /^\d{1,12}$/.test(s) ? Number(s) : null
}

/** One row of the auction list → a result, or null when it is not a finished, competitive auction with a winner. */
export function parseAuction(a: RawAuction, nowMs: number): Parsed | null {
  if (typeof a.auction_id !== "string" || typeof a.title !== "string" || a.title.trim() === "") return null
  if (a.state !== "settled" || a.hidden === true) return null
  if (a.currency !== "moment_asp" && a.currency !== "tickets") return null
  if (typeof a.current_end_at !== "string") return null
  const end = Date.parse(a.current_end_at)
  if (!Number.isFinite(end) || end > nowMs) return null
  // more than one lot has more than one clearing price; none seen so far, and guessing would mix them
  if (!Array.isArray(a.lots) || a.lots.length !== 1) return null
  const lot = a.lots[0] as Record<string, unknown> | null
  if (!lot || typeof lot !== "object") return null
  const winners = int(lot.numSpots)
  const clearing = int(lot.clearingPrice)
  if (!winners || winners > MAX_COMPETITIVE_SPOTS || !clearing) return null
  const perWinner = int(lot.rewardsPerSpot) || 1
  return {
    auction_id: a.auction_id,
    title: a.title.trim(),
    ended_at: new Date(end).toISOString(),
    winners,
    per_winner: perWinner,
    lowest_winning_usd: a.currency === "moment_asp" ? Math.round(clearing) / 100 : null,
    lowest_winning_tickets: a.currency === "tickets" ? clearing : null,
    prize_external_id: null,
    prize_low_ask: null,
    ...prizeOf(a.title.trim(), a.featured_prize, perWinner),
  }
}

/** "Karim López" and "Karim Lopez" are one name here. */
export function nameKey(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()
}

type Read<T> = PromiseLike<{ data: T[] | null; error: { message?: string } | null }>

/** What a prize lookup needs to know, and the two fields it fills. */
export type PrizeRow = {
  atlas_edition_id: string | null
  upgrade_player: string | null
  prize_external_id: string | null
  prize_low_ask: number | null
}

/** Which one Moment each winner gets, from the raw row: Top Shot's edition id, or the player of an Origins /99 upgrade. */
export function prizeOf(title: string, featuredPrize: unknown, perWinner: number): { atlas_edition_id: string | null; upgrade_player: string | null } {
  const prize = (featuredPrize && typeof featuredPrize === "object" ? featuredPrize : null) as Record<string, unknown> | null
  const editionId = typeof prize?.editionId === "string" && prize.editionId !== "0" ? prize.editionId : null
  const single = perWinner === 1
  return {
    atlas_edition_id: single ? editionId : null,
    upgrade_player: single && !editionId ? /^(.+) Origins \/99 Upgrade$/.exec(title)?.[1] ?? null : null,
  }
}

/** Fills each row's prize link and today's lowest ask. A lookup that fails leaves both empty and is logged. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function attachPrizes(db: any, rows: PrizeRow[]): Promise<void> {
  const atlasIds = [...new Set(rows.map((r) => r.atlas_edition_id).filter((v): v is string => !!v))]
  const byAtlas = new Map<string, string>()
  if (atlasIds.length > 0) {
    const m = (await (db.from("topshot_atlas_edition_map").select("atlas_edition_id,external_id").in("atlas_edition_id", atlasIds) as Read<{
      atlas_edition_id: string
      external_id: string | null
    }>))
    if (m.error) console.error("[trade-in-auction-results] prize lookup:", m.error.message)
    for (const x of m.data ?? []) if (x.external_id) byAtlas.set(String(x.atlas_edition_id), x.external_id)
  }

  // "<Player> Origins /99 Upgrade" carries no prize id: it is that player's Standard Origins of Series 2026-27
  const byPlayer = new Map<string, string | null>()
  if (rows.some((r) => r.upgrade_player)) {
    const o = (await (db
      .from("editions")
      .select("external_id,player_name")
      .eq("collection_id", TOPSHOT_COLLECTION_UUID)
      .eq("set_name", "Origins")
      .eq("series", 9)
      .order("external_id")
      .limit(1000) as Read<{ external_id: string; player_name: string | null }>))
    if (o.error) console.error("[trade-in-auction-results] upgrade prize lookup:", o.error.message)
    for (const e of o.data ?? []) {
      if (!e.player_name || String(e.external_id).includes("::")) continue
      const k = nameKey(e.player_name)
      // two Standard editions for one name: unknown, never a guess
      byPlayer.set(k, byPlayer.has(k) ? null : e.external_id)
    }
  }
  for (const r of rows) {
    r.prize_external_id = r.atlas_edition_id
      ? byAtlas.get(r.atlas_edition_id) ?? null
      : r.upgrade_player
        ? byPlayer.get(nameKey(r.upgrade_player)) ?? null
        : null
  }

  const ids = [...new Set(rows.map((r) => r.prize_external_id).filter((v): v is string => !!v))]
  if (ids.length > 0) {
    const b = (await (db
      .from("badge_editions")
      .select("external_id,low_ask")
      .eq("collection_id", TOPSHOT_COLLECTION_UUID)
      .in("external_id", ids)
      .gt("low_ask", 0) as Read<{ external_id: string; low_ask: number | string | null }>))
    if (b.error) console.error("[trade-in-auction-results] ask lookup:", b.error.message)
    const ask = new Map<string, number>()
    for (const x of b.data ?? []) {
      const n = Number(x.low_ask)
      if (Number.isFinite(n) && n > 0) ask.set(x.external_id, Math.min(n, ask.get(x.external_id) ?? Infinity))
    }
    for (const r of rows) if (r.prize_external_id) r.prize_low_ask = ask.get(r.prize_external_id) ?? null
  }
}

/**
 * Newest first. Throws when the auction list cannot be read (the page's degraded notice), and leaves a prize's link or
 * ask empty when only that lookup fails: a missing ask reads "—", which claims nothing.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchAuctionResults(db: any, nowMs: number = Date.now()): Promise<AuctionResult[]> {
  const list = (await (db
    .from("topshot_atlas_auctions")
    .select("auction_id,title,state,currency,hidden,current_end_at,lots,featured_prize")
    .eq("state", "settled")
    .order("current_end_at", { ascending: false })
    .order("auction_id")
    .limit(READ_LIMIT) as Read<RawAuction>))
  if (list.error || !Array.isArray(list.data)) throw errorKeepingCode(list.error, "auction results read failed")
  const rows = list.data.map((a) => parseAuction(a, nowMs)).filter((r): r is Parsed => r !== null)

  await attachPrizes(db, rows)
  return rows.map(({ atlas_edition_id: _a, upgrade_player: _u, ...r }) => r)
}

/** Single-Moment auctions with both numbers: how many closed above today's lowest ask. */
export function overAskSummary(results: AuctionResult[]): { over: number; compared: number } {
  const both = results.filter((r) => r.lowest_winning_usd != null && r.prize_low_ask != null)
  return { over: both.filter((r) => r.lowest_winning_usd! > r.prize_low_ask!).length, compared: both.length }
}
