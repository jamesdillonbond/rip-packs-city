// app/insights/pack-sniper/page.tsx
//
// ⚠ RETIRED 2026-12-21: next.config.ts 308s /insights/pack-sniper to the collection's
// Packs tab before this page runs, so it is unreachable. Each pack page now carries its
// Sniper row (components/packs/PackPageSniper.tsx) and the full ranked list lives in the
// Sniper tab's Packs toggle. Kept on disk because its guards still read it.
//
// Public Pack Sniper deal board — SERVER component. Fetches the default view
// (Top Shot, MATCHING the client's default — high-variance packs INCLUDED and
// flagged, not hidden; see fetchInitial) via the
// shared getPackDeals() helper and hands them to the client interactivity layer
// as initialDeals. This puts the ranked table AND the per-row drill-down links
// (/<collection>/pack/dist/<distId>) into the raw server HTML so the unique
// content is crawlable. The client (PackSniperClient) layers on the collection
// toggle, the show/hide-high-variance toggle, and refetch.
//
// RANK, DON'T PRICE — see lib/packs/pack-deals.ts for the honesty rationale.
// Metadata + JSON-LD live in layout.tsx.

import type { BookFreshness, PackDeal } from "@/lib/packs/pack-deals"
import DegradedDataNotice from "@/components/insights/DegradedDataNotice"
import { boardStatus, summarizeDegraded } from "@/lib/insights/board-status"
import { BOARD_LIVE_TIMEOUT_MS, readBoardOrLive } from "@/lib/insights/board-cache"
import { fetchPackSniperDefault } from "@/lib/insights/pack-sniper-default"
import PackSniperClient from "./PackSniperClient"

// Live Dapper Studio fetch is memoized 2m; the API CDN-caches 5m. Match here.
export const revalidate = 300

async function fetchInitial(): Promise<{ deals: PackDeal[]; book: BookFreshness | null; fetchedAt: string | null; ok: boolean }> {
  try {
    // Default crawlable view: Top Shot, MATCHING THE CLIENT DEFAULT.
    //
    // ⚠ This was `includeHighVariance: false` and it rendered an EMPTY TABLE into
    // the server HTML — the exact opposite of the header's stated purpose above.
    // Measured live 2026-08-23 against the served response:
    //
    //   TS include_high_variance=false → matched 84, highVariance 84, returned 0
    //   TS include_high_variance=true  → matched 84, highVariance 84, returned 84
    //   AD include_high_variance=false → 30   (no-change control: the filter, not
    //   AD include_high_variance=true  → 95    a broken API)
    //
    // EVERY matched Top Shot pack is currently high-variance, so hiding them hid
    // the whole board. The 2026-07-09 client reconciliation already defaulted the
    // other way for exactly this reason — "defaulting to hide would render an
    // empty board whenever every listed pack is high-variance, which is common" —
    // and the server half was never updated.
    //
    // ⚠ THE CLIENT FIX MASKED THIS. Humans see 84 rows because PackSniperClient
    // refetches with `true`; only a crawler, or a measurement of the SERVED HTML,
    // could see the emptiness. Verify by grepping the served body for
    // `/pack/dist/`, NEVER by loading the page in a browser.
    //
    // High-variance rows are flagged in the row rendering, so this does not
    // present lottery packs as honest deals.
    //
    // 2026-11-30 (#33's class): read LIVE-FIRST through the board-cache ladder. A cold
    // regeneration that overran the 8 s budget (10 times on 11-29/30, every backing read
    // < 100 ms warm) used to cache a degraded page for the whole revalidate window; now
    // it serves the last COMPLETE board under that board's own fetchedAt. `liveFirst`
    // because these are live asks: the snapshot never pre-empts a healthy live read.
    const { payload, source } = await readBoardOrLive(
      "pack-sniper",
      () => fetchPackSniperDefault(),
      BOARD_LIVE_TIMEOUT_MS,
      { liveFirst: true },
    )
    if (source === "live-degraded") {
      console.error("[insights/pack-sniper] initial fetch: live read failed and no snapshot to fall back to")
      return { deals: [], book: null, fetchedAt: null, ok: false }
    }
    const p = payload as { deals?: PackDeal[]; book?: BookFreshness | null; fetchedAt?: string | null }
    return { deals: p.deals ?? [], book: p.book ?? null, fetchedAt: p.fetchedAt ?? null, ok: true }
  } catch (e) {
    console.error("[insights/pack-sniper] initial fetch", e instanceof Error ? e.message : e)
    // ⚠ R95: NULL, never the render clock. Found by the structural arm in
    // __tests__/a-freshness-stamp-is-not-minted-from-a-failed-read.test.ts, which
    // the audit's own sweep had missed — the Sniper was the fourth instance.
    return { deals: [], book: null, fetchedAt: null, ok: false }
  }
}

export default async function PackSniperPage() {
  const { deals, book, fetchedAt, ok } = await fetchInitial()
  return (
    <>
      <DegradedDataNotice summary={summarizeDegraded([boardStatus("Pack sniper", ok)])} />
      <PackSniperClient initialDeals={deals} initialBook={book} initialFetchedAt={ok ? fetchedAt : null} initialFailed={!ok} />
    </>
  )
}
