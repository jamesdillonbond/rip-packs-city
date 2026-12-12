// app/insights/candy-set-completers/page.tsx
//
// Candy Set Completers — SERVER component (2026-12-11). Reads candy_set_completers (rebuilt daily by pg_cron
// rpc-candy-set-completers from Candy's on-chain census) through lib/candy/set-completers.ts and hands the board
// to the client, so the ranked sets, their set-page links and leader links are in the raw HTML.
// ⚠ `failed` is the fifth honesty layer: fetchBoardForPage returns the empty fallback on a failed read, and the
// client renders "couldn't load" from it, never "no completers".

import CandySetCompletersClient from "./CandySetCompletersClient"
import DegradedDataNotice from "@/components/insights/DegradedDataNotice"
import { boardStatus, summarizeDegraded } from "@/lib/insights/board-status"
import { fetchBoardForPage } from "@/lib/insights/board-page-fetch"
import {
  EMPTY_CANDY_SET_COMPLETERS,
  fetchCandySetCompleters,
  type CandySetCompletersPayload,
} from "@/lib/candy/set-completers"

// The table is rebuilt once a day; hourly ISR is ample.
export const revalidate = 3600

export default async function CandySetCompletersPage() {
  const { data, ok } = await fetchBoardForPage<CandySetCompletersPayload>(
    "Candy set completers",
    EMPTY_CANDY_SET_COMPLETERS,
    (db) => fetchCandySetCompleters(db),
  )
  return (
    <>
      <DegradedDataNotice summary={summarizeDegraded([boardStatus("Candy set completers", ok)])} />
      <CandySetCompletersClient data={data} failed={!ok} />
    </>
  )
}
