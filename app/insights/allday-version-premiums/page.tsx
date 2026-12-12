// app/insights/allday-version-premiums/page.tsx
//
// NFL All Day Version Premiums — SERVER component (2026-12-11). Reads get_allday_version_premiums through
// lib/insights/allday-version-premiums.ts and hands the board to the client, so the ranked versions and their
// edition links are in the raw HTML.
//
// 2026-12-12: read through the board-cache ladder (board `allday-version-premiums`, warmed every 15 min by
// /api/cron/refresh-insights-cache): fresh snapshot → live read → last good snapshot under its own age → only then
// the degraded notice. Before, the page read live under an 8 s budget; the read is 3.5 s mean / 15.9 s worst, and
// the 11:28 AM PT 12-12 regeneration served "couldn't load" for the hour (lib/insights/allday-version-premiums-default.ts).
// ⚠ `failed` is the fifth honesty layer: a failed read reaches the client as failed, never as "no premiums".

import AllDayVersionPremiumsClient from "./AllDayVersionPremiumsClient"
import DegradedDataNotice from "@/components/insights/DegradedDataNotice"
import { readBoardOrLive } from "@/lib/insights/board-cache"
import { boardStatus, summarizeDegraded } from "@/lib/insights/board-status"
import { fetchAllDayVersionPremiumsDefault } from "@/lib/insights/allday-version-premiums-default"
import {
  EMPTY_ALLDAY_VERSION_PREMIUMS,
  type AllDayVersionPremiumRow,
  type AllDayVersionPremiumSummary,
} from "@/lib/insights/allday-version-premiums"

// 15-min ISR matches the warm cadence.
export const revalidate = 900

export default async function AllDayVersionPremiumsPage() {
  const { payload } = await readBoardOrLive("allday-version-premiums", () => fetchAllDayVersionPremiumsDefault())
  // Served only if it was READ: null (or missing, on a timed-out live read with no snapshot) is a failed
  // read, rendered as unknown and never as an empty board.
  const rows = Array.isArray(payload.rows) ? (payload.rows as AllDayVersionPremiumRow[]) : null
  const ok = rows !== null
  const summary = Array.isArray(payload.summary) ? (payload.summary as AllDayVersionPremiumSummary[]) : []
  // When the ROWS were read (a snapshot keeps its own), never the render clock; withheld on a failed read.
  const fetchedAt = ok ? ((payload.fetchedAt as string | null | undefined) ?? null) : null
  const data = ok ? { rows, summary, fetchedAt } : EMPTY_ALLDAY_VERSION_PREMIUMS
  return (
    <>
      <DegradedDataNotice summary={summarizeDegraded([boardStatus("All Day version premiums", ok)])} />
      <AllDayVersionPremiumsClient data={data} failed={!ok} />
    </>
  )
}
