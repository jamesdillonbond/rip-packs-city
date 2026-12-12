// app/insights/underpriced-serials/page.tsx
//
// Public Underpriced #1s & Perfect Mints — SERVER component. Fetches the
// default-view rows (all headline serials, all tiers, discount desc) directly
// from the public topshot_underpriced_serials_board view — exactly the default
// the /api/public/insights/underpriced-serials route serves — and hands them to
// the client interactivity layer as `initialRows`. This puts the ranked board
// AND the per-row drill-down + buy links into the raw server HTML so the unique
// content (the live underpriced serials) is crawlable — the SEO thesis.
//
// The client (UnderpricedSerialsBoardClient) layers the headline / tier /
// quality / sort filters on top as progressive enhancement and only refetches
// when the user changes them.
//
// Metadata + JSON-LD live in layout.tsx (server-rendered).

import UnderpricedSerialsBoardClient from "./UnderpricedSerialsBoardClient"
import DegradedDataNotice from "@/components/insights/DegradedDataNotice"
import { readBoardOrLive } from "@/lib/insights/board-cache"
import { boardStatus, summarizeDegraded } from "@/lib/insights/board-status"
import { fetchUnderpricedSerialsDefault } from "@/lib/insights/underpriced-serials-default"
import type { UnderpricedRow } from "@/lib/underpriced-serials-board"

// The backing view reads the serial-FMV estimate; 15-min ISR matches the route's edge cache and the
// warm cadence. The listings spine refreshes on the ingest's cadence.
export const revalidate = 900

export default async function UnderpricedSerialsPage() {
  // 2026-12-12: the snapshot ladder (fresh → live → last-good), not a live read under the 8 s budget —
  // the 10:46 AM PT 12-10 regeneration overran it. See lib/insights/underpriced-serials-default.ts.
  const { payload } = await readBoardOrLive("underpriced-serials", () => fetchUnderpricedSerialsDefault())
  // Served only if it was READ: null (or missing) is a failed read, never an empty board.
  const rows = Array.isArray(payload.rows) ? (payload.rows as UnderpricedRow[]) : null
  const ok = rows !== null
  // When the ROWS were read (a snapshot keeps its own), never the render clock; withheld on a failed read.
  const fetchedAt = (payload.fetchedAt as string | null | undefined) ?? null
  // When the listings were last refreshed, independent of how many rows the board has: an EMPTY board has
  // no rows to date it. Its own read's failure is null (unknown), and the client then claims no freshness.
  const listingsSeenAt = typeof payload.listingsSeenAt === "string" ? payload.listingsSeenAt : null
  return (
    <>
      <DegradedDataNotice summary={summarizeDegraded([boardStatus("Underpriced serials", ok)])} />
      {/* ⚠ The banner above is NOT a substitute: without this the board states
          "No underpriced headline serials right now" — a claim about the MARKET —
          out of a failed read. Fix per PANEL, not per page. */}
      <UnderpricedSerialsBoardClient initialRows={rows ?? []} initialFetchedAt={ok ? fetchedAt : null} initialFailed={!ok} initialListingsSeenAt={listingsSeenAt} />
    </>
  )
}
