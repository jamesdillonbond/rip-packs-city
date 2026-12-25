"use client"

// app/insights/trade-in-auctions/AuctionBidLine.tsx
//
// "Bid to beat" under an auction open now. The page around it is cached for minutes, so this reads on arrival and once
// a minute while the tab is visible. Every line on the page shares one request. An auction with no row, and a failed
// read with nothing read before it, render nothing: that claims nothing. The line carries its own time.

import { useEffect, useState } from "react"
import { fetchJson } from "@/lib/analytics/fetch-json"
import { liveBidLine, type LiveBid } from "@/lib/insights/auction-bids"

const BIDS_URL = "/api/public/insights/trade-in-auction-bids"
const REFRESH_MS = 60_000

let shared: { at: number; read: Promise<LiveBid[] | null> } | null = null
function readShared(): Promise<LiveBid[] | null> {
  // hydration-safe: runs only from the effect below; the clock decides when to re-read and is never rendered.
  const now = Date.now()
  if (!shared || now - shared.at > REFRESH_MS / 2) {
    shared = {
      at: now,
      read: fetchJson<{ rows?: LiveBid[] }>(BIDS_URL).then((r) => (r.ok && Array.isArray(r.json?.rows) ? r.json.rows : null)),
    }
  }
  return shared.read
}

export default function AuctionBidLine({ auctionId }: { auctionId: string }) {
  const [bid, setBid] = useState<LiveBid | null>(null)
  useEffect(() => {
    let gone = false
    const load = async () => {
      if (document.visibilityState === "hidden") return
      const rows = await readShared()
      const hit = rows?.find((b) => b.auction_id === auctionId)
      // a failed or missing read keeps the last line, which says when it was read
      if (!gone && hit) setBid(hit)
    }
    void load()
    const timer = setInterval(() => void load(), REFRESH_MS)
    return () => {
      gone = true
      clearInterval(timer)
    }
  }, [auctionId])
  if (!bid) return null
  return (
    <div data-testid="auction-bid-line" style={{ color: "var(--rpc-text-primary)", fontSize: 13, fontWeight: 600, lineHeight: 1.5 }}>
      {liveBidLine(bid)}
    </div>
  )
}
