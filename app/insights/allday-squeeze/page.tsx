// app/insights/allday-squeeze/page.tsx
//
// NFL All Day's lock-rate squeeze board — SERVER component. Same shape as
// /insights/squeeze: the default view (squeeze >= 50, squeeze desc) of
// allday_squeeze_board is in the raw HTML, with its /nfl-all-day/edition/<id>
// links. The client starts on All Day (`initialCollection`), so its seed and its
// toggle agree from the first paint.
//
// 2026-12-04: read through the board-cache ladder (board `allday-squeeze`, warmed
// by /api/cron/refresh-insights-cache), as Top Shot's board has been since 11-26.
// Before, every 5-minute regeneration ran the view live, and that read crossed the
// 8 s board budget 6 times in the week to 12-04 — each one served as "couldn't
// load" for the whole revalidate window. Now: fresh snapshot → live read → last
// complete snapshot (with its own age) → only then the honest degraded state.

import { readBoardOrLive } from "@/lib/insights/board-cache"
import { degradedFromSource } from "@/lib/insights/board-status"
import { fetchAllDaySqueezeDefault } from "@/lib/insights/squeeze-board"
import SqueezeBoardClient, { type Row } from "../squeeze/SqueezeBoardClient"

// Match the API route's 5-minute edge cache; badge_editions refreshes hourly.
export const revalidate = 300

export default async function AllDaySqueezePage() {
  const { payload, source } = await readBoardOrLive("allday-squeeze", () => fetchAllDaySqueezeDefault())
  // "live-degraded" = no live read AND no snapshot: the board failed. Its rows are
  // dropped rather than trusted, so an empty table can only mean a successful read.
  const failed = source === "live-degraded"
  const rows = failed ? [] : ((payload.rows as Row[] | undefined) ?? [])
  // The time the ROWS were read (a snapshot keeps its own), NULL when the read
  // failed — never the render clock (see /insights/squeeze).
  const initialFetchedAt = failed ? null : ((payload.fetched_at as string | null | undefined) ?? null)
  return (
    <SqueezeBoardClient
      initialRows={rows}
      initialCollection="nfl-all-day"
      initialDegraded={degradedFromSource(source, "Squeeze board")}
      initialFetchedAt={initialFetchedAt}
    />
  )
}
