// app/insights/trade-in-or-sell/page.tsx
//
// Public "Trade In or Sell?" tool — SERVER component. The explanation is in the raw server HTML for crawlers; the
// client (TradeInOrSellClient) takes a Top Shot username or wallet and lists each edition it holds with what Top
// Shot's two trade-in programs count one Moment at beside what selling it now keeps. No figures are rendered
// here: every number on this page belongs to the wallet the reader names.
//
// Metadata + JSON-LD live in layout.tsx.

import Link from "next/link"
import TradeInOrSellClient from "./TradeInOrSellClient"
import ClampOnPhone from "@/components/ui/ClampOnPhone"

export const revalidate = 3600

export default function TradeInOrSellPage() {
  return (
    <main style={{ maxWidth: 1080, margin: "0 auto", padding: "32px 16px 80px" }}>
      <header style={{ marginBottom: 16 }}>
        <div className="rpc-label" style={{ color: "var(--rpc-red-text)", letterSpacing: "0.12em", fontSize: 11 }}>
          FREE TOOL · NO SIGNUP
        </div>
        <h1 style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: "clamp(28px, 5vw, 44px)", letterSpacing: "0.5px", textTransform: "uppercase", margin: "6px 0 10px", lineHeight: 1.02 }}>
          Trade In or Sell?
        </h1>
        {/* Description only: three lines and "More" on a phone. */}
        <ClampOnPhone testId="trade-in-or-sell-intro">
        <p style={{ color: "var(--rpc-text-secondary)", maxWidth: 760, fontSize: 15, lineHeight: 1.5 }}>
          Some NBA Top Shot Moments count for more in a Top Shot trade-in than they would sell for. Enter your Top Shot username or wallet
          and see, for every Moment you hold, what Top Shot This and the trade-in auctions count it at beside what you&apos;d keep selling it
          at today&apos;s lowest ask &mdash; with the Moments worth more traded in first.
        </p>
        </ClampOnPhone>
      </header>

      <TradeInOrSellClient />

      <section style={{ marginTop: 36, borderTop: "1px solid var(--rpc-border)", paddingTop: 20, maxWidth: 760 }}>
        <h2 style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 20, textTransform: "uppercase", margin: "0 0 8px" }}>How it&apos;s worked out</h2>
        <ul style={{ color: "var(--rpc-text-secondary)", fontSize: 14, lineHeight: 1.6, paddingLeft: 18, margin: 0 }}>
          <li>
            <strong>Top Shot This:</strong> Top Shot&apos;s Series 2026-27 trade-in counts each Moment at Top Shot&apos;s own average sale price,
            and every $10 of one player&apos;s Moments is one Top Shot This pack of that player.{" "}
            <Link href="/insights/trade-in" style={{ color: "var(--rpc-text-primary)" }}>Top Shot This finder →</Link>
          </li>
          <li>
            <strong>Trade-in auctions:</strong> a bid is the total bid value of the Moments committed. When an auction that takes the edition is
            open, this uses Top Shot&apos;s own value; otherwise RPC&apos;s rebuild of Top Shot&apos;s published rule, marked as an estimate.{" "}
            <Link href="/insights/trade-in-auctions" style={{ color: "var(--rpc-text-primary)" }}>Auction values →</Link>
          </li>
          <li>
            <strong>Sell now:</strong> the lowest live ask minus Top Shot&apos;s seller fee &mdash; what you keep if you match the cheapest listing.
          </li>
        </ul>
        <p style={{ color: "var(--rpc-text-muted)", fontSize: 13, lineHeight: 1.5, marginTop: 12 }}>
          A trade-in figure is credit toward a pack or a bid, not cash, so &ldquo;worth more traded in&rdquo; means Top Shot counts the Moment
          above what a sale would put in your account. It covers the Moments RPC has indexed for the wallet. Confirm eligibility in the Top
          Shot app before you trade in.
        </p>
      </section>
    </main>
  )
}
