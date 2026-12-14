// app/insights/gacha/page.tsx
//
// Public vaulted-card gacha board — SERVER component. Reads every live machine from v_insights_gacha_machines and hands
// them to the client as initialRows, so the machines and their numbers are in the raw server HTML. The client sorts and
// filters locally and opens one machine's odds bands and showcase cards on demand.
//
// Metadata + JSON-LD live in layout.tsx.

import GachaClient from "./GachaClient"
import DegradedDataNotice from "@/components/insights/DegradedDataNotice"
import { boardStatus, summarizeDegraded } from "@/lib/insights/board-status"
import { fetchBoardForPage } from "@/lib/insights/board-page-fetch"
import { fetchGachaBoard, type GachaRow } from "@/lib/insights/gacha-board"

// The writer runs every 15 minutes; the route's edge cache is 10.
export const revalidate = 600

export default async function GachaPage() {
  const { data: rows, fetchedAt, ok } = await fetchBoardForPage<GachaRow[]>(
    "Gacha Machines",
    [],
    async (db) => {
      const r = await fetchGachaBoard(db, { platform: "courtyard", limit: 500 })
      // A failed read must reach the degraded branch, never render as "no machines".
      if (r.error || !r.data) throw new Error(r.error?.message ?? "gacha board read failed")
      return r.data
    },
  )
  return (
    <>
      <DegradedDataNotice summary={summarizeDegraded([boardStatus("Gacha Machines", ok)])} />
      <GachaClient initialRows={rows} initialFetchedAt={ok ? fetchedAt : null} initialFailed={!ok} />
    </>
  )
}
