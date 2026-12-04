// app/insights/parallel-premiums/page.tsx
//
// Public Parallel Premiums — SERVER component. Serves the default view (both
// sides priced with enough sales behind them, premium desc) from
// v_topshot_parallel_premiums as initialRows so the ranked board + drill-down
// links are in the raw server HTML (the SEO thesis). The client layers the
// parallel / confidence / sort filters as progressive enhancement.
//
// Metadata + JSON-LD live in layout.tsx.

import ParallelPremiumsBoardClient from "./ParallelPremiumsBoardClient"
import DegradedDataNotice from "@/components/insights/DegradedDataNotice"
import { boardStatus, summarizeDegraded } from "@/lib/insights/board-status"
import { readBoardOrLive } from "@/lib/insights/board-cache"
import { fetchParallelPremiumsDefault } from "@/lib/insights/parallel-premiums-default"

// 15-min ISR matches the warm cron's tick and the route's edge cache.
export const revalidate = 900

// ⚠ The LIVE rung keeps 25 s, not the shared 8 s BOARD_LIVE_TIMEOUT_MS. Measured 2026-11-16:
// the default read of v_topshot_parallel_premiums runs a newest-FMV lateral per parallel
// edition (5,103 parallels, ~76k buffers); pgss mean 3.3 s, sd 6.0 s, max 29.9 s. The live
// rung only runs when there is no fresh snapshot (a missed warm tick, or the first build
// after the board key ships), and there a cold read that needs 11 s should still be allowed
// to answer. 25 s stays under service_role's 30 s statement_timeout, and the ladder's worst
// case (3 + 25 + 3 s) under Next's 60 s prerender limit.
const PARALLEL_PREMIUMS_READ_BUDGET_MS = 25_000

export default async function ParallelPremiumsPage() {
  // 2026-12-04: through the snapshot ladder (fresh snapshot → live → last-good), not a direct
  // read. The direct read overran 25 s in a deploy's build prerender and the page served the
  // degraded notice as the whole board while the API answered in 0.6 s. The warm cron now
  // refreshes the snapshot every tick, so a slow live read falls back to a complete board.
  const { payload, source } = await readBoardOrLive(
    "parallel-premiums",
    () => fetchParallelPremiumsDefault(),
    PARALLEL_PREMIUMS_READ_BUDGET_MS,
  )
  // Failed only when there is neither a live read nor a last-good snapshot.
  const ok = source !== "live-degraded"
  const rows = ok && Array.isArray(payload.rows) ? payload.rows : []
  const fetchedAt = ok && typeof payload.fetchedAt === "string" ? payload.fetchedAt : null
  return (
    <>
      <DegradedDataNotice summary={summarizeDegraded([boardStatus("Parallel premiums", ok)])} />
      {/*
        ⚠ `initialFailed` is the FIFTH honesty layer, and the banner above is NOT a
        substitute for it — the 2026-08-24 sweep that fixed five boards records that
        all five already had one. A failed read hands `[]` to the board below, and
        that arrives carrying NO PROVENANCE.
        ⚠ This client already renders the right degraded sentence for its OWN
        refetch; it simply started that state at `false` no matter what the server read
        did. Its effect also returns early on the first render, so there is no mount
        refetch to correct it.
      */}
      <ParallelPremiumsBoardClient initialRows={rows} initialFetchedAt={ok ? fetchedAt : null} initialFailed={!ok} />
    </>
  )
}
