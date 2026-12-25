// lib/insights/trade-in-auction-lines.ts
//
// The two fact lines under a listed auction, shared by "Coming up" and the Trade Ticket rows of "Open on Top Shot now".

import { fmtUsdCents } from "@/lib/usd-format"
import type { PastBids, UpcomingAuction } from "@/lib/insights/trade-in-upcoming-auctions"

function winners(a: UpcomingAuction): string | null {
  if (a.winners == null) return null
  const n = `${a.winners.toLocaleString("en-US")} ${a.winners === 1 ? "winner" : "winners"}`
  return a.per_winner != null && a.per_winner > 1 && a.winners > 1 ? `${n}, ${a.per_winner} each` : n
}

export function auctionFacts(a: UpcomingAuction): string {
  return [
    a.pays_with === "tickets" ? "Bid with Trade Tickets" : `Bid with ${a.bid_with ?? "Moments"}`,
    winners(a),
    a.prize_low_ask != null ? `Prize's lowest ask now ${fmtUsdCents(a.prize_low_ask)}` : null,
  ].filter(Boolean).join(" · ")
}

/** Past results only: what the lowest winning bid was, never what the next one will be. */
export function pastLine(p: PastBids, paysWith: "moments" | "tickets"): string {
  const bid = (n: number) => (paysWith === "tickets" ? Math.round(n).toLocaleString("en-US") : fmtUsdCents(n))
  const unit = paysWith === "tickets" ? " tickets" : ""
  const day = new Date(p.last_ended_at).toLocaleDateString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric" })
  if (p.auctions === 1) return `The last one like it took ${bid(p.last)}${unit} to win (${day})`
  return `The last ${p.auctions} like it took ${bid(p.low)} to ${bid(p.high)}${unit} to win, median ${bid(p.median)}`
}
