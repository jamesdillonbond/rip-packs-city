// app/insights/set-squeeze/page.tsx
//
// Public Set Squeeze Leaderboard (Top Shot) — SERVER component. The default-view
// rows (avg_squeeze desc) come from the public topshot_set_squeeze_board view
// through lib/insights/set-squeeze-board.ts — the same query the
// /api/public/insights/set-squeeze route builds — and are handed to the client
// interactivity layer as `initialRows`. This puts the ranked table AND the per-row
// /nba-top-shot/set/<slug> drill-down links into the raw server HTML so the unique
// set-level squeeze content is crawlable. The client (SetSqueezeBoardClient)
// layers on series/tier/sort filters as progressive enhancement and only
// refetches when those change.
//
// 2026-12-14: read through the board-cache ladder (board `set-squeeze`, warmed every 15 min by
// /api/cron/refresh-insights-cache): fresh snapshot → live read → last good snapshot under its own age → only
// then the degraded notice. Before, every 5-minute regeneration read the view live (~98.7k buffers, worst 30 s)
// and board-census named it on the 12-14 5:29 PM PT deploy. See lib/insights/set-squeeze-default.ts.
//
// Metadata + JSON-LD live in layout.tsx (server-rendered).

import { readBoardOrLive } from "@/lib/insights/board-cache"
import { boardStatus, summarizeDegraded } from "@/lib/insights/board-status"
import { fetchSetSqueezeDefault } from "@/lib/insights/set-squeeze-default"
import SetSqueezeBoardClient, { type Row } from "./SetSqueezeBoardClient"

// Match the API route's 5-minute edge cache; badge data refreshes hourly. A fresh snapshot read is one PK row.
export const revalidate = 300

export default async function SetSqueezePage() {
  const { payload } = await readBoardOrLive("set-squeeze", () => fetchSetSqueezeDefault())
  // Served only if it was READ: null (or missing, on a timed-out live read with no snapshot) is a failed read,
  // rendered as unknown — never an empty leaderboard that reads as "no set qualifies".
  const rows = Array.isArray(payload.rows) ? (payload.rows as Row[]) : null
  const ok = rows !== null
  // ⚠ When the ROWS were read (a snapshot keeps its own), never the render clock; NULL ("—") on a failed read.
  const fetchedAt = ok ? ((payload.fetchedAt as string | null | undefined) ?? null) : null
  return (
    <SetSqueezeBoardClient
      initialRows={rows ?? []}
      initialDegraded={summarizeDegraded([boardStatus("Set squeeze leaderboard", ok)])}
      initialFetchedAt={fetchedAt}
    />
  )
}
