// app/insights/mfl-player-prices/page.tsx
//
// PUBLIC INSIGHTS — MFL Player Prices (2026-12-24): what rating, age and a recent pull do to a sale price.
// Read: lib/insights/mfl-player-prices.ts. Board: components/item-collection/MflPlayerPrices.tsx.
// A part that was not read is named in the notice and in its own section; no FMV confidence, no buy call.
//
// 2026-12-26: read through the board-cache ladder (board `mfl-player-prices`, warmed hourly by
// /api/cron/refresh-insights-cache): stored copy → live read → last complete copy under its own time → only
// then the notice. Before that the page ran the three ladders on every regeneration, and the 11:08 AM PT
// production build served the board with one part unread (lib/insights/mfl-player-prices-default.ts).

import Link from "next/link"
import DegradedDataNotice from "@/components/insights/DegradedDataNotice"
import MflPlayerPricesBoard from "@/components/item-collection/MflPlayerPrices"
import { FreshnessStamp } from "@/components/insights/FreshnessStamp"
import { readBoardOrLive } from "@/lib/insights/board-cache"
import { boardStatus, summarizeDegraded } from "@/lib/insights/board-status"
import { unreadParts, type MflPlayerPrices } from "@/lib/insights/mfl-player-prices"
import { fetchMflPlayerPricesDefault } from "@/lib/insights/mfl-player-prices-default"

// The stored copy is rebuilt hourly, so a page rebuilt more often than that would show the same figures
// and pay for each rebuild (ISR writes are billed; 10 minutes was 144 a day).
export const revalidate = 3600

const foot: React.CSSProperties = { color: "var(--rpc-text-secondary)", textDecoration: "none" }

export default async function MflPlayerPricesPage() {
  const { payload } = await readBoardOrLive("mfl-player-prices", () => fetchMflPlayerPricesDefault())
  // null (or missing, on a live read that ran out of time with no stored copy) = nothing was read.
  const prices = (payload.prices as MflPlayerPrices | null | undefined) ?? null
  if (!prices) console.error("[insights/MFL Player prices] initial fetch: no live read and no stored copy to fall back to")
  // A stored copy always has every part; only a live read with no stored copy behind it can lack one.
  const notRead = prices ? unreadParts(prices) : []
  const statuses = prices ? notRead.map((part) => boardStatus(part, false)) : [boardStatus("MFL Player prices", false)]
  // When the prices were READ (a stored copy keeps its own time); null unless every part was read, never the render clock.
  const fetchedAt = prices && notRead.length === 0 ? ((payload.fetchedAt as string | null | undefined) ?? null) : null

  return (
    <div style={{ maxWidth: 860, margin: "0 auto", padding: "28px 18px 64px", display: "flex", flexDirection: "column", gap: 18 }}>
      <header style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <span style={{ fontFamily: "var(--font-mono)", fontSize: 11, letterSpacing: "0.22em", textTransform: "uppercase", color: "var(--rpc-red-text)" }}>
          RPC Insights · Public
        </span>
        <h1 style={{ margin: 0, fontFamily: "var(--font-display)", fontWeight: 900, fontSize: 38, letterSpacing: "0.02em", color: "var(--rpc-text-primary)", textTransform: "uppercase", lineHeight: 1.05 }}>
          MFL Player Prices
        </h1>
        <p style={{ margin: 0, fontFamily: "var(--font-mono)", fontSize: 13, color: "var(--rpc-text-secondary)", lineHeight: 1.55, maxWidth: 760 }}>
          Two Players with the same rating can sell for very different prices. Here is what age and a fresh pull do to
          the price, from real sales.
        </p>
      </header>

      <DegradedDataNotice summary={summarizeDegraded(statuses)} />

      {prices ? <MflPlayerPricesBoard data={prices} /> : null}
      {fetchedAt ? (
        <p data-fact="read-at" style={{ margin: 0, fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--rpc-text-muted)" }}>
          Prices read <FreshnessStamp iso={fetchedAt} />
        </p>
      ) : null}

      <footer style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--rpc-text-muted)", lineHeight: 1.7 }}>
        <p style={{ margin: 0 }}>
          Method: sales between collectors recorded on the Flow blockchain in the last 30 days, by the Player&rsquo;s
          rating when it sold. One-cent transfers and MFL&rsquo;s own Pack sales are left out. The age table uses 75
          days of sales, and only Players whose age RPC has read from MFL&rsquo;s own listings. These are past sales,
          not a quote for any one Player.
        </p>
        <div style={{ marginTop: 12, display: "flex", gap: 16, flexWrap: "wrap" }}>
          <Link href="/insights" style={foot}>← All insights</Link>
          <Link href="/mfl/overview" style={foot}>MFL overview</Link>
          <Link href="/mfl/market?view=packs" style={foot}>MFL Packs</Link>
        </div>
      </footer>
    </div>
  )
}
