"use client"

// "Sealed" on /cards (2026-12-24): boxes, bundles, tins and packs a collector keeps closed. Three states. The paid-against-
// market line covers only the boxes with both numbers, and the count of those is beside it.

import { useCallback, useEffect, useRef, useState } from "react"
import { saveCsv } from "@/components/physical/save-csv"
import { TCGPLAYER_CREDIT } from "@/lib/physical/price-credit"
import { refusal } from "@/lib/physical/refusal"
import { PRODUCT_TYPE_LABEL } from "@/lib/sealed/public-board-shape"
import { SEALED_GAME_LABEL, type SealedGame } from "@/lib/sealed/release-alert"
import { sealedTotals, typedPaid, type SealedHolding, type SealedProduct } from "@/lib/physical/sealed-holdings"

type State = { state: "loading" } | { state: "error" } | { state: "ok"; list: SealedHolding[]; pricesUnavailable: boolean }
type Find = { state: "idle" } | { state: "busy" } | { state: "error"; message: string } | { state: "ok"; products: SealedProduct[]; tooMany: boolean; pricesUnavailable: boolean }
const FIRST = 4
const mono: React.CSSProperties = { fontFamily: "var(--font-mono)" }
const muted: React.CSSProperties = { ...mono, fontSize: 12, color: "var(--rpc-text-muted)", lineHeight: 1.5 }
const btn: React.CSSProperties = { ...mono, fontSize: 12, minHeight: 44, padding: "0 14px", borderRadius: 999, border: "1px solid var(--rpc-border)", background: "transparent", color: "var(--rpc-text-secondary)", cursor: "pointer" }
const field: React.CSSProperties = { ...mono, fontSize: 16, minHeight: 44, padding: "0 12px", borderRadius: 8, border: "1px solid var(--rpc-border)", background: "transparent", color: "var(--rpc-text-primary)", minWidth: 0 }
const usd = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const about = (p: SealedProduct) => [SEALED_GAME_LABEL[p.game as SealedGame] ?? p.game, p.set_name, PRODUCT_TYPE_LABEL[p.product_type]].filter(Boolean).join(" · ")

