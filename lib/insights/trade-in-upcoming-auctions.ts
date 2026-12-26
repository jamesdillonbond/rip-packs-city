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
//
// SAME READ, TWO MORE THINGS (2026-12-24, 6 PM PT). (1) Trade Ticket auctions open now: the "Open on Top Shot now"
// panel reads only auctions bid with Moments, so a ticket auction left "Coming up" at its opening and was then shown
// nowhere. (2) What auctions LIKE a listed one took: the same prize type, paid the same way, with the same number of
// winners and prizes (auctionKind). Past results, never a prediction; no match shows nothing.

import { attachPrizes, int, parseAuction, prizeOf, type PrizeRow } from "@/lib/insights/trade-in-auction-results"
import { OPEN_AUCTION_LIST_MAX_AGE_MS } from "@/lib/insights/trade-in-open-auctions"
import { errorKeepingCode } from "@/lib/error-keeping-code"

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
  /** What finished auctions like this one took; null when RPC has none on record. */
  past: PastBids | null
}

/** Lowest winning bids of finished auctions of one kind: dollars of Top Shot value, or a count of Trade Tickets. */
export type PastBids = { auctions: number; low: number; median: number; high: number; last: number; last_ended_at: string }

export type AuctionSchedule = { upcoming: UpcomingAuction[]; openTickets: UpcomingAuction[] }

export const UPCOMING_MAX_AGE_MS = OPEN_AUCTION_LIST_MAX_AGE_MS
/** Shown before the toggle: the first few to open. */
export const UPCOMING_SHOWN = 4
/** Newest opening first, so a cut can only drop the oldest results. */
const READ_LIMIT = 500

type Raw = Record<string, unknown>
type Parsed = UpcomingAuction & PrizeRow

/** "… Bid with any NBA Common or Rare Moment. Packs arrive …" → "any NBA Common or Rare Moment". */
export function bidWith(prizeDescription: unknown): string | null {
  if (typeof prizeDescription !== "string") return null
  const m = /\bBid with (.+?)(?:;|\.(?=\s|$)(?<!\bJr\.|\bSr\.))/.exec(prizeDescription)
  const t = m?.[1]?.trim() ?? ""
  return t !== "" && t.length <= 120 ? t : null
}

/**
 * What makes two auctions alike: the prize type, how it is paid, how many win and how many prizes each gets.
 * "Mojo /25: Kevin Durant" is a "mojo /25"; "Karim López Origins /99 Upgrade" is an "origins /99 upgrade"; any other
 * title is only like itself.
 */
export function auctionKind(title: string, paysWith: "moments" | "tickets", winners: number, perWinner: number): string {
  const t = title.trim().replace(/: Trade Ticket Auction$/, "")
  const type = / Origins \/99 Upgrade$/.test(t) ? "origins /99 upgrade" : /^(.+ \/\d+): .+$/.exec(t)?.[1] ?? t
  return [type.toLowerCase(), paysWith, winners, perWinner].join("|")
}

/** Finished auctions grouped by kind. */
export function pastByKind(list: Raw[], nowMs: number): Map<string, PastBids> {
  const groups = new Map<string, Array<{ bid: number; ended: string }>>()
  for (const a of list) {
    const r = parseAuction(a, nowMs)
    const bid = r ? r.lowest_winning_tickets ?? r.lowest_winning_usd : null
    if (!r || bid == null) continue
    const k = auctionKind(r.title, r.lowest_winning_tickets != null ? "tickets" : "moments", r.winners, r.per_winner)
    groups.set(k, [...(groups.get(k) ?? []), { bid, ended: r.ended_at }])
  }
  const out = new Map<string, PastBids>()
  for (const [k, g] of groups) {
    const bids = g.map((x) => x.bid).sort((x, y) => x - y)
    const mid = bids.length >> 1
    const newest = g.reduce((x, y) => (y.ended > x.ended ? y : x))
    out.set(k, {
      auctions: bids.length,
      low: bids[0],
      median: bids.length % 2 ? bids[mid] : Math.round((bids[mid - 1] + bids[mid]) * 50) / 100,
      high: bids[bids.length - 1],
      last: newest.bid,
      last_ended_at: newest.ended,
    })
  }
  return out
}

/** One row of the auction list → an announced coming auction, or null. */
export function parseUpcoming(a: Raw, nowMs: number): Parsed | null {
  if (a.state !== "draft") return null
  const p = parseListed(a, nowMs)
  return p && Date.parse(p.opens_at) > nowMs ? p : null
}

/** One row → a Trade Ticket auction open now, or null. One with no closing time listed is left out. */
export function parseOpenTicket(a: Raw, nowMs: number): Parsed | null {
  if (a.state !== "open" || a.currency !== "tickets") return null
  const p = parseListed(a, nowMs)
  return p && Date.parse(p.opens_at) <= nowMs && p.closes_at && Date.parse(p.closes_at) > nowMs ? p : null
}

function parseListed(a: Raw, nowMs: number): Parsed | null {
  if (typeof a.auction_id !== "string" || typeof a.title !== "string") return null
  const title = a.title.trim()
  if (title === "" || title.startsWith("__")) return null
  if (a.hidden === true) return null
  if (a.currency !== "moment_asp" && a.currency !== "tickets") return null
  const opens = typeof a.opens_at === "string" ? Date.parse(a.opens_at) : Number.NaN
  if (!Number.isFinite(opens)) return null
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
    past: null,
    ...(perWinner === 1 ? prizeOf(title, a.featured_prize, 1) : { atlas_edition_id: null, upgrade_player: null }),
  }
}

/** Coming auctions (first to open first) and Trade Ticket auctions open now (first to close first). Throws on a failed read. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchAuctionSchedule(db: any, nowMs: number = Date.now()): Promise<AuctionSchedule> {
  const list = (await db
    .from("topshot_atlas_auctions")
    .select("auction_id,title,state,currency,hidden,opens_at,current_end_at,last_seen_at,lots,featured_prize")
    .in("state", ["draft", "open", "settled"])
    .order("opens_at", { ascending: false })
    .order("auction_id")
    .limit(READ_LIMIT)) as { data: Raw[] | null; error: { message?: string } | null }
  if (list.error || !Array.isArray(list.data)) throw errorKeepingCode(list.error, "upcoming auctions read failed")
  const pick = (parse: (a: Raw, nowMs: number) => Parsed | null) => list.data!.map((a) => parse(a, nowMs)).filter((r): r is Parsed => r !== null)
  const by = (x: string, y: string) => (x < y ? -1 : x > y ? 1 : 0)
  const upcoming = pick(parseUpcoming).sort((x, y) => by(x.opens_at, y.opens_at) || x.title.localeCompare(y.title) || by(x.auction_id, y.auction_id))
  const openTickets = pick(parseOpenTicket).sort((x, y) => by(x.closes_at ?? "", y.closes_at ?? "") || by(x.auction_id, y.auction_id))
  const rows = [...upcoming, ...openTickets]
  const past = pastByKind(list.data, nowMs)
  for (const r of rows) {
    if (r.winners != null && r.per_winner != null) r.past = past.get(auctionKind(r.title, r.pays_with, r.winners, r.per_winner)) ?? null
  }
  await attachPrizes(db, rows)
  const strip = ({ atlas_edition_id: _a, upgrade_player: _u, ...r }: Parsed): UpcomingAuction => r
  return { upcoming: upcoming.map(strip), openTickets: openTickets.map(strip) }
}
