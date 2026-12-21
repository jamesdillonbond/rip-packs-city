// components/packs/PaniniPackSniper.tsx
//
// Pack Sniper for Panini (2026-12-21, Trevor: "Keep going and do it across all
// collections"). Panini's packs have no per-pack page on RPC — each product card on
// the Packs tab IS its pack page — so the Sniper's "best value listed right now"
// sits at the top of that tab, ranking the packs whose live floor is below their
// modeled EV, each linked to its card below.
//
// PRESENTATION ONLY, over the /api/panini-pack-market payload the tab already
// reads (panini_pack_ev_board). Nothing here prices a pack.
//
// What counts as a live ask: a pack whose cost basis is its FLOOR (a listing), not
// an average sale or Panini's drop price, whose own market stats are not stale, on
// a board whose refresh is not behind. An EV that is a lower bound ("at least")
// still qualifies — if the bound beats the floor, the EV does too — and says so.
// The typical pull is shown beside the mean, and a pack that only beats its floor
// through chase cards is marked, as the tab's own copy asks readers to weigh.

import type { PaniniPackProduct } from "@/components/packs/PaniniPackMarket"

export const PANINI_SNIPER_SHOWN = 5

export type PaniniSniperRow = {
  id: string
  title: string
  floorUsd: number
  evUsd: number
  evFloor: boolean
  typicalUsd: number | null
  ratio: number
  chaseDriven: boolean
  marketUrl: string | null
}

function titleOf(p: PaniniPackProduct): string {
  return p.packType === "pack" && p.name ? p.name : `${p.label} pack`
}

/** Packs listed below their modeled EV, best EV/floor first. Pure, so a test pins the gates. */
export function pickPaniniSniperRows(products: PaniniPackProduct[], n = PANINI_SNIPER_SHOWN): PaniniSniperRow[] {
  const rows: PaniniSniperRow[] = []
  for (const p of products) {
    if (p.evModeled !== true || p.stale) continue
    if (p.costBasis !== "floor") continue
    const floor = p.floorUsd
    const ev = p.actualEvUsd
    if (floor == null || ev == null || !(floor > 0) || !Number.isFinite(ev)) continue
    if (ev <= floor) continue
    rows.push({
      id: p.id,
      title: titleOf(p),
      floorUsd: floor,
      evUsd: ev,
      evFloor: p.evFloor === true,
      typicalUsd: p.typicalEvUsd,
      ratio: ev / floor,
      chaseDriven: p.typicalEvUsd != null && p.typicalEvUsd < floor,
      marketUrl: p.marketUrl ?? null,
    })
  }
  return rows.sort((a, b) => b.ratio - a.ratio).slice(0, n)
}

function usd(n: number | null): string {
  if (n == null || !Number.isFinite(n)) return "—"
  return "$" + n.toLocaleString("en-US", { maximumFractionDigits: n >= 100 ? 0 : 2, minimumFractionDigits: n >= 100 ? 0 : 2 })
}

const mono = "var(--font-mono)"

export default function PaniniPackSniper({
  products,
  refreshBehind,
}: {
  products: PaniniPackProduct[]
  refreshBehind: boolean
}) {
  const rows = refreshBehind ? [] : pickPaniniSniperRows(products)
  return (
    <section
      data-testid="pack-sniper-panini"
      style={{
        marginTop: 16,
        padding: "12px 16px",
        background: "var(--rpc-surface)",
        border: "1px solid var(--rpc-border-subtle)",
        borderRadius: 8,
        display: "flex",
        flexDirection: "column",
        gap: 6,
      }}
    >
      <span style={{ fontFamily: mono, fontSize: 10, letterSpacing: "0.18em", textTransform: "uppercase", color: "var(--rpc-text-muted)" }}>
        Pack Sniper · listed below EV
      </span>
      {refreshBehind ? (
        <p role="status" style={{ fontFamily: mono, fontSize: 12, color: "var(--rpc-text-secondary)", margin: 0 }}>
          RPC&apos;s Panini pack prices are behind, so there&apos;s no live floor-vs-EV ranking right now.
        </p>
      ) : rows.length === 0 ? (
        <p style={{ fontFamily: mono, fontSize: 12, color: "var(--rpc-text-secondary)", margin: 0 }}>
          No Panini pack shown here is listed below its modeled EV right now.
        </p>
      ) : (
        <ol data-testid="pack-sniper-panini-rows" style={{ margin: 0, paddingLeft: 18, display: "flex", flexDirection: "column", gap: 4 }}>
          {rows.map((r) => (
            <li key={r.id} style={{ fontFamily: mono, fontSize: 12, color: "var(--rpc-text-secondary)" }}>
              <a href={`#panini-pack-${r.id}`} style={{ color: "var(--rpc-text-primary)", textDecoration: "underline" }}>
                {r.title}
              </a>{" "}
              · {usd(r.floorUsd)} floor · EV {r.evFloor ? "at least " : ""}
              {usd(r.evUsd)} · typical pull {usd(r.typicalUsd)}
              {r.chaseDriven ? " · beats the floor only through chase cards" : ""}
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}
