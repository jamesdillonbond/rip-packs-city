// app/insights/allday-serial-premiums/page.tsx
//
// NFL All Day Serial Premiums (2026-10-28) — SERVER component. Same shape as /insights/serial-premiums: the default
// view (#1 mint, all tiers, 90 days, premium desc) is read server-side from allday_serial_premiums_board through the
// shared fetchSerialPremiums, so the ranked board and its /nfl-all-day drill-down links are in the raw HTML. The
// shared client starts on All Day (`collection`) and refetches only when a filter changes.
//
// 2026-12-09: read through the board-cache ladder (board `allday-serial-premiums`, warmed every 15 min by
// /api/cron/refresh-insights-cache): fresh snapshot → live read → last good snapshot under its own age → only then
// the degraded notice. Before, the page read live on every render and board-census named it on the 4:05 PM PT
// 12-08 deploy (lib/insights/allday-serial-premiums-default.ts).
//
// Metadata + JSON-LD live in layout.tsx (server-rendered).

import SerialPremiumsBoardClient from "../serial-premiums/SerialPremiumsBoardClient"
import DegradedDataNotice from "@/components/insights/DegradedDataNotice"
import { readBoardOrLive } from "@/lib/insights/board-cache"
import { boardStatus, summarizeDegraded } from "@/lib/insights/board-status"
import { fetchAllDaySerialPremiumsDefault } from "@/lib/insights/allday-serial-premiums-default"
import type { SerialBoardRow } from "@/lib/serial-premiums-board"

// 15-min ISR matches the route's edge cache and the warm cadence.
export const revalidate = 900

export default async function AllDaySerialPremiumsPage() {
  const { payload } = await readBoardOrLive("allday-serial-premiums", () => fetchAllDaySerialPremiumsDefault())
  // Served only if it was READ: null (or missing, on a timed-out live read with no snapshot) is a failed
  // read, rendered as unknown and never as an empty board.
  const rows = Array.isArray(payload.rows) ? (payload.rows as SerialBoardRow[]) : null
  const ok = rows !== null
  // When the ROWS were read (a snapshot keeps its own), never the render clock; withheld below on a failed read.
  const fetchedAt = (payload.fetchedAt as string | null | undefined) ?? null
  return (
    <>
      <DegradedDataNotice summary={summarizeDegraded([boardStatus("Serial premiums", ok)])} />
      <SerialPremiumsBoardClient
        initialRows={rows ?? []}
        initialFetchedAt={ok ? fetchedAt : null}
        initialFailed={!ok}
        collection="nfl-all-day"
      />
    </>
  )
}
