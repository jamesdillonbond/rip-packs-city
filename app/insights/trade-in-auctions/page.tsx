// app/insights/trade-in-auctions/page.tsx
//
// Public Top Shot Trade-In Auction values — SERVER component. Reads the default view (most bid value per $1 of ask,
// bid value at least DEFAULT_MIN_BID) from v_insights_trade_in_bid and hands it to the client as initialRows, so the
// editions and their drill-down links are in the raw server HTML. The client layers search, sort, the minimum-bid
// chips and the wallet arm.
//
// Metadata + JSON-LD live in layout.tsx.

import TradeInAuctionsClient from "./TradeInAuctionsClient"
import DegradedDataNotice from "@/components/insights/DegradedDataNotice"
import { boardStatus, summarizeDegraded } from "@/lib/insights/board-status"
import { fetchBoardForPage } from "@/lib/insights/board-page-fetch"
import { DEFAULT_MIN_BID, fetchBidBoard, type BidRow } from "@/lib/insights/trade-in-bid-board"

// The writer runs every 10 minutes; the route's edge cache matches.
export const revalidate = 600

export default async function TradeInAuctionsPage() {
  const { data: rows, fetchedAt, ok } = await fetchBoardForPage<BidRow[]>(
    "Trade-In Auction Values",
    [],
    async (db) => {
      const r = await fetchBidBoard(db, { sort: "ratio", minBid: DEFAULT_MIN_BID, limit: 100 })
      // A failed read must reach the degraded branch, never render as "no editions".
      if (r.error || !r.data) throw new Error(r.error?.message ?? "trade-in auction board read failed")
      return r.data
    },
  )
  return (
    <>
      <DegradedDataNotice summary={summarizeDegraded([boardStatus("Trade-In Auction Values", ok)])} />
      <TradeInAuctionsClient initialRows={rows} initialFetchedAt={ok ? fetchedAt : null} initialFailed={!ok} />
    </>
  )
}
