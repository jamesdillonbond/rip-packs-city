// app/insights/panini-set-completers/page.tsx
//
// Panini Set Completers — SERVER component (2026-12-11). Reads panini_set_completers (rebuilt daily by
// pg_cron rpc-panini-set-completers) through lib/insights/panini-set-completers.ts and hands the board to
// the client, so the ranked sets, their set-page links and leader links are in the raw HTML.
// ⚠ `failed` is the fifth honesty layer: fetchBoardForPage returns the empty fallback on a failed read,
// and the client renders "couldn't load" from it, never "no completers".

import PaniniSetCompletersClient from "./PaniniSetCompletersClient"
import DegradedDataNotice from "@/components/insights/DegradedDataNotice"
import { boardStatus, summarizeDegraded } from "@/lib/insights/board-status"
import { fetchBoardForPage } from "@/lib/insights/board-page-fetch"
import {
  EMPTY_PANINI_SET_COMPLETERS,
  fetchPaniniSetCompleters,
  type PaniniSetCompletersPayload,
} from "@/lib/insights/panini-set-completers"

// The table is rebuilt once a day; hourly ISR is ample.
export const revalidate = 3600

export default async function PaniniSetCompletersPage() {
  const { data, ok } = await fetchBoardForPage<PaniniSetCompletersPayload>(
    "Panini set completers",
    EMPTY_PANINI_SET_COMPLETERS,
    (db) => fetchPaniniSetCompleters(db),
  )
  return (
    <>
      <DegradedDataNotice summary={summarizeDegraded([boardStatus("Panini set completers", ok)])} />
      <PaniniSetCompletersClient data={data} failed={!ok} />
    </>
  )
}
