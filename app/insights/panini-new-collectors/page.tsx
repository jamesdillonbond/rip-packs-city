// app/insights/panini-new-collectors/page.tsx
//
// Panini New Collectors — SERVER component (2026-12-11). Reads panini_new_collectors_board (rebuilt daily by
// pg_cron rpc-panini-new-collectors) through lib/insights/panini-new-collectors.ts and hands it to the client,
// so the month table, gateway products and players are in the raw HTML.
// ⚠ `failed` is the fifth honesty layer: fetchBoardForPage returns the empty fallback on a failed read, and the
// client renders "couldn't load" from it, never "no new collectors".

import PaniniNewCollectorsClient from "./PaniniNewCollectorsClient"
import DegradedDataNotice from "@/components/insights/DegradedDataNotice"
import { boardStatus, summarizeDegraded } from "@/lib/insights/board-status"
import { fetchBoardForPage } from "@/lib/insights/board-page-fetch"
import {
  EMPTY_PANINI_NEW_COLLECTORS,
  fetchPaniniNewCollectors,
  type PaniniNewCollectorsPayload,
} from "@/lib/insights/panini-new-collectors"

// The row is rebuilt once a day; hourly ISR is ample.
export const revalidate = 3600

export default async function PaniniNewCollectorsPage() {
  const { data, ok } = await fetchBoardForPage<PaniniNewCollectorsPayload>(
    "Panini new collectors",
    EMPTY_PANINI_NEW_COLLECTORS,
    (db) => fetchPaniniNewCollectors(db),
  )
  return (
    <>
      <DegradedDataNotice summary={summarizeDegraded([boardStatus("Panini new collectors", ok)])} />
      <PaniniNewCollectorsClient data={data} failed={!ok} />
    </>
  )
}
