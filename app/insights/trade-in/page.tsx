// app/insights/trade-in/page.tsx
//
// Public Top Shot This trade-in finder — SERVER component. Reads the default view
// (cheapest pack first, across every player) from v_insights_trade_in and hands it
// to the client as initialRows, so the editions and their drill-down links are in
// the raw server HTML. The client layers the player search, the sort tabs and the
// "what does my wallet count for" arm.
//
// Metadata + JSON-LD live in layout.tsx.

import TradeInBoardClient from "./TradeInBoardClient"
import DegradedDataNotice from "@/components/insights/DegradedDataNotice"
import { boardStatus, summarizeDegraded } from "@/lib/insights/board-status"
import { BOARD_LIVE_TIMEOUT_MS, readBoardOrLive } from "@/lib/insights/board-cache"
import { fetchTradeInDefault } from "@/lib/insights/trade-in-default"
import type { TradeInRow } from "@/lib/insights/trade-in-board"

// Top Shot's figures refresh about daily; one hour matches the route's edge cache.
export const revalidate = 3600

export default async function TradeInPage() {
  // 2026-12-25 (#33's class): read LIVE-FIRST through the board-cache ladder. A build prerender that
  // overran the 8 s budget served "Couldn't load this view" as the whole board until the page
  // regenerated; now a failed live read serves the last COMPLETE board under that board's own
  // fetchedAt. Only "live-degraded" (no live read AND no snapshot at all) is a failed board, and a
  // failed read still never renders as "no editions".
  const { payload, source } = await readBoardOrLive(
    "trade-in",
    () => fetchTradeInDefault(),
    BOARD_LIVE_TIMEOUT_MS,
    { liveFirst: true },
  )
  const ok = source !== "live-degraded"
  if (!ok) console.error("[insights/Trade-In Finder] initial fetch: live read failed and no snapshot to fall back to")
  const rows = ok ? (((payload.rows as TradeInRow[] | undefined) ?? [])) : []
  // R95: a read time only from a read that answered; NULL otherwise, never the render clock.
  const fetchedAt = ok ? ((payload.fetchedAt as string | null | undefined) ?? null) : null
  return (
    <>
      <DegradedDataNotice summary={summarizeDegraded([boardStatus("Trade-In Finder", ok)])} />
      <TradeInBoardClient initialRows={rows} initialFetchedAt={ok ? fetchedAt : null} initialFailed={!ok} />
    </>
  )
}
