// app/insights/trade-in-auctions/page.tsx
//
// Public Top Shot Trade-In Auction values — SERVER component. Reads the default view (most bid value per $1 of ask,
// bid value at least DEFAULT_MIN_BID) from v_insights_trade_in_bid and hands it to the client as initialRows, so the
// editions and their drill-down links are in the raw server HTML. The client layers search, sort, the minimum-bid
// chips and the wallet arm.
//
// 2026-12-18: a second, independent read feeds the "Open on Top Shot now" panel (Top Shot's own auction list and
// official bid values). Its failure is announced by the degraded notice and never touches the board's rows.
//
// 2026-12-24: a third, independent read lists finished auctions with the lowest bid that won ("What winning took"), and a
// fourth the auctions Top Shot has announced and not opened yet ("Coming up"),
// with the Trade Ticket auctions open now and what auctions like each one took.
//
// Metadata + JSON-LD live in layout.tsx.

import TradeInAuctionsClient from "./TradeInAuctionsClient"
import DegradedDataNotice from "@/components/insights/DegradedDataNotice"
import { boardStatus, summarizeDegraded } from "@/lib/insights/board-status"
import { fetchBoardForPage } from "@/lib/insights/board-page-fetch"
import { DEFAULT_MIN_BID, fetchBidBoard, type BidRow } from "@/lib/insights/trade-in-bid-board"
import OpenAuctionsPanel from "./OpenAuctionsPanel"
import AuctionResultsPanel from "./AuctionResultsPanel"
import UpcomingAuctionsPanel from "./UpcomingAuctionsPanel"
import { fetchAuctionSchedule, type AuctionSchedule } from "@/lib/insights/trade-in-upcoming-auctions"
import { fetchAuctionResults, type AuctionResult } from "@/lib/insights/trade-in-auction-results"
import { annotateOfficialValues, fetchOpenTradeInAuctions, openAuctionsToShow, type OpenAuctions } from "@/lib/insights/trade-in-open-auctions"
import { errorKeepingCode } from "@/lib/error-keeping-code"

// The writer runs every 10 minutes; the route's edge cache matches.
export const revalidate = 600

export default async function TradeInAuctionsPage() {
  const openRead = fetchBoardForPage<OpenAuctions | null>(
    "Open Trade-In Auctions",
    null,
    async (db) => {
      const r = await fetchOpenTradeInAuctions(db)
      // A failed read must reach the degraded branch, never render as "nothing open".
      if (r.error || !r.data) throw errorKeepingCode(r.error, "open trade-in auctions read failed")
      return r.data
    },
  )
  const resultsRead = fetchBoardForPage<AuctionResult[]>("Finished Trade-In Auctions", [], (db) => fetchAuctionResults(db))
  const upcomingRead = fetchBoardForPage<AuctionSchedule>("Coming Auctions", { upcoming: [], openTickets: [] }, (db) => fetchAuctionSchedule(db))
  const { data: rows, fetchedAt, ok } = await fetchBoardForPage<BidRow[]>(
    "Trade-In Auction Values",
    [],
    async (db) => {
      const r = await fetchBidBoard(db, { sort: "ratio", minBid: DEFAULT_MIN_BID, limit: 100 })
      // A failed read must reach the degraded branch, never render as "no editions".
      if (r.error || !r.data) throw errorKeepingCode(r.error, "trade-in auction board read failed")
      // Top Shot's own value for rows eligible in an open auction; a failed annotate leaves the rows as read.
      return annotateOfficialValues(db, r.data)
    },
  )
  const open = await openRead
  const results = await resultsRead
  const upcoming = await upcomingRead
  // "Now" is the read's own stamp (when we asked), so the page stays a pure function of what it read.
  const openNow = open.ok && open.fetchedAt ? openAuctionsToShow(open.data, Date.parse(open.fetchedAt)) : []
  return (
    <>
      <DegradedDataNotice
        summary={summarizeDegraded([boardStatus("Trade-In Auction Values", ok), boardStatus("Open Trade-In Auctions", open.ok), boardStatus("Coming Auctions", upcoming.ok), boardStatus("Finished Trade-In Auctions", results.ok)])}
      />
      <TradeInAuctionsClient
        initialRows={rows}
        initialFetchedAt={ok ? fetchedAt : null}
        initialFailed={!ok}
        openAuctionsSlot={<><OpenAuctionsPanel auctions={openNow} tickets={upcoming.data.openTickets} /><UpcomingAuctionsPanel auctions={upcoming.data.upcoming} /><AuctionResultsPanel results={results.data} /></>}
      />
    </>
  )
}
