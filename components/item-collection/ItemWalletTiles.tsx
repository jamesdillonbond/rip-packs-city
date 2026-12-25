"use client"

// components/item-collection/ItemWalletTiles.tsx
//
// MFL / BALLERZ tiles on a saved Flow wallet's dashboard card (2026-11-28). The edition tiles
// beside them come from the indexed wallet cache, which item-grain collections are not in, so
// these read /api/flow-items/holdings?summary=1 live from chain.
//
// What they may claim:
//   * a count of what the wallet holds (Players / Ballerz), only after a read that SUCCEEDED;
//   * for MFL a "Squad est." — the sum of comparable Players' average sales — labelled as an
//     estimate and NEVER called FMV or added to Portfolio FMV (that total is edition FMV only).
// A wallet holding none shows no tile (most Top Shot wallets hold no MFL), and a read that
// FAILED shows no tile either: hiding claims nothing, while "0" would be a fabricated zero.

import Link from "next/link"
import { useEffect, useState } from "react"
import { fetchJson } from "@/lib/analytics/fetch-json"
import { listedCollections, type Collection } from "@/lib/collections"
import { accentText } from "@/lib/accent-text"
import type { SquadWeek } from "@/lib/flow-items/mfl-squad-value"

interface Summary {
  counts: Partial<Record<"player" | "club" | "pack" | "baller", number>>
  capped: boolean
  priced: { value_usd: number; priced: number; players: number } | null
  /** MFL: the recorded estimate against the one a week before it (2026-12-24); null or absent until there are two such days. */
  squad_week?: SquadWeek | null
}

type State = { status: "loading" } | { status: "failed" } | { status: "ok"; summary: Summary }

const label = { fontFamily: "var(--font-mono)", fontSize: 9, color: "var(--rpc-text-muted)", letterSpacing: "0.1em", textTransform: "uppercase" as const }
const big = { fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 14, color: "var(--rpc-text-primary)" }
const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: n >= 1000 ? 0 : 2 })

const dayLabel = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })

/** "+$12.40 since Dec 24"; says so when the squad itself changed size. Exported for tests. */
export function squadWeekLine(w: SquadWeek): string {
  const move = Math.abs(w.change_usd) < 0.01 ? "No change" : `${w.change_usd > 0 ? "+" : "-"}${usd(Math.abs(w.change_usd))}`
  return `${move} since ${dayLabel(w.from_day)}${w.players_from !== w.players_to ? ` (${w.players_from.toLocaleString("en-US")} → ${w.players_to.toLocaleString("en-US")} Players)` : ""}`
}

function Tile({ col, wallet }: { col: Collection; wallet: string }) {
  const [state, setState] = useState<State>({ status: "loading" })
  useEffect(() => {
    let live = true
    fetchJson<Summary>(`/api/flow-items/holdings?collection=${col.id}&wallet=${encodeURIComponent(wallet)}&summary=1`).then((r) => {
      if (!live) return
      setState(r.ok && r.json && typeof r.json.counts === "object" ? { status: "ok", summary: r.json } : { status: "failed" })
    })
    return () => {
      live = false
    }
  }, [col.id, wallet])

  if (state.status !== "ok") return null
  const { counts, capped, priced, squad_week: week } = state.summary
  const main = col.id === "mfl" ? counts.player ?? 0 : counts.baller ?? 0
  const others = col.id === "mfl" ? (counts.club ?? 0) + (counts.pack ?? 0) : 0
  if (main + others === 0) return null
  const extra = col.id === "mfl" ? [counts.club ? `${counts.club.toLocaleString("en-US")} Clubs` : null, counts.pack ? `${counts.pack.toLocaleString("en-US")} Packs` : null].filter(Boolean).join(" · ") : ""

  return (
    <Link
      href={`/${col.id}/collection?wallet=${encodeURIComponent(wallet)}`}
      prefetch={false}
      className="rpc-wallet-subcard"
      data-testid={`item-wallet-tile-${col.id}`}
      style={{ background: "var(--rpc-black)", border: "1px solid var(--rpc-border)", borderBottom: `2px solid ${col.accent}`, borderRadius: 8, padding: "8px 10px", display: "block", ["--rpc-accent" as string]: col.accent }}
    >
      <div style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 11, textTransform: "uppercase", letterSpacing: "0.06em", color: accentText(col.accent) }}>
        {col.icon} {col.shortLabel}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)", gap: 6, marginTop: 6 }}>
        <div>
          <div style={label}>{col.id === "mfl" ? "Players" : "Ballerz"}</div>
          <div style={big}>{`${main.toLocaleString("en-US")}${capped ? "+" : ""}`}</div>
        </div>
        <div>
          <div style={label}>{col.id === "mfl" ? "Squad est." : "Value"}</div>
          {col.id === "mfl" && priced && priced.priced > 0 ? (
            <div style={{ ...big, color: "var(--rpc-success-text)" }} title={`Sum of comparable Players' average recent sales, ${priced.priced} of ${priced.players} Players priced. An estimate, not FMV; not in Portfolio FMV.`}>
              {usd(priced.value_usd)}
            </div>
          ) : (
            <div style={{ ...big, color: "var(--rpc-text-muted)" }} title={col.id === "mfl" ? "No comparable sales could be read for these Players." : "Ballerz are not priced: too few recent sales."}>
              —
            </div>
          )}
        </div>
      </div>
      {col.id === "mfl" && week ? <div style={{ ...label, marginTop: 4, textTransform: "none", letterSpacing: 0 }} data-fact="squad-week">{squadWeekLine(week)}</div> : null}
      {extra ? <div style={{ ...label, marginTop: 4, textTransform: "none", letterSpacing: 0 }}>{extra}</div> : null}
    </Link>
  )
}

/** One tile per listed item-grain collection the wallet holds. Flow wallets only — the caller decides. */
export default function ItemWalletTiles({ wallet }: { wallet: string }) {
  const cols = listedCollections().filter((c) => c.grain === "item")
  return (
    <>
      {cols.map((c) => (
        <Tile key={c.id} col={c} wallet={wallet} />
      ))}
    </>
  )
}
