"use client"

// After packs are logged (2026-12-24): if the collector lists sealed products from the same set, offer to take the opened
// one off. Never done for them: the packs may have come from somewhere else. The count is sent whole, so an answer that
// got lost is read back, never guessed.

import { useCallback, useEffect, useState } from "react"
import type { SealedHolding } from "@/lib/physical/sealed-holdings"

type State = { state: "loading" } | { state: "error" } | { state: "ok"; list: SealedHolding[] }
const mono: React.CSSProperties = { fontFamily: "var(--font-mono)" }
const muted: React.CSSProperties = { ...mono, fontSize: 12, color: "var(--rpc-text-secondary)", lineHeight: 1.5 }
const btn: React.CSSProperties = { ...mono, fontSize: 12, minHeight: 44, padding: "0 14px", borderRadius: 999, border: "1px solid var(--rpc-border)", background: "transparent", color: "var(--rpc-text-secondary)", cursor: "pointer", flexShrink: 0 }

export default function OpenedSealed({ groupId }: { groupId: number }) {
  const [s, setS] = useState<State>({ state: "loading" })
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/physical/sealed", { cache: "no-store" })
      const b = res.ok ? ((await res.json()) as { holdings?: unknown }) : null
      if (!Array.isArray(b?.holdings)) throw new Error("sealed read failed")
      setS({ state: "ok", list: (b.holdings as SealedHolding[]).filter((h) => h.product.group_id === groupId) })
    } catch {
      setS({ state: "error" })
    }
  }, [groupId])
  useEffect(() => { void load() }, [load])

  const takeOne = useCallback(async (h: SealedHolding) => {
    setBusy(true)
    setNote(null)
    const last = h.quantity <= 1
    try {
      const res = await fetch("/api/physical/sealed", { method: last ? "DELETE" : "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(last ? { productId: h.product_id } : { productId: h.product_id, quantity: h.quantity - 1 }) })
      setNote(res.ok || (last && res.status === 404) ? `Taken off. ${last ? "That was your last one" : `${h.quantity - 1} left`}: ${h.product.name}.` : "Couldn't take that off. Try again.")
    } catch {
      setNote("Couldn't confirm that. The count here is what's saved.")
    }
    await load()
    setBusy(false)
  }, [load])

  if (s.state === "loading") return null
  if (s.state === "error") return <p data-testid="opened-sealed-error" style={{ ...muted, marginTop: 14 }}>Couldn&apos;t check your sealed list. If you opened a box from it, take it off on your cards page.</p>
  if (s.list.length === 0 && !note) return null
  return (
    <section data-testid="opened-sealed" style={{ borderTop: "1px solid var(--rpc-border-subtle)", marginTop: 14, paddingTop: 12 }}>
      {s.list.length > 0 ? <p style={{ ...muted, margin: "0 0 4px" }}>Did these come from something on your sealed list?</p> : null}
      <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {s.list.slice(0, 6).map((h) => (
          <li key={h.product_id} style={{ display: "flex", gap: 10, alignItems: "center", justifyContent: "space-between", padding: "6px 0" }}>
            <span style={{ minWidth: 0, fontSize: 13, color: "var(--rpc-text-primary)", overflowWrap: "anywhere" }}>{h.quantity} × {h.product.name}</span>
            <button type="button" aria-label={`Take one ${h.product.name} off my sealed list`} disabled={busy} onClick={() => void takeOne(h)} style={btn}>Take one off</button>
          </li>
        ))}
      </ul>
      {note ? <p role="status" data-testid="opened-sealed-note" style={{ ...muted, margin: "6px 0 0" }}>{note}</p> : null}
    </section>
  )
}
