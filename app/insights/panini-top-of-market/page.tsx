// app/insights/panini-top-of-market/page.tsx
//
// Panini Top of Market — SERVER component (2026-12-13). Reads panini_top_of_market_board (rebuilt hourly by
// pg_cron rpc-panini-top-of-market) through lib/insights/panini-top-of-market.ts and hands it to the client,
// so the ranked table is in the raw HTML.
// ⚠ `failed` is the fifth honesty layer: fetchBoardForPage returns the empty fallback on a failed read, and the
// client renders "couldn't load" from it, never "no cards".

import PaniniTopOfMarketClient from "./PaniniTopOfMarketClient"
import DegradedDataNotice from "@/components/insights/DegradedDataNotice"
import { boardStatus, summarizeDegraded } from "@/lib/insights/board-status"
import { fetchBoardForPage } from "@/lib/insights/board-page-fetch"
import {
  EMPTY_PANINI_TOP_OF_MARKET,
  fetchPaniniTopOfMarket,
  type PaniniTopOfMarketPayload,
} from "@/lib/insights/panini-top-of-market"

// The row is rebuilt hourly; 15-minute ISR keeps the page within the hour.
export const revalidate = 900

export default async function PaniniTopOfMarketPage() {
  const { data, ok } = await fetchBoardForPage<PaniniTopOfMarketPayload>(
    "Panini top of market",
    EMPTY_PANINI_TOP_OF_MARKET,
    (db) => fetchPaniniTopOfMarket(db),
  )
  return (
    <>
      <DegradedDataNotice summary={summarizeDegraded([boardStatus("Panini top of market", ok)])} />
      <PaniniTopOfMarketClient data={data} failed={!ok} />
    </>
  )
}
