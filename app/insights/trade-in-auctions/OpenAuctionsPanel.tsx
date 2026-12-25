// app/insights/trade-in-auctions/OpenAuctionsPanel.tsx
//
// SERVER component: the trade-in auctions open on Top Shot right now, with Top Shot's OFFICIAL bid value for each
// auction's highest-valued eligible editions (lib/insights/trade-in-open-auctions.ts). Rendered inside the board's
// client component as a slot, so it sits under the page heading and above the search.
//
// Renders NOTHING when no auction is open or the list read is too old — it never claims "no auctions open".
// The edition table is collapsed by default so the panel cannot bury the board below it (Trevor, 11-28).

import Link from "next/link"
import type { CSSProperties } from "react"
import HideAfter from "@/components/ui/HideAfter"
import AuctionBidLine from "./AuctionBidLine"
import { bidEditionHref } from "@/lib/insights/trade-in-bid-board"
import { fmtUsdCents, type OpenAuction } from "@/lib/insights/trade-in-open-auctions"
import { auctionFacts, pastLine } from "@/lib/insights/trade-in-auction-lines"
import type { UpcomingAuction } from "@/lib/insights/trade-in-upcoming-auctions"

function fmtUsd(n: number | null): string {
  if (n == null) return "—"
  if (n >= 100) return `$${Math.round(n).toLocaleString("en-US")}`
  return `$${n.toFixed(2)}`
}
function fmtPt(iso: string | null): string {
  if (!iso) return "—"
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return "—"
  return (
    d.toLocaleString("en-US", { timeZone: "America/Los_Angeles", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) + " PT"
  )
}

const th: CSSProperties = { padding: "6px 10px", fontWeight: 600 }
const td: CSSProperties = { padding: "8px 10px" }

export default function OpenAuctionsPanel({ auctions, tickets = [] }: { auctions: OpenAuction[]; tickets?: UpcomingAuction[] }) {
  if (auctions.length === 0 && tickets.length === 0) return null
  // The page is cached (10 minutes, rebuilt on the next visit), so "open now" can be SERVED after an auction closed.
  // HideAfter takes each auction down on the reader's clock at its closing time, and the whole panel once the last
  // one has closed. An auction with no closing time listed is never hidden this way.
  const ends = [...auctions, ...tickets].map((a) => (a.closes_at ? Date.parse(a.closes_at) : Number.NaN))
  const lastClose = ends.every((t) => Number.isFinite(t)) ? new Date(Math.max(...ends)).toISOString() : null
  return (
    <HideAfter until={lastClose}>
    <section aria-label="Trade-in auctions open on Top Shot" data-testid="open-auctions" style={{ margin: "0 0 18px", border: "1px solid var(--rpc-border)", borderRadius: 8, padding: "12px 14px" }}>
      <div className="rpc-label" style={{ color: "var(--rpc-red-text)", letterSpacing: "0.12em", fontSize: 11 }}>
        Open on Top Shot now
      </div>
      {auctions.map((a) => {
        const more = a.values_read - a.editions.length
        return (
          <HideAfter key={a.auction_id} until={a.closes_at}>
          <div style={{ marginTop: 8 }}>
            <div style={{ fontWeight: 700, color: "var(--rpc-text-primary)", fontSize: 15 }}>{a.title}</div>
            <div style={{ color: "var(--rpc-text-secondary)", fontSize: 12, lineHeight: 1.5 }}>
              {a.closes_at ? `Closes ${fmtPt(a.closes_at)}` : "Closing time not listed"}
              {a.eligible_editions != null ? ` · ${a.eligible_editions.toLocaleString("en-US")} eligible editions` : ""}
            </div>
            <AuctionBidLine auctionId={a.auction_id} />
            {a.values_read_at == null ? (
              <p style={{ color: "var(--rpc-text-muted)", fontSize: 12, margin: "6px 0 0" }}>
                Top Shot&apos;s values for this auction have not been read yet.
              </p>
            ) : a.editions.length === 0 ? null : (
              <details style={{ marginTop: 6 }}>
                <summary className="rpc-mono" style={{ cursor: "pointer", fontSize: 12, color: "var(--rpc-text-primary)" }}>
                  Top Shot&apos;s own bid values: the {a.editions.length} highest
                </summary>
                <div style={{ overflowX: "auto", marginTop: 6 }}>
                  <table style={{ width: "100%", borderCollapse: "collapse", fontFamily: "var(--font-mono)", fontSize: 12 }}>
                    <thead>
                      <tr style={{ textAlign: "left", color: "var(--rpc-text-muted)", borderBottom: "1px solid var(--rpc-border)" }}>
                        <th scope="col" style={th}>Player</th>
                        <th scope="col" style={th}>Edition</th>
                        <th scope="col" style={{ ...th, textAlign: "right" }}>Top Shot value</th>
                        <th scope="col" style={{ ...th, textAlign: "right" }}>RPC estimate</th>
                        <th scope="col" style={{ ...th, textAlign: "right" }}>Lowest ask</th>
                      </tr>
                    </thead>
                    <tbody>
                      {a.editions.map((e) => (
                        <tr key={e.external_id} style={{ borderBottom: "1px solid var(--rpc-border)" }}>
                          <td style={td}>
                            <Link href={bidEditionHref(e.external_id)} prefetch={false} style={{ color: "var(--rpc-text-primary)", textDecoration: "none", fontWeight: 600 }}>
                              {e.player_name ?? "—"}
                            </Link>
                          </td>
                          <td style={td}>
                            <span style={{ color: "var(--rpc-text-secondary)" }}>{e.set_name ?? "—"}</span>
                            <span style={{ color: e.printing === "Standard" ? "var(--rpc-text-muted)" : "var(--rpc-red-text)", fontWeight: e.printing === "Standard" ? 400 : 700 }}>
                              {" · "}
                              {e.printing}
                            </span>
                          </td>
                          <td style={{ ...td, textAlign: "right", color: "var(--rpc-text-primary)", fontWeight: 700 }}>{fmtUsdCents(e.official_value)}</td>
                          <td style={{ ...td, textAlign: "right", color: "var(--rpc-text-secondary)" }}>{fmtUsd(e.rpc_estimate)}</td>
                          <td style={{ ...td, textAlign: "right", color: "var(--rpc-text-secondary)" }}>{fmtUsd(e.low_ask)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p style={{ color: "var(--rpc-text-muted)", fontSize: 11, lineHeight: 1.5, margin: "6px 0 0" }}>
                  {more > 0 ? `${more.toLocaleString("en-US")} more eligible editions are not listed here. ` : ""}
                  Top Shot counts a bid at its own value, which has held steady while this auction is open; RPC&apos;s estimate keeps
                  moving with new sales. Values read {fmtPt(a.values_read_at)}. Data from NBA Top Shot.
                </p>
              </details>
            )}
          </div>
          </HideAfter>
        )
      })}
      {tickets.map((a) => (
        <HideAfter key={a.auction_id} until={a.closes_at}>
          <div data-testid="open-ticket-auction" style={{ marginTop: 10, fontSize: 12, lineHeight: 1.5, color: "var(--rpc-text-secondary)" }}>
            <div style={{ fontWeight: 700, color: "var(--rpc-text-primary)", fontSize: 15 }}>
              {a.prize_external_id ? (
                <Link href={bidEditionHref(a.prize_external_id)} prefetch={false} style={{ color: "inherit" }}>{a.title}</Link>
              ) : a.title}
            </div>
            <div>Closes {fmtPt(a.closes_at)} · {auctionFacts(a)}</div>
            <AuctionBidLine auctionId={a.auction_id} />
            {a.past ? <div style={{ color: "var(--rpc-text-muted)" }}>{pastLine(a.past, a.pays_with)}</div> : null}
          </div>
        </HideAfter>
      ))}
    </section>
    </HideAfter>
  )
}
