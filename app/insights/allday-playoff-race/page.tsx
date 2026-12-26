// app/insights/allday-playoff-race/page.tsx
//
// Public "Road to the Super Bowl" board for NFL All Day — SERVER component. Reads the 32 teams and the past playoff runs,
// each on its own, so one failed read leaves the other panel standing. Metadata + JSON-LD live in layout.tsx.

import PlayoffRaceClient from "./PlayoffRaceClient"
import PlayoffRunsPanel from "./PlayoffRunsPanel"
import DegradedDataNotice from "@/components/insights/DegradedDataNotice"
import { boardStatus, summarizeDegraded } from "@/lib/insights/board-status"
import { fetchBoardForPage } from "@/lib/insights/board-page-fetch"
import { fetchPlayoffRuns, fetchRaceTeams, type RunRow, type TeamRow } from "@/lib/insights/allday-playoff-race"
import { errorKeepingCode } from "@/lib/error-keeping-code"

// Standings are read every two hours and the market an hour later.
export const revalidate = 900

export default async function AllDayPlayoffRacePage() {
  const [teams, runs] = await Promise.all([
    fetchBoardForPage<TeamRow[]>("NFL playoff race", [], async (db) => {
      const r = await fetchRaceTeams(db as never)
      if (!r.data) throw errorKeepingCode(r.error, "playoff race read failed")
      return r.data
    }),
    fetchBoardForPage<RunRow[]>("Past playoff runs", [], async (db) => {
      const r = await fetchPlayoffRuns(db as never)
      if (!r.data) throw errorKeepingCode(r.error, "playoff runs read failed")
      return r.data
    }),
  ])
  return (
    <>
      <DegradedDataNotice summary={summarizeDegraded([boardStatus("NFL playoff race", teams.ok), boardStatus("Past playoff runs", runs.ok)])} />
      <PlayoffRaceClient teams={teams.data} failed={!teams.ok}>
        <PlayoffRunsPanel runs={runs.data} failed={!runs.ok} names={Object.fromEntries(teams.data.map((t) => [t.team_abbr, t.team_name]))} />
      </PlayoffRaceClient>
    </>
  )
}
