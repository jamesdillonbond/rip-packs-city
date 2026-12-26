"use client"

// Find, sort and narrow a long list of physical cards (2026-12-24). Shown once a list is too long to look through. The
// counts and the dollar line are for the cards that match, and say so while the rest of the list is still loading.

import { useState } from "react"
import { extrasText, isExtra, isUnsaid, SORTS, type Claim, type Only, type Sort, type View } from "@/lib/physical/claim-list"

const GAME: Record<string, string> = { pokemon: "Pokémon", pokemon_jp: "Pokémon Japan", one_piece: "One Piece", lorcana: "Lorcana", riftbound: "Riftbound" }
const mono: React.CSSProperties = { fontFamily: "var(--font-mono)" }
const field: React.CSSProperties = { ...mono, fontSize: 16, minHeight: 44, borderRadius: 8, border: "1px solid var(--rpc-border)", background: "var(--rpc-surface)", color: "var(--rpc-text-primary)", padding: "0 10px" }
const chip = (on: boolean): React.CSSProperties => ({
  ...mono, fontSize: 12, minHeight: 44, padding: "0 14px", borderRadius: 999, cursor: "pointer",
  border: `1px solid ${on ? "var(--rpc-red)" : "var(--rpc-border)"}`, background: "transparent",
  color: on ? "var(--rpc-red-text)" : "var(--rpc-text-secondary)",
})
const usd = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const many = (n: number, one: string) => `${n.toLocaleString("en-US")} ${one}${n === 1 ? "" : "s"}`

export default function CardListTools({ claims, found, view, complete, onChange: tell }: { claims: Claim[]; found: Claim[]; view: View; complete: boolean; onChange: (v: Partial<View>) => void }) {
  const [copied, setCopied] = useState<"idle" | "done" | "failed">("idle")
  const onChange = (v: Partial<View>) => {
    setCopied("idle") // what was copied is no longer what is on screen
    tell(v)
  }
  const games = [...new Set(claims.map((c) => c.card?.game).filter((g): g is string => !!g))].sort()
  const extras = claims.filter(isExtra).length
  const unsaid = claims.filter(isUnsaid).length
  const narrowed = view.q.trim() !== "" || view.game !== "" || view.only !== "all"
  const raw = found.filter((c) => c.kind === "raw")
  const priced = raw.filter((c) => c.market_usd != null)
  // Under "Extras" the figure is for the copies past the first: what could be traded without losing a card.
  const copies = (c: Claim) => (view.only === "extras" ? c.quantity - 1 : c.quantity)
  const total = priced.reduce((n, c) => n + (c.market_usd as number) * copies(c), 0)
  const spare = raw.reduce((n, c) => n + copies(c), 0)
  const only = (o: Only) => () => onChange({ only: view.only === o ? "all" : o })
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(extrasText(found))
      setCopied("done")
    } catch {
      setCopied("failed")
    }
  }

  return (
    <section aria-label="Find a card" style={{ marginBottom: 18 }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        <input type="search" aria-label="Search your cards" placeholder="Name, set or number" value={view.q} onChange={(e) => onChange({ q: e.target.value })} autoComplete="off" style={{ ...field, flex: "2 1 200px", minWidth: 0 }} />
        <select aria-label="Sort your cards" value={view.sort} onChange={(e) => onChange({ sort: e.target.value as Sort })} style={{ ...field, flex: "1 1 160px", minWidth: 0 }}>
          {SORTS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
        </select>
        {games.length > 1 ? (
          <select aria-label="Game" value={view.game} onChange={(e) => onChange({ game: e.target.value })} style={{ ...field, flex: "1 1 130px", minWidth: 0 }}>
            <option value="">All games</option>
            {games.map((g) => <option key={g} value={g}>{GAME[g] ?? g}</option>)}
          </select>
        ) : null}
      </div>
      {extras > 0 || unsaid > 0 || view.only !== "all" ? (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 8 }}>
          {extras > 0 || view.only === "extras" ? <button type="button" aria-pressed={view.only === "extras"} onClick={only("extras")} style={chip(view.only === "extras")}>Extras · {extras.toLocaleString("en-US")}</button> : null}
          {unsaid > 0 || view.only === "unsaid" ? <button type="button" aria-pressed={view.only === "unsaid"} onClick={only("unsaid")} style={chip(view.only === "unsaid")}>Printing not said · {unsaid.toLocaleString("en-US")}</button> : null}
          {view.only === "extras" && complete && raw.length > 0 ? <button type="button" onClick={() => void copy()} style={chip(false)}>{copied === "done" ? "Copied" : "Copy my extras"}</button> : null}
        </div>
      ) : null}
      {copied === "failed" ? <p role="alert" style={{ ...mono, fontSize: 12, color: "var(--rpc-text-secondary)", margin: "8px 0 0" }}>Couldn&apos;t copy. Your browser blocked it.</p> : null}
      {narrowed && found.length > 0 ? (
        <p role="status" data-testid="cards-found" style={{ ...mono, fontSize: 12, color: "var(--rpc-text-secondary)", margin: "10px 0 0" }}>
          {view.only === "extras" ? `${spare.toLocaleString("en-US")} extra ${spare === 1 ? "copy" : "copies"} of ${many(raw.length, "card")}` : `${many(found.length, "card")} found`}
          {priced.length > 0 ? ` · ${usd(total)} at TCGplayer market${priced.length < raw.length ? ` for ${priced.length.toLocaleString("en-US")} of them` : ""}` : ""}
          {complete ? "" : " · still loading the rest"}
        </p>
      ) : null}
    </section>
  )
}
