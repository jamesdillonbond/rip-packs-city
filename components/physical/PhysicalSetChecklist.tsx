"use client"

// One set's checklist for the signed-in collector (2026-12-24): what they have, what is missing and what the missing
// cards sell for, under three plain meanings of "complete" (lib/physical/set-progress). Tapping "Have it" adds the card.
// A save that did not land says so; the list is re-read from the server after every save, never edited on a guess.

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { missingList } from "@/lib/physical/collection-export"
import { TCGPLAYER_CREDIT } from "@/lib/physical/price-credit"
import { hasBaseSet, setProgress, type ChecklistCard, type SetScope } from "@/lib/physical/set-progress"
import { cardDay } from "@/lib/physical/profile-section"

type SetBody = { game: string; group_id: number; set_name: string; released_on: string | null; cards: ChecklistCard[] }
type State = { state: "loading" } | { state: "missing" } | { state: "error"; message: string } | { state: "ok"; set: SetBody }
type Show = "missing" | "have" | "all"

const mono: React.CSSProperties = { fontFamily: "var(--font-mono)" }
const muted: React.CSSProperties = { ...mono, fontSize: 12, color: "var(--rpc-text-muted)" }
const usd = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const SCOPE_LABEL: Record<SetScope, string> = { base: "Numbered set", cards: "With secrets", printings: "Every printing" }
const PAGE = 60
const chip = (on: boolean): React.CSSProperties => ({
  ...mono, fontSize: 12, minHeight: 44, padding: "0 14px", borderRadius: 999, cursor: "pointer", flexShrink: 0, whiteSpace: "nowrap",
  border: `1px solid ${on ? "var(--rpc-red)" : "var(--rpc-border)"}`, background: on ? "var(--rpc-red-fill)" : "transparent",
  // brand-exception: white label on the red fill — theme-independent
  color: on ? "#fff" : "var(--rpc-text-secondary)",
})

async function routeCopy(res: Response, fallback: string): Promise<string> {
  try {
    const b = (await res.json()) as { error?: unknown }
    return typeof b?.error === "string" ? b.error : fallback
  } catch {
    return fallback
  }
}

