// app/insights/pulls/page.tsx
//
// Public Pulls feed — SERVER component. Reads the precomputed board (rewritten every 20 min) and
// hands it to the client as `initialBoard`, so the rips and their links are in the raw server
// HTML. The client switches lists and collections locally — no refetch. Metadata + JSON-LD live
// in layout.tsx.

import PullsClient from "./PullsClient"
import DegradedDataNotice from "@/components/insights/DegradedDataNotice"
import { boardStatus, summarizeDegraded } from "@/lib/insights/board-status"
import { fetchBoardForPage } from "@/lib/insights/board-page-fetch"
import { EMPTY_PULLS_BOARD, type PullsBoard } from "@/lib/insights/pulls-board"
import { fetchPullsBoard } from "@/lib/insights/pulls-fetch"

export const revalidate = 300

export default async function PullsPage() {
  const { data: board, fetchedAt, ok } = await fetchBoardForPage<PullsBoard>("Pulls", EMPTY_PULLS_BOARD, (db) => fetchPullsBoard(db))
  return (
    <>
      <DegradedDataNotice summary={summarizeDegraded([boardStatus("Pulls", ok)])} />
      <PullsClient initialBoard={board} initialFetchedAt={ok ? fetchedAt : null} initialFailed={!ok} />
    </>
  )
}
