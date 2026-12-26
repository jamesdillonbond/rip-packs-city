// lib/insights/auction-bids.ts
//
// The bid to beat on Top Shot's open auctions (2026-12-24). Source: public.topshot_auction_bids (one row per
// competitive auction, from Atlas AuctionService/GetAuctionStandings), asked on demand and at most once a minute per
// auction. Read by /api/public/insights/trade-in-auction-bids, the bid line on /insights/trade-in-auctions and the
// concierge.
//
// WHAT THE NUMBER IS. Top Shot's cut line: the lowest bid winning right now. It is the bid to beat only once every spot
// has a bid; before that the line says how many spots are taken. Dollars are Top Shot's value for the Moments bid, not
// cash; a Trade Ticket bid is a count and never carries a "$".
//
// HONESTY. Every row carries when Top Shot was asked. An auction with no row says nothing (not read, or one that takes
// everybody), never "no bids"; "No bids yet" needs an answer that carried zero bidders.

import { boundedRead } from "@/lib/api/bounded-read"
import { fmtUsdCents } from "@/lib/usd-format"
import { errorKeepingCode } from "@/lib/error-keeping-code"

export type LiveBid = {
  auction_id: string
  pays_with: "moments" | "tickets"
  spots: number
  spots_filled: number
  bidders: number
  /** The lowest bid winning now: dollars of Top Shot value, or a count of Trade Tickets. null = no bid yet. */
  lowest_winning: number | null
  read_at: string
}

export type LiveBids = { pending: number; bids: LiveBid[] }

const count = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null)

/** Anything that is not the function's shape is a FAILED read (null), never "no auction has a bid". */
export function normalizeLiveBids(raw: unknown): LiveBids | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const j = raw as Record<string, unknown>
  if (!Array.isArray(j.bids)) return null
  const bids: LiveBid[] = []
  for (const b of j.bids as Array<Record<string, unknown> | null>) {
    const spots = count(b?.spots)
    const filled = count(b?.spots_filled)
    const bidders = count(b?.bidders)
    if (!b || typeof b.auction_id !== "string" || typeof b.read_at !== "string" || !spots || filled == null || bidders == null) continue
    if (b.currency !== "tickets" && b.currency !== "moment_asp") continue
    const cut = count(b.cut_line)
    bids.push({
      auction_id: b.auction_id,
      pays_with: b.currency === "tickets" ? "tickets" : "moments",
      spots,
      spots_filled: filled,
      bidders,
      lowest_winning: cut ? (b.currency === "tickets" ? cut : cut / 100) : null,
      read_at: b.read_at,
    })
  }
  return { pending: count(j.pending) ?? 0, bids }
}

type BidsDb = { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }> }

/** Longest wait for Top Shot's answers before handing back what is stored. */
export const BIDS_WAIT_MS = 4000
const POLL_MS = 500
const CALL_MS = 4000

/**
 * Asks Top Shot about any open auction not asked in the last minute, waits for the answers, and returns the bids. pg_net
 * sends only after the asking call commits, so asking and reading are separate calls. Throws when the first read fails.
 */
export async function readLiveBids(db: BidsDb, waitMs: number = BIDS_WAIT_MS): Promise<LiveBids> {
  const call = async (ask: boolean): Promise<LiveBids> => {
    const { data, error } = await boundedRead(db.rpc("topshot_auction_bids", { p_ask: ask }), "topshot_auction_bids", CALL_MS)
    const n = error ? null : normalizeLiveBids(data)
    if (!n) throw errorKeepingCode(error, "unexpected auction-bids shape")
    return n
  }
  let now = await call(true)
  for (let waited = 0; now.pending > 0 && waited < waitMs; waited += POLL_MS) {
    await new Promise((r) => setTimeout(r, POLL_MS))
    try {
      now = await call(false)
    } catch (e) {
      // the stored rows are already in hand, each with its own time; a failed poll does not lose them
      console.error("[auction-bids] poll:", e instanceof Error ? e.message : e)
      break
    }
  }
  return now
}

export function liveBidLine(b: LiveBid): string {
  const at = new Date(b.read_at).toLocaleTimeString("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", minute: "2-digit" })
  const stamp = ` · as of ${at} PT`
  if (b.bidders === 0) return `No bids yet${stamp}`
  const people = `${b.bidders.toLocaleString("en-US")} ${b.bidders === 1 ? "bidder" : "bidders"}`
  if (b.spots_filled < b.spots || b.lowest_winning == null) {
    return `${b.spots_filled.toLocaleString("en-US")} of ${b.spots.toLocaleString("en-US")} spots taken · ${people}${stamp}`
  }
  const bid = b.pays_with === "tickets" ? `${b.lowest_winning.toLocaleString("en-US")} tickets` : fmtUsdCents(b.lowest_winning)
  return `Bid to beat: ${bid} · ${people}${b.spots > 1 ? ` for ${b.spots.toLocaleString("en-US")} spots` : ""}${stamp}`
}