export default function PhysicalSetChecklist({ groupId }: { groupId: string }) {
  const [s, setS] = useState<State>({ state: "loading" })
  const [picked, setPicked] = useState<SetScope | null>(null)
  const [show, setShow] = useState<Show>("missing")
  const [limit, setLimit] = useState(PAGE)
  const [busy, setBusy] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [copied, setCopied] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/physical/sets/${encodeURIComponent(groupId)}`, { cache: "no-store" })
      if (res.status === 404) return setS({ state: "missing" })
      if (!res.ok) return setS({ state: "error", message: await routeCopy(res, "Couldn't load that set. Try again.") })
      const b = (await res.json()) as { set?: SetBody }
      if (!b?.set || !Array.isArray(b.set.cards)) throw new Error("unexpected set body")
      setS({ state: "ok", set: b.set })
    } catch {
      setS({ state: "error", message: "Couldn't load that set — check your connection and try again." })
    }
  }, [groupId])
  useEffect(() => {
    void load()
  }, [load])

  const cards = s.state === "ok" ? s.set.cards : null
  const base = cards ? hasBaseSet(cards) : false
  const scope: SetScope = picked ?? (base ? "base" : "cards")
  const p = useMemo(() => (cards ? setProgress(cards, scope) : null), [cards, scope])

  const add = useCallback(async (key: string, singleId: string, printing: string | null) => {
    setBusy(key)
    setSaveError(null)
    try {
      const res = await fetch("/api/physical/claims", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "raw", singleId, via: "checklist", ...(printing ? { printing } : {}) }) })
      if (!res.ok) {
        setSaveError(await routeCopy(res, "Couldn't add that card. Try again."))
        return
      }
      const b = (await res.json()) as { quantity?: unknown }
      if (typeof b?.quantity !== "number") throw new Error("unexpected claims body")
      await load()
    } catch {
      setSaveError("Couldn't add that card — check your connection and try again.")
    } finally {
      setBusy(null)
    }
  }, [load])

  if (s.state === "loading") return <p data-testid="checklist-loading" style={muted}>Loading the checklist…</p>
  if (s.state === "missing") return <p data-testid="checklist-missing" style={muted}>We don&apos;t have a set with that number. <Link href="/cards" style={{ color: "var(--rpc-red-text)" }}>My physical cards</Link></p>
  if (s.state === "error" || !p) return <p data-testid="checklist-error" style={{ ...muted, color: "var(--rpc-text-secondary)" }}>{s.state === "error" ? s.message : "Couldn't load that set. Try again."}</p>

  const rows = p.slots.filter((x) => (show === "all" ? true : show === "have" ? x.owned > 0 : x.owned === 0))
  const scopeName = !base && scope === "cards" ? "Every card" : SCOPE_LABEL[scope]
  const copyMissing = async () => {
    try {
      await navigator.clipboard.writeText(missingList(s.set.set_name, scopeName, rows, scope === "printings"))
      setCopied(`Copied ${rows.length} ${rows.length === 1 ? "card" : "cards"}, ready to paste.`)
    } catch {
      setCopied("Couldn't copy. Your browser may be blocking it.")
    }
  }
  const pct = p.total > 0 ? (p.have / p.total) * 100 : 0
  return (
    <div>
      <h1 style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: "clamp(24px, 5.5vw, 38px)", textTransform: "uppercase", margin: "4px 0 6px", lineHeight: 1.04, overflowWrap: "anywhere" }}>{s.set.set_name}</h1>
      {cardDay(s.set.released_on) ? <p style={{ ...muted, margin: "0 0 14px" }}>Released {cardDay(s.set.released_on)}</p> : null}

      <Link href={`/cards/open/${s.set.group_id}`} style={{ ...chip(false), display: "inline-flex", alignItems: "center", textDecoration: "none", marginBottom: 14 }}>Log packs I opened</Link>
      <div role="group" aria-label="What counts as complete" style={{ display: "flex", gap: 6, overflowX: "auto", marginBottom: 12, paddingBottom: 2 }}>
        {(base ? (["base", "cards", "printings"] as const) : (["cards", "printings"] as const)).map((k) => (
          <button key={k} type="button" aria-pressed={scope === k} onClick={() => { setPicked(k); setLimit(PAGE); setCopied(null) }} style={chip(scope === k)}>{!base && k === "cards" ? "Every card" : SCOPE_LABEL[k]}</button>
        ))}
      </div>

      <div data-testid="checklist-progress" style={{ border: "1px solid var(--rpc-border-subtle)", borderRadius: 12, padding: 14, background: "var(--rpc-surface)", marginBottom: 14 }}>
        <div style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 24, color: "var(--rpc-text-primary)" }}>{p.have} of {p.total}</div>
        <div role="progressbar" aria-label="Set progress" aria-valuemin={0} aria-valuemax={p.total} aria-valuenow={p.have} style={{ height: 8, borderRadius: 4, background: "var(--rpc-border-subtle)", margin: "8px 0", overflow: "hidden" }}>
          <div style={{ height: "100%", width: `${pct}%`, background: "var(--rpc-red)" }} />
        </div>
        <p data-testid="checklist-cost" style={{ ...muted, margin: 0, lineHeight: 1.5 }}>
          {p.missing === 0
            ? "Nothing missing."
            : p.missingCost == null
              ? `${p.missing} missing, none with a TCGplayer market price yet.`
              : `${p.missing} missing · about ${usd(p.missingCost)} at TCGplayer market${p.missingUnpriced > 0 ? `, not counting ${p.missingUnpriced} with no price` : ""}. That is recent sales for the cheapest version of each, before shipping, not today's listings.`}
        </p>
        {scope === "printings" && p.unsaid > 0 ? (
          <p data-testid="checklist-unsaid" style={{ ...muted, margin: "6px 0 0" }}>{p.unsaid} {p.unsaid === 1 ? "card you have doesn't" : "cards you have don't"} say which printing, so {p.unsaid === 1 ? "it isn't" : "they aren't"} counted here. <Link href="/cards" style={{ color: "var(--rpc-red-text)" }}>Set it on My physical cards</Link>.</p>
        ) : null}
      </div>

      <div role="group" aria-label="Show" style={{ display: "flex", gap: 6, marginBottom: 10 }}>
        {(["missing", "have", "all"] as const).map((k) => (
          <button key={k} type="button" aria-pressed={show === k} onClick={() => { setShow(k); setLimit(PAGE) }} style={chip(show === k)}>
            {k === "missing" ? `Missing ${p.missing}` : k === "have" ? `Have ${p.have}` : "All"}
          </button>
        ))}
      </div>
      {show === "missing" && rows.length > 0 ? (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", marginBottom: 8 }}>
          <button type="button" onClick={() => void copyMissing()} style={chip(false)}>Copy this list</button>
          {copied ? <span data-testid="checklist-copied" role="status" style={muted}>{copied}</span> : null}
        </div>
      ) : null}
      {saveError ? <p data-testid="checklist-save-error" role="alert" style={{ ...muted, color: "var(--rpc-text-secondary)" }}>{saveError}</p> : null}
      {rows.length === 0 ? <p data-testid="checklist-none" style={muted}>{show === "missing" ? "You have all of these." : "None yet."}</p> : null}

      <ul data-testid="checklist-rows" style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {rows.slice(0, limit).map((x) => (
          <li key={x.key} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 0", borderTop: "1px solid var(--rpc-border-subtle)" }}>
            <span style={{ width: 40, height: 56, flexShrink: 0, borderRadius: 4, overflow: "hidden", background: "var(--rpc-black)" }}>
              {x.card.image_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={x.card.image_url} alt="" width={40} height={56} loading="lazy" style={{ width: 40, height: 56, objectFit: "contain", opacity: x.owned > 0 ? 1 : 0.55 }} />
              ) : null}
            </span>
            <span style={{ flex: 1, minWidth: 0 }}>
              <span style={{ display: "block", color: "var(--rpc-text-primary)", fontSize: 13, lineHeight: 1.3, overflowWrap: "anywhere" }}>{x.card.name}</span>
              <span style={{ ...muted, fontSize: 11 }}>{[x.card.card_number, scope === "printings" ? x.printing : x.card.rarity].filter(Boolean).join(" · ")}</span>
              <span style={{ ...mono, fontSize: 12, display: "block", color: "var(--rpc-text-secondary)" }}>{x.price != null ? usd(x.price) : "No market price"}</span>
            </span>
            {x.owned > 0 ? <span style={{ ...mono, fontSize: 12, color: "var(--rpc-text-primary)", flexShrink: 0 }}>Have {x.owned}</span> : null}
            <button type="button" disabled={busy != null} aria-label={`${x.owned > 0 ? "Add another" : "I have"} ${x.card.name}${scope === "printings" && x.printing ? `, ${x.printing}` : ""}`} onClick={() => void add(x.key, x.card.single_id, x.printing)} style={{ ...chip(false), padding: "0 12px", opacity: busy != null ? 0.5 : 1 }}>
              {busy === x.key ? "Adding…" : x.owned > 0 ? "+1" : "Have it"}
            </button>
          </li>
        ))}
      </ul>
      {rows.length > limit ? (
        <button type="button" onClick={() => setLimit(rows.length)} style={{ ...chip(false), marginTop: 10 }}>Show all {rows.length}</button>
      ) : null}
      <p style={{ ...muted, fontSize: 11, marginTop: 18, lineHeight: 1.5 }}>
        Your own record, not verified. Prices are TCGplayer&apos;s market price for the card in general (via TCGCSV), read
        nightly for recent sets and weekly for older ones. Not advice to buy or sell. {TCGPLAYER_CREDIT}
      </p>
    </div>
  )
}
