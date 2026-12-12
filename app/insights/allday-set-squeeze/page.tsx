// app/insights/allday-set-squeeze/page.tsx
//
// NFL All Day's set squeeze leaderboard — SERVER component. Same shape as
// /insights/set-squeeze: the default view (avg squeeze desc) is read server-side
// from allday_set_squeeze_board through the shared fetchSetSqueezeBoard, so the
// ranked table and its All Day set links are in the raw HTML. The client starts
// on All Day (`initialCollection`), so its seed and its toggle agree from the
// first paint.
//
// 2026-12-12: read through the board-cache ladder (board `allday-set-squeeze`, warmed every 15 min by
// /api/cron/refresh-insights-cache): fresh snapshot → live read → last good snapshot under its own age → only
// then the degraded notice. Before, the page read live under the 8 s budget and overran twice in a week
// (lib/insights/allday-set-squeeze-default.ts).

import { readBoardOrLive } from "@/lib/insights/board-cache"
import { boardStatus, summarizeDegraded } from "@/lib/insights/board-status"
import { fetchAllDaySetSqueezeDefault } from "@/lib/insights/allday-set-squeeze-default"
import SetSqueezeBoardClient, { type Row } from "../set-squeeze/SetSqueezeBoardClient"

// Match the API route's 5-minute edge cache; badge data refreshes hourly. A fresh snapshot read is one PK row.
export const revalidate = 300

export default async function AllDaySetSqueezePage() {
  const { payload } = await readBoardOrLive("allday-set-squeeze", () => fetchAllDaySetSqueezeDefault())
  // Served only if it was READ: null (or missing, on a timed-out live read with no snapshot) is a failed read,
  // rendered as unknown — never an empty leaderboard that reads as "no set qualifies".
  const rows = Array.isArray(payload.rows) ? (payload.rows as Row[]) : null
  const ok = rows !== null
  // When the ROWS were read (a snapshot keeps its own), never the render clock; NULL ("—") on a failed read.
  const fetchedAt = ok ? ((payload.fetchedAt as string | null | undefined) ?? null) : null
  return (
    <SetSqueezeBoardClient
      initialRows={rows ?? []}
      initialCollection="nfl-all-day"
      initialDegraded={summarizeDegraded([boardStatus("Set squeeze leaderboard", ok)])}
      initialFetchedAt={fetchedAt}
    />
  )
}
