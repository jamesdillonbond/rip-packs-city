// app/insights/trade-in-auctions/UpcomingAuctionsPanel.tsx
//
// SERVER component: the auctions Top Shot has announced and not opened yet (lib/insights/trade-in-upcoming-auctions.ts).
// Sits between "Open on Top Shot now" and "What winning took" in the board's slot. Renders NOTHING when the list is
// empty; a failed read is announced by the page's degraded notice. The first few to open are shown and the rest sit
// behind a toggle, so the panel cannot bury the board (Trevor, 11-28).

import Link from "next/link"
import HideAfter from "@/components/ui/HideAfter"
import { fmtEndsPt } from "@/lib/challenges/board"
import { bidEditionHref } from "@/lib/insights/trade-in-bid-board"
import { fmtUsdCents } from "@/lib/insights/trade-in-open-auctions"
import { UPCOMING_SHOWN, type UpcomingAuction } from "@/lib/insights/trade-in-upcoming-auctions"

function winnersLine(a: UpcomingAuction): string | null {
  if (a.winners == null) return null
  const n = `${a.winners.toLocaleString("en-US")} ${a.winners === 1 ? "winner" : "winners"}`
  return a.per_winner != null && a.per_winner > 1 && a.winners > 1 ? `${n}, ${a.per_winner} each` : n
}

function Rows({ rows }: { rows: UpcomingAuction[] }) {
  return (
    <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
      {rows.map((a) => (
        // The page is cached for minutes: an auction leaves this list on the reader's clock when it opens.
        <HideAfter key={a.auction_id} until={a.opens_at}>
          <li style={{ padding: "8px 0", borderBottom: "1px solid var(--rpc-border)", fontSize: 12, lineHeight: 1.5, color: "var(--rpc-text-secondary)" }}>
            <span style={{ display: "block", fontSize: 14, fontWeight: 700, color: "var(--rpc-text-primary)" }}>
              {a.prize_external_id ? (
                <Link href={bidEditionHref(a.prize_external_id)} prefetch={false} style={{ color: "inherit" }}>{a.title}</Link>
              ) : a.title}
            </span>
            <span style={{ display: "block" }}>
              <span style={{ whiteSpace: "nowrap" }}>Opens {fmtEndsPt(a.opens_at)}</span>
              {a.closes_at ? <>{" · "}<span style={{ whiteSpace: "nowrap" }}>Closes {fmtEndsPt(a.closes_at)}</span></> : null}
            </span>
            <span style={{ display: "block", color: "var(--rpc-text-muted)" }}>
              {[
                a.pays_with === "tickets" ? "Bid with Trade Tickets" : `Bid with ${a.bid_with ?? "Moments"}`,
                winnersLine(a),
                a.prize_low_ask != null ? `Prize's lowest ask now ${fmtUsdCents(a.prize_low_ask)}` : null,
              ].filter(Boolean).join(" · ")}
            </span>
          </li>
        </HideAfter>
      ))}
    </ul>
  )
}

export default function UpcomingAuctionsPanel({ auctions }: { auctions: UpcomingAuction[] }) {
  if (auctions.length === 0) return null
  const rest = auctions.slice(UPCOMING_SHOWN)
  return (
    <HideAfter until={auctions[auctions.length - 1].opens_at}>
      <section aria-label="Auctions coming up on Top Shot" data-testid="upcoming-auctions" style={{ margin: "0 0 18px", border: "1px solid var(--rpc-border)", borderRadius: 8, padding: "12px 14px" }}>
        <h2 style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 18, letterSpacing: "0.03em", textTransform: "uppercase", margin: "0 0 4px", color: "var(--rpc-text-primary)" }}>
          Coming up
        </h2>
        <Rows rows={auctions.slice(0, UPCOMING_SHOWN)} />
        {rest.length > 0 ? (
          <details style={{ marginTop: 8 }}>
            <summary className="rpc-mono" style={{ cursor: "pointer", fontSize: 12, color: "var(--rpc-text-primary)", padding: "6px 0" }}>
              Show {rest.length} more {rest.length === 1 ? "auction" : "auctions"}
            </summary>
            <Rows rows={rest} />
          </details>
        ) : null}
        <p style={{ color: "var(--rpc-text-muted)", fontSize: 11, lineHeight: 1.5, margin: "8px 0 0" }}>
          Auctions Top Shot lists as upcoming. Top Shot can change or cancel them. Data from NBA Top Shot.
        </p>
      </section>
    </HideAfter>
  )
}
