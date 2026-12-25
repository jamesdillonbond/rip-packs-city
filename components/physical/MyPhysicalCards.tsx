"use client"

// The signed-in user's physical cards (2026-12-22): raw claims from the scanner + PSA slabs added by cert number.
// Three states, never two: the read failed (say so) · read ok and empty (say how to add) · read ok with cards.
// A price is TCGplayer's market price for the card in general — never a value for this copy, never $0 for "unknown".

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import CertDispute from "@/components/physical/CertDispute"
import { announceClaimsChanged } from "@/lib/physical/claims-changed"
import { TCGPLAYER_CREDIT } from "@/lib/physical/price-credit"
import { refusal } from "@/lib/physical/refusal"

/** Raw cards listed before "Show all": a big import must not bury what sits below the list. */
const FIRST_RAW = 12

type Claim = {
  id: string
  kind: "raw" | "graded"
  quantity: number
  /** Which printing this copy is; null = not said. printings = what TCGplayer lists for the card. */
  printing?: string | null
  printings?: string[]
  added_via: string
  created_at: string
  card: { game: string; name: string; set_name: string; card_number: string | null; rarity: string | null; image_url: string | null; tcgplayer_url: string | null } | null
  slab: { grader: string | null; cert_number: string | null; grade: string | null; verified: boolean; subject: string | null; year: string | null; set_name: string | null; card_number: string | null } | null
  market_usd: number | null
  priced_on: string | null
}
type List =
  | { state: "loading" }
  | { state: "error"; message: string }
  | { state: "ok"; claims: Claim[]; complete: boolean; total: number | null; pricesUnavailable: boolean }

const mono: React.CSSProperties = { fontFamily: "var(--font-mono)" }
const muted: React.CSSProperties = { ...mono, fontSize: 12, color: "var(--rpc-text-muted)" }
const usd = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const btn = (primary = false): React.CSSProperties => ({
  ...mono, fontSize: 13, minHeight: 44, padding: "0 16px", borderRadius: 999, cursor: "pointer",
  border: `1px solid ${primary ? "var(--rpc-red)" : "var(--rpc-border)"}`,
  background: primary ? "var(--rpc-red-fill)" : "transparent",
  // brand-exception: white label on the red fill — theme-independent
  color: primary ? "#fff" : "var(--rpc-text-secondary)",
})

const errorCopy = async (res: Response, fallback: string): Promise<string> => (await refusal(res, fallback)).message

