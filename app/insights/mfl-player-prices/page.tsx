// app/insights/mfl-player-prices/page.tsx
//
// PUBLIC INSIGHTS — MFL Player Prices (2026-12-24): what rating, age and a recent pull do to a sale price.
// Read: lib/insights/mfl-player-prices.ts. Board: components/item-collection/MflPlayerPrices.tsx.
// A part that was not read is named in the notice and in its own section; no FMV confidence, no buy call.

import Link from "next/link"
import DegradedDataNotice from "@/components/insights/DegradedDataNotice"
import MflPlayerPricesBoard from "@/components/item-collection/MflPlayerPrices"
import { boardStatus, summarizeDegraded } from "@/lib/insights/board-status"
import { fetchBoardForPage } from "@/lib/insights/board-page-fetch"
import { EMPTY_MFL_PLAYER_PRICES, fetchMflPlayerPrices, unreadParts } from "@/lib/insights/mfl-player-prices"

export const revalidate = 600

const foot: React.CSSProperties = { color: "var(--rpc-text-secondary)", textDecoration: "none" }

export default async function MflPlayerPricesPage() {
  const res = await fetchBoardForPage("MFL Player prices", EMPTY_MFL_PLAYER_PRICES, () => fetchMflPlayerPrices())
  const statuses = res.ok ? unreadParts(res.data).map((part) => boardStatus(part, false)) : [boardStatus("MFL Player prices", false)]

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

      {res.ok ? <MflPlayerPricesBoard data={res.data} /> : null}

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
