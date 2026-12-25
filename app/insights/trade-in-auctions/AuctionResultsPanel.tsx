// app/insights/trade-in-auctions/AuctionResultsPanel.tsx
//
// SERVER component: Top Shot's finished trade-in auctions with the lowest bid that won each
// (lib/insights/trade-in-auction-results.ts). Sits under the "open now" panel, inside the same slot of the board.
// Renders NOTHING when there is no result to show; a failed read is announced by the page's degraded notice.
// The newest few are shown and the rest sit behind a toggle, so the panel cannot bury the board (Trevor, 11-28).

import Link from "next/link"
import type { CSSProperties } from "react"
import { bidEditionHref } from "@/lib/insights/trade-in-bid-board"
import { fmtUsdCents } from "@/lib/insights/trade-in-open-auctions"
import { RESULTS_SHOWN, overAskSummary, type AuctionResult } from "@/lib/insights/trade-in-auction-results"
import { scrollRegion } from "@/lib/a11y/scroll-region"

const th: CSSProperties = { padding: "6px 10px", fontWeight: 600 }
const td: CSSProperties = { padding: "8px 10px", verticalAlign: "top" }

function fmtDayPt(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric" })
}
function bid(r: AuctionResult): string {
  if (r.lowest_winning_usd != null) return fmtUsdCents(r.lowest_winning_usd)
  if (r.lowest_winning_tickets != null) return `${r.lowest_winning_tickets.toLocaleString("en-US")} tickets`
  return "—"
}

function ResultsTable({ rows, label }: { rows: AuctionResult[]; label: string }) {
  return (
    <div {...scrollRegion(label)} style={{ overflowX: "auto", marginTop: 6 }}>
      <table style={{ width: "100%", borderCollapse: "collapse", fontFamily: "var(--font-mono)", fontSize: 12 }}>
        <thead>
          <tr style={{ textAlign: "left", color: "var(--rpc-text-muted)", borderBottom: "1px solid var(--rpc-border)" }}>
            <th scope="col" style={th}>Auction</th>
            <th scope="col" style={{ ...th, textAlign: "right" }}>Lowest winning bid</th>
            <th scope="col" style={{ ...th, textAlign: "right" }}>Prize&apos;s lowest ask now</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.auction_id} style={{ borderBottom: "1px solid var(--rpc-border)" }}>
              <td style={{ ...td, minWidth: 150 }}>
                {r.prize_external_id ? (
                  <Link href={bidEditionHref(r.prize_external_id)} prefetch={false} style={{ color: "var(--rpc-text-primary)", fontWeight: 600 }}>{r.title}</Link>
                ) : (
                  <span style={{ color: "var(--rpc-text-primary)", fontWeight: 600 }}>{r.title}</span>
                )}
                <span style={{ display: "block", color: "var(--rpc-text-muted)", fontSize: 11 }}>Ended {fmtDayPt(r.ended_at)} · {r.winners.toLocaleString("en-US")} {r.winners === 1 ? "winner" : "winners"}</span>
              </td>
              <td style={{ ...td, textAlign: "right", color: "var(--rpc-text-primary)", fontWeight: 700, whiteSpace: "nowrap" }}>{bid(r)}</td>
              <td style={{ ...td, textAlign: "right", color: "var(--rpc-text-secondary)", whiteSpace: "nowrap" }}>{r.prize_low_ask != null ? fmtUsdCents(r.prize_low_ask) : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export default function AuctionResultsPanel({ results }: { results: AuctionResult[] }) {
  if (results.length === 0) return null
  const { over, compared } = overAskSummary(results)
  const rest = results.slice(RESULTS_SHOWN)
  return (
    <section aria-label="Finished trade-in auctions" data-testid="auction-results" style={{ margin: "0 0 18px", border: "1px solid var(--rpc-border)", borderRadius: 8, padding: "12px 14px" }}>
      <h2 style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 18, letterSpacing: "0.03em", textTransform: "uppercase", margin: 0, color: "var(--rpc-text-primary)" }}>
        What winning took
      </h2>
      {compared > 0 ? (
        <p style={{ color: "var(--rpc-text-secondary)", fontSize: 13, lineHeight: 1.6, margin: "4px 0 0" }}>
          In {over} of the last {compared} auctions for a single Moment, the lowest winning bid was more than that
          Moment&apos;s lowest ask today. Check the ask before you trade Moments in.
        </p>
      ) : null}
      <ResultsTable rows={results.slice(0, RESULTS_SHOWN)} label="Latest finished trade-in auctions" />
      {rest.length > 0 ? (
        <details style={{ marginTop: 8 }}>
          <summary className="rpc-mono" style={{ cursor: "pointer", fontSize: 12, color: "var(--rpc-text-primary)", padding: "6px 0" }}>
            Show {rest.length} earlier {rest.length === 1 ? "auction" : "auctions"}
          </summary>
          <ResultsTable rows={rest} label="Earlier finished trade-in auctions" />
        </details>
      ) : null}
      <p style={{ color: "var(--rpc-text-muted)", fontSize: 11, lineHeight: 1.5, margin: "8px 0 0" }}>
        A Moment bid is counted at Top Shot&apos;s value for the Moments traded in, which is not cash. The ask is today&apos;s,
        not the ask when the auction closed. Auctions RPC has recorded since late November 2026. Data from NBA Top Shot.
      </p>
    </section>
  )
}
