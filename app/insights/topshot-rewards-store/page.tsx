// app/insights/topshot-rewards-store/page.tsx
//
// Public "What a Trade Ticket buys" board (Top Shot rewards store) — SERVER component. Three lists and the totals, each its
// own read, so one failed read leaves the others standing. Metadata + JSON-LD live in layout.tsx.

import RewardsStoreClient from "./RewardsStoreClient"
import DegradedDataNotice from "@/components/insights/DegradedDataNotice"
import { boardStatus, summarizeDegraded } from "@/lib/insights/board-status"
import { fetchBoardForPage } from "@/lib/insights/board-page-fetch"
import { STORE_SORTS, fetchStoreRows, fetchStoreSummary, type StoreRow, type StoreSort, type StoreSummary } from "@/lib/insights/topshot-rewards-store"
import { errorKeepingCode } from "@/lib/error-keeping-code"

export const revalidate = 600

const NAMES: Record<StoreSort, string> = { value: "Best value", bought: "Most bought", recent: "Latest sales" }

export default async function TopShotRewardsStorePage() {
  const [summary, ...lists] = await Promise.all([
    fetchBoardForPage<StoreSummary | null>("Rewards store totals", null, async (db) => {
      const r = await fetchStoreSummary(db as never)
      if (!r.data) throw errorKeepingCode(r.error, "rewards store totals read failed")
      return r.data
    }),
    ...STORE_SORTS.map((sort) =>
      fetchBoardForPage<StoreRow[]>(NAMES[sort], [], async (db) => {
        const r = await fetchStoreRows(db as never, sort)
        if (!r.data) throw errorKeepingCode(r.error, "rewards store read failed")
        return r.data
      }),
    ),
  ])
  // null = that list could not be read; [] = read, and nothing sold
  const bySort = Object.fromEntries(STORE_SORTS.map((s, i) => [s, lists[i].ok ? lists[i].data : null])) as Record<StoreSort, StoreRow[] | null>
  return (
    <>
      <DegradedDataNotice
        summary={summarizeDegraded([boardStatus("Rewards store totals", summary.ok), ...STORE_SORTS.map((s, i) => boardStatus(NAMES[s], lists[i].ok))])}
      />
      <RewardsStoreClient lists={bySort} summary={summary.data} />
    </>
  )
}