export default function MyPhysicalCards() {
  const [list, setList] = useState<List>({ state: "loading" })
  const [cert, setCert] = useState("")
  const [certState, setCertState] = useState<{ state: "idle" | "busy" } | { state: "error" | "done"; message: string; dispute?: string }>({ state: "idle" })
  const [allRaw, setAllRaw] = useState(false)
  const [removeError, setRemoveError] = useState<string | null>(null)
  const [file, setFile] = useState<"idle" | "busy" | "failed">("idle")

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/physical/claims", { cache: "no-store" })
      if (!res.ok) {
        setList({ state: "error", message: await errorCopy(res, "Couldn't load your cards. Try again.") })
        return
      }
      const b = (await res.json()) as { claims?: unknown; complete?: unknown; total?: unknown; prices_unavailable?: unknown }
      if (!Array.isArray(b?.claims)) throw new Error("unexpected claims body")
      setList({ state: "ok", claims: b.claims as Claim[], complete: b.complete === true, total: typeof b.total === "number" ? b.total : null, pricesUnavailable: b.prices_unavailable === true })
    } catch {
      setList({ state: "error", message: "Couldn't load your cards — check your connection and try again." })
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const addSlab = useCallback(async () => {
    setCertState({ state: "busy" })
    try {
      const res = await fetch("/api/physical/claims", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "graded", grader: "psa", certNumber: cert }) })
      if (!res.ok) {
        const r = await refusal(res, "Couldn't add that slab. Try again.")
        setCertState({ state: "error", message: r.message, dispute: r.disputable ? cert : undefined })
        return
      }
      const b = (await res.json()) as { slab?: { grade?: unknown; subject?: unknown } }
      if (!b?.slab || typeof b.slab.grade !== "string") throw new Error("unexpected slab body")
      setCertState({ state: "done", message: `PSA confirms ${typeof b.slab.subject === "string" ? b.slab.subject : "the card"}, ${b.slab.grade}. Added.` })
      setCert("")
      void load()
    } catch {
      setCertState({ state: "error", message: "Couldn't add that slab — check your connection and try again." })
    }
  }, [cert, load])

  const remove = useCallback(async (id: string) => {
    setRemoveError(null)
    try {
      const res = await fetch("/api/physical/claims", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) })
      if (!res.ok) {
        setRemoveError(await errorCopy(res, "Couldn't remove that card."))
        return
      }
      void load()
      announceClaimsChanged()
    } catch {
      setRemoveError("Couldn't remove that card — check your connection.")
    }
  }, [load])

  const patch = useCallback(async (id: string, change: { quantity: number } | { printing: string }, failed: string) => {
    setRemoveError(null)
    try {
      const res = await fetch("/api/physical/claims", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, ...change }) })
      if (!res.ok) {
        setRemoveError(await errorCopy(res, `${failed}.`))
        return
      }
      void load()
      announceClaimsChanged()
    } catch {
      setRemoveError(`${failed} — check your connection.`)
    }
  }, [load])
  const setQuantity = useCallback((id: string, quantity: number) => patch(id, { quantity }, "Couldn't change the count"), [patch])
  const setPrinting = useCallback((id: string, printing: string) => patch(id, { printing }, "Couldn't change the printing"), [patch])

  const download = useCallback(async () => {
    setFile("busy")
    try {
      const res = await fetch("/api/physical/export", { cache: "no-store" })
      // A sign-in page also answers 200: only a CSV is the file.
      if (!res.ok || !(res.headers.get("content-type") ?? "").startsWith("text/csv")) throw new Error(`export ${res.status}`)
      const url = URL.createObjectURL(await res.blob())
      const a = document.createElement("a")
      a.href = url
      a.download = "rip-packs-city-physical-cards.csv"
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
      setFile("idle")
    } catch {
      setFile("failed")
    }
  }, [])

  const raw = list.state === "ok" ? list.claims.filter((c) => c.kind === "raw") : []
  const slabs = list.state === "ok" ? list.claims.filter((c) => c.kind === "graded") : []
  const rawCount = raw.reduce((n, c) => n + c.quantity, 0)
  const priced = raw.filter((c) => c.market_usd != null)
  const pricedTotal = priced.reduce((n, c) => n + (c.market_usd as number) * c.quantity, 0)

  return (
    <div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginBottom: 18 }}>
        <Link href="/cards/scan" style={{ ...btn(true), display: "inline-flex", alignItems: "center", textDecoration: "none" }}>Scan or search a card</Link>
        <Link href="/cards/import" style={{ ...btn(), display: "inline-flex", alignItems: "center", textDecoration: "none" }}>Import from another app</Link>
        {list.state === "ok" && list.claims.length > 0 ? <button type="button" onClick={() => void download()} disabled={file === "busy"} style={btn()}>{file === "busy" ? "Making the file…" : "Download my list"}</button> : null}
      </div>

      <section style={{ border: "1px solid var(--rpc-border-subtle)", borderRadius: 12, padding: 14, marginBottom: 22, background: "var(--rpc-surface)" }}>
        <h2 style={{ ...mono, fontSize: 13, margin: "0 0 8px", color: "var(--rpc-text-primary)", textTransform: "uppercase", letterSpacing: "0.08em" }}>Add a PSA slab</h2>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (cert.trim()) void addSlab()
          }}
          style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}
        >
          <label htmlFor="psa-cert" style={muted}>Cert number</label>
          <input id="psa-cert" inputMode="numeric" autoComplete="off" value={cert} onChange={(e) => setCert(e.target.value)} placeholder="e.g. 84704893" style={{ ...mono, fontSize: 16, minHeight: 44, padding: "0 12px", borderRadius: 8, border: "1px solid var(--rpc-border)", background: "transparent", color: "var(--rpc-text-primary)", flex: "1 1 160px" }} />
          <button type="submit" disabled={certState.state === "busy" || !cert.trim()} style={{ ...btn(), opacity: certState.state === "busy" || !cert.trim() ? 0.5 : 1 }}>{certState.state === "busy" ? "Checking with PSA…" : "Check and add"}</button>
        </form>
        {certState.state === "error" || certState.state === "done" ? (
          <p data-testid={certState.state === "error" ? "slab-error" : "slab-done"} style={{ ...muted, color: "var(--rpc-text-secondary)", marginTop: 8 }}>{certState.message}</p>
        ) : null}
        {certState.state === "error" && certState.dispute ? <CertDispute key={certState.dispute} cert={certState.dispute} /> : null}
      </section>

      {file === "failed" ? <p data-testid="export-error" role="alert" style={{ ...muted, color: "var(--rpc-text-secondary)" }}>Couldn&apos;t make the file. Try again.</p> : null}
      {removeError ? <p data-testid="remove-error" style={{ ...muted, color: "var(--rpc-text-secondary)" }}>{removeError}</p> : null}
      {list.state === "loading" ? <p data-testid="cards-loading" style={muted}>Loading your cards…</p> : null}
      {list.state === "error" ? <p data-testid="cards-error" style={{ ...muted, color: "var(--rpc-text-secondary)" }}>{list.message}</p> : null}
      {list.state === "ok" && list.claims.length === 0 ? (
        <p data-testid="cards-empty" style={muted}>No physical cards yet. Scan one, import a list from another app, or add a PSA slab by its cert number above.</p>
      ) : null}

      {slabs.length > 0 ? (
        <section style={{ marginBottom: 22 }}>
          <h2 style={{ ...mono, fontSize: 13, margin: "0 0 8px", color: "var(--rpc-text-primary)", textTransform: "uppercase", letterSpacing: "0.08em" }}>Slabs · {slabs.length}</h2>
          <ul data-testid="cards-slabs" style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 8 }}>
            {slabs.map((c) => (
              <li key={c.id} style={{ border: "1px solid var(--rpc-border-subtle)", borderRadius: 10, padding: 12, display: "flex", gap: 10, alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>
                <span>
                  <span style={{ display: "block", color: "var(--rpc-text-primary)", fontSize: 14 }}>{[c.slab?.year, c.slab?.subject].filter(Boolean).join(" ") || "PSA slab"}</span>
                  <span style={{ ...muted, display: "block" }}>{[c.slab?.set_name, c.slab?.card_number ? `#${c.slab.card_number}` : null].filter(Boolean).join(" · ")}</span>
                  <span style={{ ...mono, fontSize: 12, display: "block", color: "var(--rpc-text-secondary)", marginTop: 2 }}>
                    PSA {c.slab?.grade} · cert {c.slab?.cert_number}
                    {c.slab?.verified ? <span style={{ color: "var(--rpc-red-text)" }}> · PSA-verified card and grade</span> : <span> · not verified</span>}
                  </span>
                </span>
                <span style={{ display: "flex", gap: 8 }}>
                  {c.slab?.cert_number ? <a href={`https://www.psacard.com/cert/${c.slab.cert_number}`} target="_blank" rel="noopener noreferrer" style={{ ...muted, color: "var(--rpc-red-text)" }}>PSA record</a> : null}
                  <button type="button" onClick={() => void remove(c.id)} style={{ ...btn(), minHeight: 36, fontSize: 12 }}>Remove</button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {raw.length > 0 ? (
        <section>
          <h2 style={{ ...mono, fontSize: 13, margin: "0 0 4px", color: "var(--rpc-text-primary)", textTransform: "uppercase", letterSpacing: "0.08em" }}>In my collection · {rawCount}</h2>
          <p style={{ ...muted, margin: "0 0 10px" }}>
            {list.state === "ok" && list.pricesUnavailable
              ? "Prices couldn't be loaded just now."
              : priced.length > 0
                ? `${usd(pricedTotal)} at TCGplayer market for ${raw.length === 1 ? "this card" : priced.length === raw.length ? "all cards" : `${priced.length} of ${raw.length} cards`}${list.state === "ok" && !list.complete ? " shown here" : ""} — the card in general, not your copy's condition.`
                : "No TCGplayer market price for these cards yet."}
          </p>
          <ul data-testid="cards-raw" style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(130px, 1fr))", gap: 10 }}>
            {(allRaw ? raw : raw.slice(0, FIRST_RAW)).map((c) => (
              <li key={c.id} style={{ border: "1px solid var(--rpc-border-subtle)", borderRadius: 10, padding: 8, background: "var(--rpc-surface)" }}>
                <span style={{ display: "flex", justifyContent: "center", background: "var(--rpc-black)", borderRadius: 6, aspectRatio: "5 / 7", overflow: "hidden", marginBottom: 6 }}>
                  {c.card?.image_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={c.card.image_url} alt="" loading="lazy" style={{ width: "100%", objectFit: "contain" }} />
                  ) : null}
                </span>
                <span style={{ display: "block", color: "var(--rpc-text-primary)", fontSize: 13, lineHeight: 1.25 }}>{c.card?.name ?? "Card"}</span>
                <span style={{ ...muted, fontSize: 11, display: "block" }}>{c.card?.set_name}{c.card?.card_number ? ` · ${c.card.card_number}` : ""}</span>
                <span style={{ ...mono, fontSize: 13, display: "block", marginTop: 4, color: "var(--rpc-text-primary)" }}>{c.market_usd != null ? usd(c.market_usd) : "—"}</span>
                <span style={{ ...muted, fontSize: 10, display: "block" }}>{c.market_usd != null ? (c.card?.tcgplayer_url ? <a href={c.card.tcgplayer_url} target="_blank" rel="noopener noreferrer nofollow" aria-label={`${c.card.name} on TCGplayer`} style={{ color: "inherit", display: "inline-block", padding: "6px 0" }}>TCGplayer market ↗</a> : "TCGplayer market") : list.state === "ok" && list.pricesUnavailable ? "Price unavailable" : "No market price"}</span>
                {(c.printings?.length ?? 0) > 1 ? (
                  <label style={{ ...muted, fontSize: 10, display: "block", marginTop: 6 }}>
                    Printing
                    <select aria-label={`Printing of ${c.card?.name ?? "card"}`} value={c.printing ?? ""} onChange={(e) => e.target.value && void setPrinting(c.id, e.target.value)} style={{ ...mono, display: "block", width: "100%", minHeight: 36, marginTop: 2, fontSize: 12, borderRadius: 6, border: "1px solid var(--rpc-border)", background: "var(--rpc-surface)", color: "var(--rpc-text-primary)" }}>
                      {c.printing == null ? <option value="">Not said (lowest price shown)</option> : null}
                      {c.printings!.map((p) => <option key={p} value={p}>{p}</option>)}
                    </select>
                  </label>
                ) : c.printing ? <span style={{ ...muted, fontSize: 10, display: "block" }}>{c.printing}</span> : null}
                <span style={{ display: "flex", gap: 6, alignItems: "center", marginTop: 6, flexWrap: "wrap" }}>
                  <button type="button" aria-label={`One fewer ${c.card?.name ?? "card"}`} disabled={c.quantity <= 1} onClick={() => void setQuantity(c.id, c.quantity - 1)} style={{ ...btn(), minHeight: 44, minWidth: 44, padding: 0, fontSize: 16, opacity: c.quantity <= 1 ? 0.4 : 1 }}>−</button>
                  <span data-testid="raw-qty" style={{ ...mono, fontSize: 12, color: "var(--rpc-text-primary)" }}>{c.quantity}</span>
                  <button type="button" aria-label={`One more ${c.card?.name ?? "card"}`} disabled={c.quantity >= 999} onClick={() => void setQuantity(c.id, c.quantity + 1)} style={{ ...btn(), minHeight: 44, minWidth: 44, padding: 0, fontSize: 16 }}>+</button>
                  <button type="button" onClick={() => void remove(c.id)} style={{ ...btn(), minHeight: 44, fontSize: 11, padding: "0 12px" }}>Remove</button>
                </span>
              </li>
            ))}
          </ul>
          {raw.length > FIRST_RAW ? <button type="button" aria-expanded={allRaw} onClick={() => setAllRaw((v) => !v)} style={{ ...btn(), marginTop: 10 }}>{allRaw ? "Show fewer" : `Show all ${raw.length}`}</button> : null}
        </section>
      ) : null}
      {list.state === "ok" && !list.complete ? <p style={{ ...muted, marginTop: 10 }}>Showing your newest {list.claims.length}{list.total != null ? ` of ${list.total}` : ""}.</p> : null}
      {raw.length > 0 ? <p style={{ ...muted, fontSize: 11, marginTop: 18 }}>{TCGPLAYER_CREDIT}</p> : null}
    </div>
  )
}