function Art({ p }: { p: SealedProduct }) {
  return (
    <span style={{ width: 56, height: 56, flexShrink: 0, borderRadius: 6, background: "var(--rpc-surface)", display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
      {p.image_url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={p.image_url} alt="" loading="lazy" style={{ maxWidth: "100%", maxHeight: "100%", objectFit: "contain" }} />
      ) : null}
    </span>
  )
}

export default function PhysicalSealed() {
  const [s, setS] = useState<State>({ state: "loading" })
  const [adding, setAdding] = useState(false)
  const [q, setQ] = useState("")
  const [find, setFind] = useState<Find>({ state: "idle" })
  const [busy, setBusy] = useState<string | null>(null)
  const [asking, setAsking] = useState<string | null>(null)
  const [paying, setPaying] = useState<{ id: string; text: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [all, setAll] = useState(false)
  const [file, setFile] = useState<"idle" | "busy" | "failed">("idle")
  const search = useRef(0)

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/physical/sealed", { cache: "no-store" })
      const b = res.ok ? ((await res.json()) as { holdings?: unknown; prices_unavailable?: unknown }) : null
      if (!Array.isArray(b?.holdings)) throw new Error("sealed read failed")
      setS({ state: "ok", list: b.holdings as SealedHolding[], pricesUnavailable: b.prices_unavailable === true })
    } catch {
      setS({ state: "error" })
    }
  }, [])
  useEffect(() => { void load() }, [load])

  /** Save a count (and what was paid, when given). The count is sent whole, so an unanswered save is read back, not guessed. */
  const save = useCallback(async (p: SealedProduct, quantity: number, paidEach?: number | null): Promise<boolean> => {
    setError(null)
    setBusy(p.product_id)
    try {
      const res = await fetch("/api/physical/sealed", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ productId: p.product_id, quantity, ...(paidEach === undefined ? {} : { paidEach }) }) })
      if (!res.ok) {
        setError((await refusal(res, "Couldn't save that. Try again.")).message)
        return false
      }
      const b = (await res.json()) as { quantity?: unknown; paid_each_usd?: unknown }
      if (typeof b?.quantity !== "number") throw new Error("unexpected save body")
      const next: SealedHolding = { product_id: p.product_id, quantity: b.quantity, paid_each_usd: typeof b.paid_each_usd === "number" ? b.paid_each_usd : null, product: p }
      setS((cur) => (cur.state !== "ok" ? cur : { ...cur, list: cur.list.some((h) => h.product_id === p.product_id) ? cur.list.map((h) => (h.product_id === p.product_id ? next : h)) : [next, ...cur.list] }))
      return true
    } catch {
      setError("Couldn't confirm that. The list below is what's saved.")
      await load()
      return false
    } finally {
      setBusy(null)
    }
  }, [load])

  const remove = useCallback(async (id: string) => {
    setAsking(null)
    setError(null)
    setBusy(id)
    try {
      const res = await fetch("/api/physical/sealed", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ productId: id }) })
      if (!res.ok && res.status !== 404) setError("Couldn't remove that. Try again.")
    } catch {
      setError("Couldn't confirm that. The list below is what's saved.")
    }
    await load()
    setBusy(null)
  }, [load])

  const look = useCallback(async () => {
    const mine = ++search.current
    setFind({ state: "busy" })
    try {
      const res = await fetch(`/api/physical/sealed?q=${encodeURIComponent(q.trim())}`, { cache: "no-store" })
      if (!res.ok) {
        const r = await refusal(res, "Search failed. Try again.")
        if (search.current === mine) setFind({ state: "error", message: r.message })
        return
      }
      const b = (await res.json()) as { products?: unknown; too_many?: unknown; prices_unavailable?: unknown }
      if (!Array.isArray(b?.products)) throw new Error("unexpected search body")
      if (search.current === mine) setFind({ state: "ok", products: b.products as SealedProduct[], tooMany: b.too_many === true, pricesUnavailable: b.prices_unavailable === true })
    } catch {
      if (search.current === mine) setFind({ state: "error", message: "Search failed. Check your connection and try again." })
    }
  }, [q])

  const download = useCallback(async () => {
    setFile("busy")
    try {
      await saveCsv("/api/physical/export?what=sealed", "rip-packs-city-sealed-products.csv")
      setFile("idle")
    } catch {
      setFile("failed")
    }
  }, [])

  if (s.state === "loading") return null
  if (s.state === "error") {
    return (
      <p data-testid="sealed-error" style={{ ...muted, color: "var(--rpc-text-secondary)", marginTop: 24 }}>
        Couldn&apos;t load your sealed products just now. <button type="button" onClick={() => void load()} style={{ ...btn, marginLeft: 6 }}>Try again</button>
      </p>
    )
  }

  const t = sealedTotals(s.list)
  const diff = t.both.market - t.both.paid
  const have = (id: string) => s.list.find((h) => h.product_id === id)?.quantity ?? 0
  const price = (p: SealedProduct, off: boolean) => (p.market_usd != null ? usd(p.market_usd) : off ? "Price unavailable" : "No recent price")
  return (
    <section data-testid="sealed" aria-labelledby="sealed-h" style={{ marginTop: 28 }}>
      <h2 id="sealed-h" style={{ ...mono, fontSize: 13, margin: "0 0 4px", color: "var(--rpc-text-primary)", textTransform: "uppercase", letterSpacing: "0.08em" }}>Sealed{t.items > 0 ? ` · ${t.items.toLocaleString("en-US")}` : ""}</h2>
      {s.list.length === 0 ? (
        <p data-testid="sealed-empty" style={{ ...muted, margin: "0 0 10px" }}>Boxes, bundles, tins and packs you&apos;re keeping closed. None listed yet.</p>
      ) : (
        <p data-testid="sealed-total" style={{ ...muted, margin: "0 0 10px" }}>
          {s.pricesUnavailable ? "Prices couldn't be loaded just now." : t.priced === 0 ? "No recent TCGplayer market price for these." : `${usd(t.market)} at TCGplayer market${t.priced < t.items ? ` for ${t.priced} of ${t.items}` : ""}, before any selling fees.`}
          {t.both.items > 0 ? ` You paid ${usd(t.both.paid)}${t.both.items < t.items ? ` for ${t.both.items} of them, now ${usd(t.both.market)}` : ""}: ${Math.abs(diff) < 0.005 ? "even" : `${diff > 0 ? "up" : "down"} ${usd(Math.abs(diff))}`}.` : ""}
        </p>
      )}
      {error ? <p role="alert" data-testid="sealed-save-error" style={{ ...muted, color: "var(--rpc-text-secondary)" }}>{error}</p> : null}

      <ul data-testid="sealed-list" style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {(all ? s.list : s.list.slice(0, FIRST)).map((h) => (
          <li key={h.product_id} style={{ borderTop: "1px solid var(--rpc-border-subtle)", padding: "10px 0" }}>
            <div style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
              <Art p={h.product} />
              <span style={{ minWidth: 0, flex: 1 }}>
                <span style={{ display: "block", fontSize: 13, color: "var(--rpc-text-primary)", overflowWrap: "anywhere" }}>{h.product.name}</span>
                <span style={{ ...muted, display: "block", fontSize: 11 }}>{about(h.product)}</span>
                <span style={{ ...mono, display: "block", fontSize: 12, color: "var(--rpc-text-primary)", marginTop: 2 }}>
                  {price(h.product, s.pricesUnavailable)}{h.product.market_usd != null ? " each" : ""}{h.paid_each_usd != null ? <span style={{ color: "var(--rpc-text-muted)" }}> · paid {usd(h.paid_each_usd)} each</span> : null}
                </span>
                {h.product.tcgplayer_url && h.product.market_usd != null ? <a href={h.product.tcgplayer_url} target="_blank" rel="noopener noreferrer nofollow" aria-label={`${h.product.name} on TCGplayer`} style={{ ...muted, fontSize: 11, display: "inline-block", padding: "6px 0" }}>TCGplayer market ↗</a> : null}
              </span>
            </div>
            <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", marginTop: 6 }}>
              <button type="button" aria-label={`One fewer ${h.product.name}`} disabled={h.quantity <= 1 || busy === h.product_id} onClick={() => void save(h.product, h.quantity - 1)} style={{ ...btn, minWidth: 44, padding: 0, fontSize: 16, opacity: h.quantity <= 1 ? 0.4 : 1 }}>−</button>
              <span data-testid="sealed-qty" style={{ ...mono, fontSize: 13, color: "var(--rpc-text-primary)", minWidth: 20, textAlign: "center" }}>{h.quantity}</span>
              <button type="button" aria-label={`One more ${h.product.name}`} disabled={h.quantity >= 999 || busy === h.product_id} onClick={() => void save(h.product, h.quantity + 1)} style={{ ...btn, minWidth: 44, padding: 0, fontSize: 16 }}>+</button>
              {paying?.id === h.product_id ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    const paid = typedPaid(paying.text)
                    if (paid === undefined) return setError("Type what you paid as dollars, like 49.99.")
                    void save(h.product, h.quantity, paid).then((ok) => { if (ok) setPaying(null) })
                  }}
                  style={{ display: "flex", gap: 6, flex: "1 1 220px", minWidth: 0 }}
                >
                  <input aria-label={`Paid for each ${h.product.name}`} inputMode="decimal" autoComplete="off" placeholder="Paid each, $" value={paying.text} onChange={(e) => setPaying({ id: h.product_id, text: e.target.value })} style={{ ...field, flex: 1, width: "100%" }} />
                  <button type="submit" disabled={busy === h.product_id} style={btn}>Save</button>
                </form>
              ) : <button type="button" onClick={() => { setError(null); setPaying({ id: h.product_id, text: h.paid_each_usd == null ? "" : String(h.paid_each_usd) }) }} style={btn}>{h.paid_each_usd == null ? "Add what you paid" : "Change paid"}</button>}
              {asking === h.product_id ? (
                <>
                  <button type="button" onClick={() => void remove(h.product_id)} style={{ ...btn, borderColor: "var(--rpc-red)", color: "var(--rpc-red-text)" }}>{h.quantity > 1 ? `Yes, remove all ${h.quantity}` : "Yes, remove"}</button>
                  <button type="button" onClick={() => setAsking(null)} style={btn}>Keep</button>
                </>
              ) : <button type="button" aria-label={`Remove ${h.product.name}`} disabled={busy === h.product_id} onClick={() => setAsking(h.product_id)} style={btn}>Remove</button>}
            </div>
          </li>
        ))}
      </ul>
      {s.list.length > FIRST ? <button type="button" aria-expanded={all} onClick={() => setAll((v) => !v)} style={{ ...btn, margin: "4px 0 10px" }}>{all ? "Show fewer" : `Show all ${s.list.length}`}</button> : null}

      {!adding ? (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          <button type="button" onClick={() => setAdding(true)} style={btn}>Add a sealed product</button>
          {s.list.length > 0 ? <button type="button" disabled={file === "busy"} onClick={() => void download()} style={btn}>{file === "busy" ? "Making the file…" : "Download my sealed list"}</button> : null}
          {file === "failed" ? <p role="alert" data-testid="sealed-file-error" style={{ ...muted, color: "var(--rpc-text-secondary)", flexBasis: "100%", margin: 0 }}>Couldn&apos;t make the file. Try again.</p> : null}
        </div>
      ) : (
        <div style={{ border: "1px solid var(--rpc-border-subtle)", borderRadius: 12, padding: 12, marginTop: 8, background: "var(--rpc-surface)" }}>
          <form onSubmit={(e) => { e.preventDefault(); if (q.trim()) void look() }} style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <input type="search" aria-label="Find a sealed product" placeholder="e.g. black bolt booster" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" style={{ ...field, flex: "1 1 180px" }} />
            <button type="submit" disabled={find.state === "busy" || !q.trim()} style={btn}>{find.state === "busy" ? "Looking…" : "Search"}</button>
            <button type="button" onClick={() => { search.current++; setAdding(false); setFind({ state: "idle" }); setQ("") }} style={btn}>Done</button>
          </form>
          {find.state === "error" ? <p data-testid="sealed-find-error" style={{ ...muted, color: "var(--rpc-text-secondary)", margin: "8px 0 0" }}>{find.message}</p> : null}
          {find.state === "ok" && find.products.length === 0 ? <p data-testid="sealed-find-none" style={{ ...muted, margin: "8px 0 0" }}>Nothing matches every word. Try fewer.</p> : null}
          {find.state === "ok" && find.products.length > 0 ? (
            <>
              <ul data-testid="sealed-found" style={{ listStyle: "none", margin: "8px 0 0", padding: 0, maxHeight: 420, overflowY: "auto" }}>
                {find.products.map((p) => (
                  <li key={p.product_id} style={{ display: "flex", gap: 10, alignItems: "center", borderTop: "1px solid var(--rpc-border-subtle)", padding: "8px 0" }}>
                    <Art p={p} />
                    <span style={{ minWidth: 0, flex: 1 }}>
                      <span style={{ display: "block", fontSize: 13, color: "var(--rpc-text-primary)", overflowWrap: "anywhere" }}>{p.name}</span>
                      <span style={{ ...muted, display: "block", fontSize: 11 }}>{about(p)}</span>
                      <span style={{ ...muted, display: "block", fontSize: 11 }}>{price(p, find.pricesUnavailable)}{have(p.product_id) > 0 ? ` · you have ${have(p.product_id)}` : ""}</span>
                    </span>
                    <button type="button" aria-label={`Add ${p.name}`} disabled={busy === p.product_id || have(p.product_id) >= 999} onClick={() => void save(p, have(p.product_id) + 1)} style={{ ...btn, flexShrink: 0 }}>{busy === p.product_id ? "…" : have(p.product_id) > 0 ? "Add one" : "Add"}</button>
                  </li>
                ))}
              </ul>
              {find.tooMany ? <p style={{ ...muted, margin: "8px 0 0" }}>Showing the newest {find.products.length}. Add a word to narrow it.</p> : null}
            </>
          ) : null}
        </div>
      )}
      {t.priced > 0 || (find.state === "ok" && find.products.length > 0) ? <p style={{ ...muted, fontSize: 11, margin: "10px 0 0" }}>{TCGPLAYER_CREDIT}</p> : null}
    </section>
  )
}
