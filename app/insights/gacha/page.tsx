// app/insights/gacha/page.tsx
//
// Public on-chain gacha returns board — SERVER component. Reads the weekly cohort rows (public Polygon records via
// Dune; lib/insights/gacha-onchain-board.ts) and hands the built board to the client, so the figures are in the raw
// server HTML. A failed read reaches the degraded branch, never an empty board. Metadata + JSON-LD live in layout.tsx.

import GachaClient from "./GachaClient"
import DegradedDataNotice from "@/components/insights/DegradedDataNotice"
import { boardStatus, summarizeDegraded } from "@/lib/insights/board-status"
import { fetchBoardForPage } from "@/lib/insights/board-page-fetch"
import { buildGachaBoard, fetchGachaWeekly, type GachaBoard } from "@/lib/insights/gacha-onchain-board"
import { errorKeepingCode } from "@/lib/error-keeping-code"

// The writer runs once a day.
export const revalidate = 3600

const EMPTY: GachaBoard = { weeks: [], latestComplete: null, prices: [], priceOther: null, priceWeeks: [], lastPullDate: null, computedAt: null }

export default async function GachaPage() {
  const { data: board, ok } = await fetchBoardForPage<GachaBoard>("Courtyard pull returns", EMPTY, async (db) => {
    const r = await fetchGachaWeekly(db, { platform: "courtyard" })
    if (r.error || !r.data) throw errorKeepingCode(r.error, "gacha weekly read failed")
    return buildGachaBoard(r.data)
  })
  return (
    <>
      <DegradedDataNotice summary={summarizeDegraded([boardStatus("Courtyard pull returns", ok)])} />
      <GachaClient board={board} failed={!ok} />
    </>
  )
}
