// lib/insights/trade-in-upcoming-auctions.ts
//
// "Coming up" on /insights/trade-in-auctions (2026-12-24; Trevor: yes to a list with only the announced auctions).
//
// Source: topshot_atlas_auctions, RPC's copy of Top Shot's own auction list, read every 15 minutes.
//
// WHAT COUNTS AS ANNOUNCED. An auction Top Shot itself shows as "Upcoming · Opens …" on nbatopshot.com/auctions: state
// `draft`, not hidden, with an opening time still ahead. Checked 2026-12-24 12:30 PM PT: that page and this rule listed
// the same auctions, id for id, Trade Ticket auctions included. `draft` alone is NOT the rule: Top Shot's feed also
// carries test entries ("__probe__", points), which the currency and title checks leave out.
//
// HONESTY. An auction RPC has not seen in the last UPCOMING_MAX_AGE_MS is left out: it may have been pulled or moved.
// So the list can be short, and the page says it is Top Shot's schedule and may change. A failed read throws (the
// page's degraded notice); it is never "nothing coming up". A missing ask is "—", never $0.

import { attachPrizes, int, prizeOf, type PrizeRow } from "@/lib/insights/trade-in-auction-results"
import { OPEN_AUCTION_LIST_MAX_AGE_MS } from "@/lib/insights/trade-in-open-auctions"

export type UpcomingAuction = {
  auction_id: string
  title: string
  opens_at: string
  closes_at: string | null
  winners: number | null
  /** Prizes each winner gets; null when the list does not say. */
  per_winner: number | null
  pays_with: "moments" | "tickets"
  /** What a Moment bid may use, in Top Shot's words ("any NBA Common or Rare Moment"); null when its text does not say. */
  bid_with: string | null
  /** Set only when each winner gets exactly one Moment of a known edition. */
  prize_external_id: string | null
  prize_low_ask: number | null
}

export const UPCOMING_MAX_AGE_MS = OPEN_AUCTION_LIST_MAX_AGE_MS
/** Shown before the toggle: the first few to open. */
export const UPCOMING_SHOWN = 4
const READ_LIMIT = 200

type Raw = Record<string, unknown>
type Parsed = UpcomingAuction & PrizeRow

/** "… Bid with any NBA Common or Rare Moment. Packs arrive …" → "any NBA Common or Rare Moment". */
export function bidWith(prizeDescription: unknown): string | null {
  if (typeof prizeDescription !== "string") return null
  const m = /\bBid with (.+?)(?:;|\.(?=\s|$)(?<!\bJr\.|\bSr\.))/.exec(prizeDescription)
  const t = m?.[1]?.trim() ?? ""
  return t !== "" && t.length <= 120 ? t : null
}

/** One row of the auction list → an announced coming auction, or null. */
export function parseUpcoming(a: Raw, nowMs: number): Parsed | null {
  if (typeof a.auction_id !== "string" || typeof a.title !== "string") return null
  const title = a.title.trim()
  if (title === "" || title.startsWith("__")) return null
  if (a.state !== "draft" || a.hidden === true) return null
  if (a.currency !== "moment_asp" && a.currency !== "tickets") return null
  const opens = typeof a.opens_at === "string" ? Date.parse(a.opens_at) : Number.NaN
  if (!Number.isFinite(opens) || opens <= nowMs) return null
  const seen = typeof a.last_seen_at === "string" ? Date.parse(a.last_seen_at) : Number.NaN
  if (!Number.isFinite(seen) || nowMs - seen > UPCOMING_MAX_AGE_MS) return null
  const close = typeof a.current_end_at === "string" ? Date.parse(a.current_end_at) : Number.NaN
  // more than one lot has more than one prize: say nothing about winners rather than describe the first
  const lot = (Array.isArray(a.lots) && a.lots.length === 1 && a.lots[0] && typeof a.lots[0] === "object" ? a.lots[0] : null) as Raw | null
  const perWinner = lot ? int(lot.rewardsPerSpot) : null
  return {
    auction_id: a.auction_id,
    title: title.replace(/: Trade Ticket Auction$/, ""),
    opens_at: new Date(opens).toISOString(),
    closes_at: Number.isFinite(close) ? new Date(close).toISOString() : null,
    winners: lot ? int(lot.numSpots) || null : null,
    per_winner: perWinner || null,
    pays_with: a.currency === "tickets" ? "tickets" : "moments",
    bid_with: a.currency === "tickets" || !lot ? null : bidWith(lot.prizeDescription),
    prize_external_id: null,
    prize_low_ask: null,
    ...(perWinner === 1 ? prizeOf(title, a.featured_prize, 1) : { atlas_edition_id: null, upgrade_player: null }),
  }
}

/** First to open first. Throws when the auction list cannot be read. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchUpcomingAuctions(db: any, nowMs: number = Date.now()): Promise<UpcomingAuction[]> {
  const list = (await db
    .from("topshot_atlas_auctions")
    .select("auction_id,title,state,currency,hidden,opens_at,current_end_at,last_seen_at,lots,featured_prize")
    .eq("state", "draft")
    .gt("opens_at", new Date(nowMs).toISOString())
    .order("opens_at")
    .order("title")
    .order("auction_id")
    .limit(READ_LIMIT)) as { data: Raw[] | null; error: { message?: string } | null }
  if (list.error || !Array.isArray(list.data)) throw new Error(list.error?.message ?? "upcoming auctions read failed")
  const rows = list.data.map((a) => parseUpcoming(a, nowMs)).filter((r): r is Parsed => r !== null)
  await attachPrizes(db, rows)
  return rows.map(({ atlas_edition_id: _a, upgrade_player: _u, ...r }) => r)
}
