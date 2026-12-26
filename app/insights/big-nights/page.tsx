// app/insights/big-nights/page.tsx
//
// Public Top Shot Big Nights — SERVER component. Reads the latest game night held (every player who played, best
// fantasy line first) and the night list, and hands them to the client as initial props, so the players and their
// drill-down links are in the raw server HTML. The client layers night switching, sorting and the player search.
//
// Metadata + JSON-LD live in layout.tsx.

import BigNightsClient from "./BigNightsClient"
import DegradedDataNotice from "@/components/insights/DegradedDataNotice"
import { boardStatus, summarizeDegraded } from "@/lib/insights/board-status"
import { fetchBoardForPage } from "@/lib/insights/board-page-fetch"
import { fetchBigNights, type BigNights } from "@/lib/insights/nba-nights-board"
import { errorKeepingCode } from "@/lib/error-keeping-code"

// The writer runs hourly; box scores land through the night.
export const revalidate = 600

const EMPTY: BigNights = { date: null, dates: [], rows: [], notHeld: false }

export default async function BigNightsPage() {
  const { data, fetchedAt, ok } = await fetchBoardForPage<BigNights>("Big Nights", EMPTY, async (db) => {
    const r = await fetchBigNights(db, null)
    // A failed read must reach the degraded branch, never render as "no players".
    if (r.error || !r.data) throw errorKeepingCode(r.error, "big nights read failed")
    return r.data
  })
  return (
    <>
      <DegradedDataNotice summary={summarizeDegraded([boardStatus("Big Nights", ok)])} />
      <BigNightsClient
        initialDate={data.date}
        initialDates={data.dates}
        initialRows={data.rows}
        initialFetchedAt={ok ? fetchedAt : null}
        initialFailed={!ok}
      />
    </>
  )
}
