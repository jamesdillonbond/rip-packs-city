// components/entity/TradeInOfficialValue.tsx
//
// Top Shot's OWN bid value for an edition in a trade-in auction that is open now (2026-12-18), for the Top Shot
// edition page's "Trade-in auction value" section. A fact Top Shot publishes, shown to the cent and with the
// auction's closing time — a value with no closing time would read as permanent, and the page is cached. It sits beside RPC's estimate
// (lib/insights/trade-in-bid-edition.ts) and never replaces it. Rendered only for `{ kind: "value" }`: a failed
// read and "not eligible in an open auction" both render nothing, upstream.

import Link from "next/link"
import type { CSSProperties } from "react"
import { fmtUsdCents } from "@/lib/usd-format"

function fmtPt(iso: string): string | null {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  return d.toLocaleString("en-US", { timeZone: "America/Los_Angeles", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) + " PT"
}

export default function TradeInOfficialValue({
  value,
  auctionTitle,
  closesAt,
  valuesReadAt,
  href,
  chipStyle,
}: {
  value: number
  auctionTitle: string | null
  closesAt: string | null
  valuesReadAt: string | null
  href: string
  chipStyle?: CSSProperties
}) {
  const closes = closesAt ? fmtPt(closesAt) : null
  const read = valuesReadAt ? fmtPt(valuesReadAt) : null
  const title = auctionTitle?.trim() || null
  return (
    <div data-testid="trade-in-official" style={{ marginBottom: 10 }}>
      <Link href={href} prefetch={false} className="rpc-mono" style={chipStyle} data-testid="trade-in-official-chip">
        Top Shot counts this at {fmtUsdCents(value)} per Moment →
      </Link>
      {/* Anchored to the closing TIME, never "open now": this page is cached, and a sentence that names its own
          end stays true after it. components/ui/HideAfter.tsx removes the block once that time has passed. */}
      <div className="rpc-mono" style={{ marginTop: 8, fontSize: 11, color: "var(--rpc-text-muted)", lineHeight: 1.5 }}>
        {title ? `Trade-in auction: ${title}${/[.!?]$/.test(title) ? "" : "."}` : "A Top Shot trade-in auction."}{" "}
        {closes ? `Closes ${closes}.` : "Open when this was read."} Top Shot&apos;s own bid value for this edition{read ? `, read ${read}` : ""}. Whether a
        particular Moment can be committed (locked, or still in a pack) is decided in the Top Shot app. Data from NBA Top Shot.
      </div>
    </div>
  )
}
