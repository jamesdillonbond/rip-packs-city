"use client"

// "Packs I opened" on /cards (2026-12-24): each opening against its pack price on the day, and a total over the ones
// that can be compared. Three states; packs left out of the total are counted beside it.

import { useCallback, useEffect, useState } from "react"
import { fmtBoardDay } from "@/lib/insights/pinnacle-board-format"
import { asOpening, money, openingTotals, resultText, type Opening } from "@/lib/physical/openings"

type State = { state: "loading" } | { state: "error" } | { state: "ok"; list: Opening[]; complete: boolean }
const mono: React.CSSProperties = { fontFamily: "var(--font-mono)" }
const muted: React.CSSProperties = { ...mono, fontSize: 12, color: "var(--rpc-text-muted)", lineHeight: 1.5 }
const btn: React.CSSProperties = { ...mono, fontSize: 12, minHeight: 44, padding: "0 14px", borderRadius: 999, border: "1px solid var(--rpc-border)", background: "transparent", color: "var(--rpc-text-secondary)", cursor: "pointer", flexShrink: 0 }
const FIRST = 3
const packsText = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "pack" : "packs"}`

export default function PhysicalOpenings() {
  const [s, setS] = useState<State>({ state: "loading" })
  const [all, setAll] = useState(false)
  const [asking, setAsking] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/physical/openings", { cache: "no-store" })
      const b = res.ok ? ((await res.json()) as { openings?: unknown; complete?: unknown }) : null
      const list = Array.isArray(b?.openings) ? b.openings.map(asOpening) : null
      if (!list || list.some((x) => x == null)) throw new Error("openings read failed")
      setS({ state: "ok", list: list as Opening[], complete: b?.complete === true })
    } catch {
      setS({ state: "error" })
    }
  }, [])
  useEffect(() => { void load() }, [load])

  const remove = useCallback(async (id: string) => {
    setAsking(null)
    setError(null)
    try {
      const res = await fetch("/api/physical/openings", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) })
      if (!res.ok && res.status !== 404) setError("Couldn't remove that. Try again.")
    } catch {
      setError("Couldn't confirm that. The list below is what's saved.")
    }
    await load()
  }, [load])

  if (s.state === "loading") return null
  if (s.state === "error") return <p data-testid="openings-error" style={{ ...muted, color: "var(--rpc-text-secondary)", marginTop: 24 }}>Couldn&apos;t load the packs you logged just now.</p>
  if (s.list.length === 0) return null
  const t = openingTotals(s.list)
  const diff = t.pulled - t.cost
  return (
    <section data-testid="openings" style={{ marginTop: 28 }}>
      <h2 style={{ ...mono, fontSize: 13, margin: "0 0 4px", color: "var(--rpc-text-primary)", textTransform: "uppercase", letterSpacing: "0.08em" }}>Packs I opened · {t.packs.toLocaleString("en-US")}{s.complete ? "" : "+"}</h2>
      <p data-testid="openings-total" style={{ ...muted, margin: "0 0 10px" }}>
        {t.compared > 0 ? `${money(t.pulled)} pulled from ${money(t.cost)} of packs · ${Math.abs(diff) < 0.005 ? "even" : `${money(Math.abs(diff))} ${diff > 0 ? "ahead" : "behind"}`}.` : "None of these can be compared with a pack price yet."}
        {t.compared > 0 && t.left_out > 0 ? ` ${packsText(t.left_out)} with no price left out.` : ""}
        {s.complete ? "" : ` Your newest ${s.list.length} openings only.`} Prices from the day you logged them.
      </p>
      {error ? <p role="alert" style={{ ...muted, color: "var(--rpc-text-secondary)" }}>{error}</p> : null}
      <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {(all ? s.list : s.list.slice(0, FIRST)).map((o) => (
          <li key={o.id} style={{ borderTop: "1px solid var(--rpc-border-subtle)", padding: "10px 0", display: "flex", gap: 10, alignItems: "center", justifyContent: "space-between" }}>
            <span style={{ minWidth: 0 }}>
              <span style={{ display: "block", fontSize: 13, color: "var(--rpc-text-primary)", overflowWrap: "anywhere" }}>{packsText(o.packs)} · {o.set_name}</span>
              <span style={{ ...muted, display: "block" }}>{resultText(o)}{o.pulls_unpriced > 0 && o.pulls_usd != null ? ` · ${o.pulls_unpriced} with no price` : ""}</span>
              <span style={{ ...muted, display: "block", fontSize: 11 }}>{[fmtBoardDay(o.opened_at), o.pulls[0]?.name ? `best: ${o.pulls[0].name}` : null].filter(Boolean).join(" · ")}</span>
            </span>
            {asking === o.id ? (
              <span style={{ display: "flex", gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}>
                <button type="button" onClick={() => void remove(o.id)} style={{ ...btn, borderColor: "var(--rpc-red)", color: "var(--rpc-red-text)" }}>Remove for good</button>
                <button type="button" onClick={() => setAsking(null)} style={btn}>Keep</button>
              </span>
            ) : <button type="button" aria-label={`Remove ${packsText(o.packs)} of ${o.set_name}`} onClick={() => setAsking(o.id)} style={btn}>Remove</button>}
          </li>
        ))}
      </ul>
      {s.list.length > FIRST ? <button type="button" aria-expanded={all} onClick={() => setAll((v) => !v)} style={{ ...btn, marginTop: 8 }}>{all ? "Show fewer" : `Show all ${s.list.length}`}</button> : null}
      <p style={{ ...muted, fontSize: 11, margin: "8px 0 0" }}>Only the cards you tapped are counted. Removing an entry leaves its cards in your collection.</p>
    </section>
  )
}
