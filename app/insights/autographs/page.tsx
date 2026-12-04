// app/insights/autographs/page.tsx
//
// Public Autographs board — SERVER component. Reads the default view (NBA Top
// Shot, cheapest live ask first) from v_insights_autographs and hands it to the
// client as initialRows, so the signed editions and their drill-down links are
// in the raw server HTML. The client layers the collection / sort tabs.
//
// Metadata + JSON-LD live in layout.tsx.

import AutographsBoardClient from "./AutographsBoardClient"
import DegradedDataNotice from "@/components/insights/DegradedDataNotice"
import { boardStatus, summarizeDegraded } from "@/lib/insights/board-status"
import { readBoardOrLive } from "@/lib/insights/board-cache"
import { fetchAutographsDefault } from "@/lib/insights/autographs-default"
import type { AutographRow } from "@/lib/insights/autographs-board"

// 15 minutes — the warm cron's interval. It was an hour while every regeneration ran the view
// itself; through the ladder a regeneration is one snapshot row, and a shorter window also bounds
// how long a build-time render that found neither a live read nor a snapshot can be served.
export const revalidate = 900

export default async function AutographsPage() {
  // Fresh snapshot → live → last-good snapshot (#33's class, 2026-12-04). A cold read of the
  // view that overran the 8 s budget used to cache "Couldn't load this view" as the whole board
  // for this page's full hour (three times in two days, once baked in by a deploy's prerender).
  // Only "live-degraded" — no live read AND no snapshot at all — is a failed board now; a
  // last-good snapshot is a complete board under its own fetchedAt, which the client stamps.
  const { payload, source } = await readBoardOrLive("autographs", () => fetchAutographsDefault())
  const ok = source !== "live-degraded"
  const rows: AutographRow[] = ok ? ((payload.rows as AutographRow[] | undefined) ?? []) : []
  const fetchedAt = ok ? ((payload.fetchedAt as string | null | undefined) ?? null) : null
  return (
    <>
      <DegradedDataNotice summary={summarizeDegraded([boardStatus("Autographs", ok)])} />
      <AutographsBoardClient initialRows={rows} initialFetchedAt={ok ? fetchedAt : null} initialFailed={!ok} />
    </>
  )
}
