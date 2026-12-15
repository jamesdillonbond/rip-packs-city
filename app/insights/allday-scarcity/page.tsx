// app/insights/allday-scarcity/page.tsx
//
// Public NFL All Day Scarcity Board — SERVER component. The default-view rows
// (scarcity desc, statistically-meaningful cohort) come from the public
// allday_scarcity_board view through lib/insights/allday-scarcity-board.ts — the
// SAME query object the API route builds — and are handed to the client
// interactivity layer as `initialRows`. This puts the ranked table AND the
// per-row /nfl-all-day/edition/<external_id> drill-down links into the raw server
// HTML so the unique scarcity content is crawlable. The client
// (AllDayScarcityBoardClient) layers on tier/sort filters as progressive
// enhancement and only refetches when those change.
//
// 2026-12-14: read through the board-cache ladder (board `allday-scarcity`, warmed every 15 min by
// /api/cron/refresh-insights-cache): fresh snapshot → live read → last good snapshot under its own age → only
// then the degraded notice. Before, the page read live under the 8 s budget and board-census named it on two
// production deploys (12-12, 12-14). See lib/insights/allday-scarcity-default.ts.
//
// Metadata + JSON-LD live in layout.tsx (server-rendered).

import { readBoardOrLive } from "@/lib/insights/board-cache"
import { boardStatus, summarizeDegraded } from "@/lib/insights/board-status"
import { fetchAllDayScarcityDefault } from "@/lib/insights/allday-scarcity-default"
import AllDayScarcityBoardClient, { type Row } from "./AllDayScarcityBoardClient"
import AllDaySupplyPanel from "@/components/insights/AllDaySupplyPanel"

// Match the API route's 30-minute edge cache (editions change slowly). A fresh snapshot read is one PK row.
export const revalidate = 1800

export default async function AllDayScarcityPage() {
  // 2026-12-11: the supply panel reads its own source and fails on its own (fix per panel, not per page).
  const [{ payload }, supplyPanel] = await Promise.all([
    readBoardOrLive("allday-scarcity", () => fetchAllDayScarcityDefault()),
    AllDaySupplyPanel(),
  ])
  // Served only if it was READ: null (or missing, on a timed-out live read with no snapshot) is a failed read,
  // rendered as unknown — never an empty table that reads as "no edition is scarcer than its family".
  const rows = Array.isArray(payload.rows) ? (payload.rows as Row[]) : null
  const ok = rows !== null
  // ⚠ When the ROWS were read (a snapshot keeps its own), never the render clock; NULL ("—") on a failed read.
  // "Updated <now>" on a failed read told the reader our numbers were current at the moment the board had none.
  const fetchedAt = ok ? ((payload.fetchedAt as string | null | undefined) ?? null) : null
  return (
    <AllDayScarcityBoardClient
      initialRows={rows ?? []}
      initialDegraded={summarizeDegraded([boardStatus("Scarcity board", ok)])}
      initialFetchedAt={fetchedAt}
      supplySlot={supplyPanel}
    />
  )
}
