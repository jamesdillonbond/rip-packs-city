// app/insights/serial-premiums/page.tsx
//
// Public Serial Premiums — SERVER component. Fetches the default-view rows (#1
// mint, all tiers, last 90d, premium desc) directly from the public
// topshot_serial_premiums_board view — exactly the default the
// /api/public/insights/serial-premiums route serves — and hands them to the
// client interactivity layer as `initialRows`. This puts the ranked board AND
// the per-row drill-down links into the raw server HTML so the unique content
// (the extreme #1 premiums + player/set/multiple) is crawlable — the SEO thesis
// of this surface.
//
// The client (SerialPremiumsBoardClient) layers the #1/perfect headline toggle +
// tier + window + sort filters on top as progressive enhancement and only
// refetches when the user changes them.
//
// Metadata + JSON-LD live in layout.tsx (server-rendered).

import SerialPremiumsBoardClient from "./SerialPremiumsBoardClient"
import DegradedDataNotice from "@/components/insights/DegradedDataNotice"
import { readBoardOrLive } from "@/lib/insights/board-cache"
import { boardStatus, summarizeDegraded } from "@/lib/insights/board-status"
import { fetchSerialPremiumsDefault } from "@/lib/insights/serial-premiums-default"
import type { SerialBoardRow } from "@/lib/serial-premiums-board"

// 15-min ISR matches the route's edge cache and the warm cadence.
export const revalidate = 900

export default async function SerialPremiumsPage() {
  // 2026-12-12: the snapshot ladder (fresh → live → last-good), not a live read under the 8 s budget —
  // the 6:02 PM PT 12-10 regeneration overran it. See lib/insights/serial-premiums-default.ts.
  const { payload } = await readBoardOrLive("serial-premiums", () => fetchSerialPremiumsDefault())
  // Served only if it was READ: null (or missing) is a failed read, never an empty board.
  const rows = Array.isArray(payload.rows) ? (payload.rows as SerialBoardRow[]) : null
  const ok = rows !== null
  // When the ROWS were read (a snapshot keeps its own), never the render clock; withheld on a failed read.
  const fetchedAt = (payload.fetchedAt as string | null | undefined) ?? null
  return (
    <>
      <DegradedDataNotice summary={summarizeDegraded([boardStatus("Serial premiums", ok)])} />
      {/* ⚠ The banner above is NOT a substitute: without this the board states
          "No qualifying … sales in this window." as a fact about the window.
          Fix per PANEL, not per page. */}
      <SerialPremiumsBoardClient initialRows={rows ?? []} initialFetchedAt={ok ? fetchedAt : null} initialFailed={!ok} />
    </>
  )
}
