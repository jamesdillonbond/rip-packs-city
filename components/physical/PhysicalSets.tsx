"use client"

// "Your sets" on /cards (2026-12-24): each set the collector holds a raw card from, how far along it is, and what the
// held cards sell for. Three states, never two; an unpriced copy is counted, never $0. The total is TCGplayer's market
// price for the cards in general — never a value for these copies, and never part of the digital portfolio.

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { CLAIMS_CHANGED } from "@/lib/physical/claims-changed"

type SetRow = {
  game: string
  group_id: number
  set_name: string
  released_on: string | null
  base_total: number | null
  base_owned: number | null
  cards_total: number
  cards_owned: number
  printings_total: number
  printings_owned: number
  unsaid: number
  copies: number
  unpriced_copies: number
  value_usd: number | null
}
type State = { state: "loading" } | { state: "error" } | { state: "ok"; sets: SetRow[] }

const mono: React.CSSProperties = { fontFamily: "var(--font-mono)" }
const muted: React.CSSProperties = { ...mono, fontSize: 12, color: "var(--rpc-text-muted)" }
const usd = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
/** Sets shown before "Show all": a long list must not bury the cards below it. */
const FIRST = 6

export default function PhysicalSets() {
  const [s, setS] = useState<State>({ state: "loading" })
  const [all, setAll] = useState(false)
  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/physical/sets", { cache: "no-store" })
      const b = res.ok ? ((await res.json()) as { sets?: unknown }) : null
      if (!b || !Array.isArray(b.sets)) throw new Error("sets read failed")
      setS({ state: "ok", sets: b.sets as SetRow[] })
    } catch {
      setS({ state: "error" })
    }
  }, [])
  useEffect(() => {
    void load()
    const again = () => void load()
    window.addEventListener(CLAIMS_CHANGED, again)
    return () => window.removeEventListener(CLAIMS_CHANGED, again)
  }, [load])

  if (s.state === "loading") return <p data-testid="sets-loading" style={muted}>Loading your sets…</p>
  if (s.state === "error") return <p data-testid="sets-error" style={{ ...muted, color: "var(--rpc-text-secondary)" }}>Couldn&apos;t load your set progress just now. Your cards are below.</p>
  if (s.sets.length === 0) return null

  const copies = s.sets.reduce((n, x) => n + x.copies, 0)
  const unpriced = s.sets.reduce((n, x) => n + x.unpriced_copies, 0)
  const total = s.sets.reduce((n, x) => n + (x.value_usd ?? 0), 0)
  const shown = all ? s.sets : s.sets.slice(0, FIRST)
  return (
    <section style={{ marginBottom: 22 }}>
      <h2 style={{ ...mono, fontSize: 13, margin: "0 0 4px", color: "var(--rpc-text-primary)", textTransform: "uppercase", letterSpacing: "0.08em" }}>Your sets · {s.sets.length}</h2>
      <p data-testid="sets-total" style={{ ...muted, margin: "0 0 10px" }}>
        {copies === unpriced
          ? `${copies.toLocaleString("en-US")} ${copies === 1 ? "card" : "cards"}, none with a TCGplayer market price yet.`
          : `${copies.toLocaleString("en-US")} ${copies === 1 ? "card" : "cards"} · ${usd(total)} at TCGplayer market${unpriced > 0 ? `, ${unpriced} without a price` : ""}.`}
      </p>
      <ul data-testid="sets-list" style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 260px), 1fr))", gap: 8 }}>
        {shown.map((x) => {
          const have = x.base_total != null ? (x.base_owned ?? 0) : x.cards_owned
          const of = x.base_total ?? x.cards_total
          const pct = of > 0 ? Math.min(100, (have / of) * 100) : 0
          return (
            <li key={`${x.game}-${x.group_id}`}>
              <Link href={`/cards/set/${x.group_id}`} prefetch={false} style={{ display: "block", border: "1px solid var(--rpc-border-subtle)", borderRadius: 10, padding: 12, background: "var(--rpc-surface)", textDecoration: "none", minHeight: 44 }}>
                <span style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                  <span style={{ color: "var(--rpc-text-primary)", fontSize: 14, minWidth: 0, overflowWrap: "anywhere" }}>{x.set_name}</span>
                  <span style={{ ...mono, fontSize: 12, color: "var(--rpc-text-primary)", flexShrink: 0 }}>{x.value_usd != null ? usd(x.value_usd) : "—"}</span>
                </span>
                <span role="progressbar" aria-label={`${x.set_name} progress`} aria-valuemin={0} aria-valuemax={of} aria-valuenow={have} style={{ display: "block", height: 6, borderRadius: 3, background: "var(--rpc-border-subtle)", margin: "8px 0 6px", overflow: "hidden" }}>
                  <span style={{ display: "block", height: "100%", width: `${pct}%`, background: "var(--rpc-red)" }} />
                </span>
                <span style={{ ...muted, fontSize: 11 }}>
                  {have} of {of} {x.base_total != null ? "numbered" : "cards"}
                  {x.base_total != null ? ` · ${x.cards_owned} of ${x.cards_total} with secrets` : ""}
                </span>
              </Link>
            </li>
          )
        })}
      </ul>
      {s.sets.length > FIRST ? (
        <button type="button" onClick={() => setAll((v) => !v)} style={{ ...mono, fontSize: 12, minHeight: 44, marginTop: 8, padding: "0 14px", borderRadius: 999, border: "1px solid var(--rpc-border)", background: "transparent", color: "var(--rpc-text-secondary)", cursor: "pointer" }}>
          {all ? "Show fewer" : `Show all ${s.sets.length} sets`}
        </button>
      ) : null}
    </section>
  )
}
