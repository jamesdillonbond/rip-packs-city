// CandyPrintingPremiums — "Printing Premiums" on a Candy set page (2026-12-11), from
// lib/candy/printing-premiums.ts. Server-rendered; no client JS.
//
// HONESTY: a failed read says so (it does not mean the printings don't sell). The caller leaves the section out
// when the read worked but the set has nothing to compare — that is not a claim about the set. Ratios of SALES,
// never an FMV, never a buy call.

import { fmtCount } from "@/components/entity/_shared"
import { scrollRegion } from "@/lib/a11y/scroll-region"
import { PRINTING_PREMIUM_WINDOW_DAYS, MIN_PLAYERS_COMPARED, type CandyPrintingPremiumsRead } from "@/lib/candy/printing-premiums"

const cell: React.CSSProperties = { padding: "6px 8px", fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--rpc-text-secondary)", borderBottom: "1px solid var(--rpc-border)", whiteSpace: "nowrap" }
const head: React.CSSProperties = { ...cell, fontSize: 10, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--rpc-text-muted)", textAlign: "left" }

function times(n: number): string {
  return `${n >= 10 ? Math.round(n).toLocaleString("en-US") : n.toFixed(2)}×`
}

/** true when the section should render at all: a failure (to say so) or at least one row. */
export function showCandyPrintingPremiums(res: CandyPrintingPremiumsRead | null): boolean {
  return res !== null && (!res.ok || res.premiums.rows.length > 0)
}

export default function CandyPrintingPremiumsSection({ res }: { res: CandyPrintingPremiumsRead }) {
  if (!res.ok) {
    return (
      <div role="alert" style={{ padding: "4px 0 8px", color: "var(--rpc-text-muted)", fontFamily: "var(--font-mono)", fontSize: 12 }}>
        Couldn&rsquo;t load what each printing sells for &mdash; refresh to try again.
      </div>
    )
  }
  const { rows, baseCirculation } = res.premiums
  const base = baseCirculation !== null ? `the /${fmtCount(baseCirculation)}` : "that player's most common printing"
  return (
    <div data-testid="candy-printing-premiums">
      <p style={{ margin: "0 0 10px", fontSize: 13, lineHeight: 1.5, color: "var(--rpc-text-secondary)" }}>
        What each printing has sold for against the same player&rsquo;s {base}, over the last {PRINTING_PREMIUM_WINDOW_DAYS} days. Each player is
        one comparison; the multiple is the middle player&rsquo;s. Serial #1 sales are left out, and a printing needs {MIN_PLAYERS_COMPARED} or more
        players with sales to show. Past sales, not a price for any one card.
      </p>
      <div className="rpc-scroll-x" {...scrollRegion("Printing premiums")}>
        <table style={{ borderCollapse: "collapse", width: "100%", minWidth: 440 }}>
          <thead>
            <tr>
              <th scope="col" style={head}>Printing</th>
              <th scope="col" style={head}>Multiple</th>
              <th scope="col" style={head}>Middle half</th>
              <th scope="col" style={head}>Players</th>
              <th scope="col" style={head}>Sales</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={`${r.label}|${r.circulation}`}>
                <td style={{ ...cell, color: "var(--rpc-text-primary)" }}>
                  {r.label === "Standard" ? "" : `${r.label} `}/{fmtCount(r.circulation)}
                </td>
                <td style={{ ...cell, color: "var(--rpc-text-primary)", fontWeight: 700 }}>{times(r.medianMultiple)}</td>
                <td style={cell}>{times(r.p25)}–{times(r.p75)}</td>
                <td style={cell}>{fmtCount(r.playersCompared)} of {fmtCount(r.printings)}</td>
                <td style={cell}>{fmtCount(r.sales)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
