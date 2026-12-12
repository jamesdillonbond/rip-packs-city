// app/insights/rookie-board/page.tsx
//
// Server component for the public Rookie Edition Board. Fetches the whole board
// (both rookie classes, ~560 rows) once and passes it to the client, so the grouped per-parallel
// tables + drill-down links render in the raw server HTML (crawlable — the SEO
// thesis). The client layers grouping, mode/tier/parallel filters, and the burn-
// rankings view on top without refetching (the dataset is small enough to filter
// in-memory).
//
// The differentiator vs the rookie-tracker competitor: per-PARALLEL FMV with a
// confidence tag (Standard $389 HIGH · Hexwave $672 MEDIUM · Jukebox $1,794 LOW),
// not one blended average per moment.

import RookieBoardClient from "./RookieBoardClient"
import DegradedDataNotice from "@/components/insights/DegradedDataNotice"
import { readBoardOrLive } from "@/lib/insights/board-cache"
import { boardStatus, summarizeDegraded } from "@/lib/insights/board-status"
import { fetchRookieEditionBoardDefault } from "@/lib/insights/rookie-edition-board-default"
import type { RookieEditionRow } from "@/lib/rookie-edition-board"

// 15-min ISR matches the warm cadence of the board-cache snapshot behind it.
export const revalidate = 900

export default async function RookieBoardPage() {
  // 2026-12-12: the snapshot ladder (fresh → live → last-good), not a live read under the 8 s budget —
  // the 4:02 AM PT 12-11 regeneration overran it. See lib/insights/rookie-edition-board-default.ts.
  const { payload } = await readBoardOrLive("rookie-edition-board", () => fetchRookieEditionBoardDefault())
  // Served only if it was READ: null (or missing, on a timed-out live read with no snapshot) is a failed
  // read, rendered as unknown and never as an empty board.
  const rows = Array.isArray(payload.rows) ? (payload.rows as RookieEditionRow[]) : null
  const ok = rows !== null
  // When the ROWS were read (a snapshot keeps its own), never the render clock; withheld on a failed read.
  const fetchedAt = (payload.fetchedAt as string | null | undefined) ?? null
  return (
    <>
      <DegradedDataNotice summary={summarizeDegraded([boardStatus("Rookie board", ok)])} />
      {/*
        ⚠ `initialFailed` is the FIFTH honesty layer, and the banner above is NOT a
        substitute for it — the 2026-08-24 sweep that fixed five boards records that
        all five already had one. A failed read arrives below as `[]` carrying NO
        PROVENANCE but for this flag.
        ⚠ This client NEVER refetches — `const rows = initialRows`, no state and no
        effect — so "No rookie editions match those filters." stands for the whole visit.
      */}
      <RookieBoardClient initialRows={rows ?? []} initialFetchedAt={ok ? fetchedAt : null} initialFailed={!ok} />
    </>
  )
}
