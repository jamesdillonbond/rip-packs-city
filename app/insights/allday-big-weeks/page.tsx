// app/insights/allday-big-weeks/page.tsx
//
// Public NFL All Day Big Weeks — SERVER component. Reads the latest game week held and the week list, and hands them to
// the client as initial props, so the players and their drill-down links are in the raw server HTML. The client layers
// week switching, sorting and the player search.
//
// Metadata + JSON-LD live in layout.tsx.

import BigWeeksClient from "./BigWeeksClient"
import DegradedDataNotice from "@/components/insights/DegradedDataNotice"
import { boardStatus, summarizeDegraded } from "@/lib/insights/board-status"
import { fetchBoardForPage } from "@/lib/insights/board-page-fetch"
import { fetchBigWeeks, sortWeek, type BigWeeks } from "@/lib/insights/nfl-weeks-board"
import { errorKeepingCode } from "@/lib/error-keeping-code"

// The writer runs hourly; box scores land after each game.
export const revalidate = 600

const EMPTY: BigWeeks = { week: null, weeks: [], rows: [], notHeld: false }

export default async function AllDayBigWeeksPage() {
  const { data, fetchedAt, ok } = await fetchBoardForPage<BigWeeks>("All Day Big Weeks", EMPTY, async (db) => {
    const r = await fetchBigWeeks(db, null)
    // A failed read must reach the degraded branch, never render as "no players".
    if (r.error || !r.data) throw errorKeepingCode(r.error, "big weeks read failed")
    return r.data
  })
  return (
    <>
      <DegradedDataNotice summary={summarizeDegraded([boardStatus("All Day Big Weeks", ok)])} />
      <BigWeeksClient
        initialWeek={data.week}
        initialWeeks={data.weeks}
        initialRows={sortWeek(data.rows, "offense")}
        initialFetchedAt={ok ? fetchedAt : null}
        initialFailed={!ok}
      />
    </>
  )
}
