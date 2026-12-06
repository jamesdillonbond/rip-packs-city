// components/pinnacle/PinnacleCapsulePanel.tsx
//
// Disney Pinnacle MYSTERY CAPSULE — the issuer's own odds beside RPC's prices (2026-12-06).
//
// A capsule sale is not a pack drop: each capsule mints one pin straight to the buyer, so it never
// reached the Packs tab or Pack Reality. Disney Pinnacle publishes the odds of every pin a capsule can
// reveal on its release page; this panel shows them per finish with what the average capsule is worth at
// RPC's per-pin FMV, how many capsules are worth at least their price, and what one of every design in a
// finish costs at live asks (a set's "lock all designs in one finish" reward is the reason to ask).
//
// Server-safe and pure: it renders what it is handed. The read lives in lib/pinnacle/capsule-ev.ts.
// No FMV confidence anywhere (internal only). RPC is read-only — the outbound link opens the issuer's
// own release page.

import type { CSSProperties } from "react"
import TrackedOutboundLink from "@/components/TrackedOutboundLink"
import { StatCell } from "@/components/entity/_shared"
import { fmtUsdWhole1000 } from "@/lib/usd-format"
import {
  capsuleDatePT,
  capsuleSaleState,
  capsulesPerDay,
  oneIn,
  type PinnacleCapsuleFinish,
  type PinnacleCapsuleRelease,
} from "@/lib/pinnacle/capsule-ev"

const mono: CSSProperties = { fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--rpc-text-secondary)", letterSpacing: "0.04em", lineHeight: 1.55 }
const th: CSSProperties = { ...mono, fontSize: 9, letterSpacing: "0.12em", textTransform: "uppercase", color: "var(--rpc-text-muted)", textAlign: "left", padding: "6px 10px 6px 0", fontWeight: 400, verticalAlign: "bottom" }
// Cells wrap: at a phone width a nowrap table hid "One of every design" behind a sideways scroll with no cue.
const td: CSSProperties = { ...mono, fontSize: 12, color: "var(--rpc-text-primary)", padding: "8px 10px 8px 0", borderTop: "1px solid var(--rpc-border)", verticalAlign: "top" }
const sub: CSSProperties = { color: "var(--rpc-text-muted)", display: "inline-block" }

const pct = (v: number): string => (v > 0 && v < 0.1 ? "<0.1%" : `${v.toFixed(v < 10 ? 1 : 0)}%`)

export { capsulesPerDay }

export function capsuleSaleLine(r: PinnacleCapsuleRelease, now: number): string {
  const state = capsuleSaleState(r, now)
  if (state === "upcoming" && r.purchase_start) return `On sale from ${capsuleDatePT(r.purchase_start)}`
  if (state === "on_sale" && r.purchase_end) return `On sale now · closes ${capsuleDatePT(r.purchase_end)}`
  if (state === "ended" && r.purchase_end) return `Sale closed ${capsuleDatePT(r.purchase_end)}`
  return "Sale window not published"
}

/** "12 at live asks · 3 at FMV · 1 unpriced" — only the parts that are non-zero. */
export function finishCostBasis(f: PinnacleCapsuleFinish): string {
  const parts: string[] = []
  if (f.n_at_ask > 0) parts.push(`${f.n_at_ask} at live asks`)
  if (f.n_at_fmv > 0) parts.push(`${f.n_at_fmv} at FMV`)
  if (f.n_unpriced > 0) parts.push(`${f.n_unpriced} unpriced`)
  return parts.join(" · ")
}

