// app/insights/allday-version-premiums/page.tsx
//
// NFL All Day Version Premiums — SERVER component (2026-12-11). Reads get_allday_version_premiums through
// lib/insights/allday-version-premiums.ts and hands the board to the client, so the ranked versions and their
// edition links are in the raw HTML.
// ⚠ `failed` is the fifth honesty layer: fetchBoardForPage returns the empty fallback on a failed read, and the
// client renders "couldn't load" from it, never "no premiums".

import AllDayVersionPremiumsClient from "./AllDayVersionPremiumsClient"
import DegradedDataNotice from "@/components/insights/DegradedDataNotice"
import { boardStatus, summarizeDegraded } from "@/lib/insights/board-status"
import { fetchBoardForPage } from "@/lib/insights/board-page-fetch"
import {
  EMPTY_ALLDAY_VERSION_PREMIUMS,
  fetchAllDayVersionPremiums,
  type AllDayVersionPremiumsPayload,
} from "@/lib/insights/allday-version-premiums"

// Sales move slowly on a closed catalogue; hourly ISR is ample (the read is ~150 ms).
export const revalidate = 3600

export default async function AllDayVersionPremiumsPage() {
  const { data, ok } = await fetchBoardForPage<AllDayVersionPremiumsPayload>(
    "All Day version premiums",
    EMPTY_ALLDAY_VERSION_PREMIUMS,
    (db) => fetchAllDayVersionPremiums(db),
  )
  return (
    <>
      <DegradedDataNotice summary={summarizeDegraded([boardStatus("All Day version premiums", ok)])} />
      <AllDayVersionPremiumsClient data={data} failed={!ok} />
    </>
  )
}
