// app/insights/market-cap/page.tsx
//
// Public Market Cap board — SERVER component. The per-collection totals, the default
// drill-down (Top Shot players) and the Top Shot issuer-held split, read through the
// board-cache ladder (board `market-cap`, warmed every 15 min by
// /api/cron/refresh-insights-cache): fresh snapshot → live read → last complete snapshot
// under its own age → only then the degraded notice. All of it lands in the raw server
// HTML and is crawlable. The client adds the collection / grain switcher, which reads
// /api/public/insights/market-cap. Metadata + JSON-LD live in layout.tsx.
//
// Before 2026-12-07 the page read live on every render, and the 5:23 PM PT production
// build baked "Collection market caps could not be loaded" in (lib/insights/market-cap-default.ts).

import MarketCapBoardClient from "./MarketCapBoardClient"
import DegradedDataNotice from "@/components/insights/DegradedDataNotice"
import { readBoardOrLive } from "@/lib/insights/board-cache"
import { boardStatus, summarizeDegraded } from "@/lib/insights/board-status"
import {
  fetchMarketCapDefault,
  MARKET_CAP_DEFAULT_DRILL_COLLECTION,
  MARKET_CAP_DEFAULT_DRILL_GROUP,
} from "@/lib/insights/market-cap-default"
import type { MarketCapBoard } from "@/lib/insights/market-cap-board"
import IssuerHeldSplitPanel from "@/components/insights/IssuerHeldSplitPanel"
import type { IssuerSplitRow } from "@/lib/insights/topshot-issuer-split"

// Computed per call from FMV + supply tables; 15-min ISR matches the route's edge cache.
export const revalidate = 900

export default async function MarketCapPage() {
  const { payload } = await readBoardOrLive("market-cap", () => fetchMarketCapDefault())
  // A section is served only if it was READ: null (or missing, on a timed-out live read) is a
  // failed section, rendered as unknown and never as an empty board. A fresh or stale snapshot
  // always carries all three; only the `live-degraded` path can leave one missing.
  const collections = (payload.collections as MarketCapBoard | null | undefined) ?? null
  const drill = (payload.drill as MarketCapBoard | null | undefined) ?? null
  const split = (payload.split as IssuerSplitRow[] | null | undefined) ?? null
  // When the ROWS were read (a snapshot keeps its own); null unless every section read, never the render clock.
  const fetchedAt =
    collections && drill && split ? ((payload.fetchedAt as string | null | undefined) ?? null) : null
  return (
    <>
      <DegradedDataNotice
        summary={summarizeDegraded([
          boardStatus("Collection market caps", collections !== null),
          boardStatus("Market cap drill-down", drill !== null),
          boardStatus("Top Shot issuer-held split", split !== null),
        ])}
      />
      {/* Each panel also carries its own failed flag: the banner is not a substitute
          for a panel that would otherwise state "no rows" as a fact. */}
      <MarketCapBoardClient
        initialCollections={collections ?? { group: "collection", collection: null, rows: [] }}
        initialCollectionsFailed={collections === null}
        initialDrill={
          drill ?? { group: MARKET_CAP_DEFAULT_DRILL_GROUP, collection: MARKET_CAP_DEFAULT_DRILL_COLLECTION, rows: [] }
        }
        initialDrillFailed={drill === null}
        initialFetchedAt={fetchedAt}
      />
      <IssuerHeldSplitPanel rows={split ?? []} failed={split === null} />
    </>
  )
}
