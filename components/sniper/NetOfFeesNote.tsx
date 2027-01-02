"use client"

import type { SniperDeal } from "@/lib/sniper/types"
import { netMarginSign } from "@/lib/marketplace-fees"

// Fee-net note for a sniper deal.
//
// The discount on every deal card is GROSS. The marketplace takes its cut out of
// the SELLER's proceeds, so a listing "18% below FMV" is not an 18% edge — and
// the size of the bite differs by collection (5% on the Dapper Flow
// marketplaces, 7.5% plus a $0.50 listing-fee floor on Disney Pinnacle). This
// renders the number that actually decides the buy: what you'd keep reselling at
// the serial-adjusted FMV, and that against the ask.
//
// Two deliberate restraints:
//  · Nothing renders when `netOfFees` is null. That means the collection has no
//    VERIFIED published rate, and a guessed fee on a money surface is exactly
//    the fabricated-data class this codebase keeps finding.
//  · Nothing renders on a deal that isn't a deal gross either (netMargin <= 0
//    AND discount <= 0 upstream) — the card already says that. The loud case is
//    the one this component exists for: a healthy-looking gross discount that
//    does NOT survive the fee.

export default function NetOfFeesNote({ net, resaleAt = "FMV", compact = false }: {
  net: SniperDeal["netOfFees"]
  /** What the resale is priced at. "FMV" everywhere except a Disney Pinnacle price drop, whose
   *  comparison is the median of the pin's recent sales (deal.priceAnchor). */
  resaleAt?: string
  /** A table row (2027-01-02): "net +$0.19". The fee is named once, in the line under the table;
   *  the full sentence stays in the title. The sign and the warning colour are never dropped. */
  compact?: boolean
}) {
  if (!net) return null

  const pct = `${(net.feePct * 100).toFixed(net.feePct * 100 % 1 === 0 ? 0 : 1)}%`
  const tail = compact ? "" : ` after ${pct} fee`
  const fontSize = compact ? 10 : "var(--text-xs)"
  const money = (n: number) => `$${Math.abs(n).toFixed(Math.abs(n) >= 100 ? 0 : 2)}`

  // ⚠ Branch on the SIGN OF THE MARGIN, not on `flipsNegative`.
  //
  // `flipsNegative` is deliberately narrower — `f > a && netMarginUsd <= 0`, i.e.
  // "looked like a deal gross but isn't one net". It is NOT a sign flag, and
  // using it as one inverted the number on every zero-or-negative-spread row:
  // at ASK $5.00 / FMV $5.00 the fee leaves $4.75, a −$0.25 margin, but `f > a`
  // is false so this fell through to the positive branch and `money()`'s
  // Math.abs printed "net +$0.25" — the exact opposite of the truth, on ~199 of
  // the 200 rows the Top Shot sniper was serving (deep-audit D9).
  // app/insights/deals/DealsBoardClient.tsx:99 already had the correct guard
  // (`flipsNegative || netMarginUsd < 0`); this component just never got it.
  // `flipsNegative` still selects the WORDING below, which is its real job.
  //
  // ⚠ 2026-12-04: and take the sign from `netMarginSign`, not from the dollars alone. The dollars
  // are rounded to the cent, so a $0.09 ask at a $0.09 FMV (a $0.0045 loss to the fee) arrived
  // as 0 and printed "net +$0.00" — a plus sign on a loss, on three /ufc/sniper rows that day.
  const sign = netMarginSign(net)
  // A non-zero margin that rounds to the cent as 0 reads "<$0.01", not "$0.00":
  // "net −$0.00" says the loss is nothing, and it is not (2026-12-05).
  const marginMoney = (n: number) =>
    sign !== 0 && Math.abs(n) < 0.005 ? "<$0.01" : money(n)
  if (sign < 0) {
    return (
      <span
        title={
          net.flipsNegative
            ? `After the ${pct} seller fee you'd keep ${money(net.netIfResold)} reselling at ${resaleAt} — less than the ask. The discount does not survive the fee.`
            : `After the ${pct} seller fee you'd keep ${money(net.netIfResold)} reselling at ${resaleAt} — less than the ${money(net.netMarginUsd + net.netIfResold)} ask. There is no discount here to survive the fee.`
        }
        style={{
          fontSize,
          fontFamily: "var(--font-mono)",
          color: "var(--rpc-warning-text)",
          fontWeight: 600,
          whiteSpace: "nowrap",
        }}
      >
        net −{marginMoney(net.netMarginUsd)}{tail}
      </span>
    )
  }

  return (
    <span
      title={`After the ${pct} seller fee you'd keep ${money(net.netIfResold)} reselling at ${resaleAt}, against the ask — a ${net.netMarginPct.toFixed(0)}% return on what you put in.`}
      style={{
        fontSize,
        fontFamily: "var(--font-mono)",
        color: "var(--rpc-text-muted)",
        whiteSpace: "nowrap",
      }}
    >
      net {sign > 0 ? "+" : ""}{marginMoney(net.netMarginUsd)}{tail}
    </span>
  )
}