export default function PinnacleCapsulePanel({ release, now }: { release: PinnacleCapsuleRelease; now: number }) {
  const state = capsuleSaleState(release, now)
  const valued = release.ev_usd != null
  // A release that also sold limited pins from a PackNFT pool: the issuer's odds table leaves that pool out.
  const packed = release.packed_pool_dist_ids.length > 0
  const noValueWhy = packed
    ? "limited pins from a separate pool are not in these odds"
    : `only ${pct(release.priced_chance_pct)} of the odds are priced yet`
  const ratio = valued && release.price_usd > 0 ? (release.ev_usd as number) / release.price_usd : null
  const perDay = capsulesPerDay(release, now)
  return (
    <div data-testid="pinnacle-capsule-panel" data-release={release.release_id}>
      <div style={{ ...mono, marginBottom: 12 }}>
        <strong style={{ color: "var(--rpc-text-primary)", fontWeight: 600 }}>{release.title}</strong>
        {" · "}
        {capsuleSaleLine(release, now)}
        {" · one pin per capsule"}
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10 }}>
        <StatCell label="Capsule price" value={fmtUsdWhole1000(release.price_usd)} sub="retail, per capsule" />
        <StatCell
          label="Average capsule"
          value={valued ? fmtUsdWhole1000(release.ev_usd) : "—"}
          sub={
            valued
              ? ratio != null
                ? `${ratio.toFixed(2)}× the price · odds × FMV`
                : "odds × FMV"
              : noValueWhy
          }
        />
        <StatCell
          label="Capsules worth ≥ price"
          value={release.pct_worth_price != null ? pct(release.pct_worth_price) : "—"}
          sub={release.pct_worth_price != null ? "by the pin's FMV today" : packed ? "not computed for this release" : "not enough pins priced"}
        />
        {release.total_purchase_count != null ? (
          <StatCell
            label="Capsules sold"
            value={release.total_purchase_count.toLocaleString("en-US")}
            sub={
              state === "on_sale"
                ? perDay != null
                  ? `so far, per Disney Pinnacle · about ${perDay.toLocaleString("en-US")} a day since it opened`
                  : "so far, per Disney Pinnacle"
                : "per Disney Pinnacle"
            }
          />
        ) : null}
      </div>

      {release.finishes.length > 0 ? (
        <div style={{ overflowX: "auto", marginTop: 14 }}>
          <table style={{ borderCollapse: "collapse", width: "100%" }}>
            <thead>
              <tr>
                <th scope="col" style={th}>Finish</th>
                <th scope="col" style={th}>Chance per capsule</th>
                <th scope="col" style={th}>Typical pin FMV</th>
                <th scope="col" style={th}>One of every design</th>
              </tr>
            </thead>
            <tbody>
              {release.finishes.map((f) => (
                <tr key={f.variant} data-testid="pinnacle-capsule-finish">
                  <td style={td}>
                    {f.variant}
                    <span style={sub}> · {f.n_pins} {f.n_pins === 1 ? "pin" : "pins"}</span>
                  </td>
                  <td style={td}>
                    {pct(f.chance_pct)}
                    {oneIn(f.chance_pct) ? <span style={sub}> · {oneIn(f.chance_pct)}</span> : null}
                  </td>
                  <td style={td}>{fmtUsdWhole1000(f.avg_fmv_usd)}</td>
                  <td style={td}>
                    {f.cost_usd != null ? `≈ ${fmtUsdWhole1000(f.cost_usd)}` : "—"}
                    {finishCostBasis(f) ? <span style={sub}> · {finishCostBasis(f)}</span> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      <p style={{ ...mono, marginTop: 12, marginBottom: 0 }}>
        Odds are Disney Pinnacle&apos;s own, from its release page
        {release.odds_seen_at ? ` (last read ${capsuleDatePT(release.odds_seen_at)})` : ""}. Average capsule = each
        pin&apos;s chance × its FMV today; it moves as prices move, and a single capsule reveals one pin, not the
        average. &ldquo;One of every design&rdquo; buys each design once on the marketplace: the lowest live ask where
        it is within 3× FMV, otherwise FMV. RPC is read-only —{" "}
        <TrackedOutboundLink
          href={`https://disneypinnacle.com/releases/${encodeURIComponent(release.release_id)}`}
          style={{ color: "var(--rpc-red-text)" }}
          payload={{ surface: "pinnacle_capsule", collection: "disney_pinnacle", linkKind: "release", setName: release.title }}
        >
          the release on Disney Pinnacle ↗
        </TrackedOutboundLink>
      </p>
    </div>
  )
}
