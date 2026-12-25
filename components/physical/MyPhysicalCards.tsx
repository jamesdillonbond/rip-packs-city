"use client"

// The signed-in user's physical cards (2026-12-22): raw claims from the scanner + PSA slabs added by cert number.
// Three states, never two: the read failed (say so) · read ok and empty (say how to add) · read ok with cards.
// A price is TCGplayer's market price for the card in general — never a value for this copy, never $0 for "unknown".

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import CertDispute from "@/components/physical/CertDispute"
import CardListTools from "@/components/physical/CardListTools"
import { EVERYTHING, merge, viewOf, withPrinting, type Claim, type View } from "@/lib/physical/claim-list"
import { announceClaimsChanged } from "@/lib/physical/claims-changed"
import { TCGPLAYER_CREDIT } from "@/lib/physical/price-credit"
import { refusal } from "@/lib/physical/refusal"

/** Raw cards listed before "Show more": a big import must not bury what sits below the list. */
const FIRST_RAW = 12
const FIRST_SLABS = 6
const MORE = 60
/** 5,000 cards at 500 a page, and two spare for cards that moved while loading. */
const MOST_PAGES = 12

type List =
  | { state: "loading" }
  | { state: "error"; message: string }
  /** rest: the first page is here. loading = the others are on their way; failed = they did not all come. */
  | { state: "ok"; claims: Claim[]; rest: "loading" | "failed" | "done"; total: number | null; pricesUnavailable: boolean }

const mono: React.CSSProperties = { fontFamily: "var(--font-mono)" }
const muted: React.CSSProperties = { ...mono, fontSize: 12, color: "var(--rpc-text-muted)" }
const usd = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const num = (n: number) => n.toLocaleString("en-US")
const btn = (primary = false): React.CSSProperties => ({
  ...mono, fontSize: 13, minHeight: 44, padding: "0 16px", borderRadius: 999, cursor: "pointer",
  border: `1px solid ${primary ? "var(--rpc-red)" : "var(--rpc-border)"}`,
  background: primary ? "var(--rpc-red-fill)" : "transparent",
  // brand-exception: white label on the red fill — theme-independent
  color: primary ? "#fff" : "var(--rpc-text-secondary)",
})

const errorCopy = async (res: Response, fallback: string): Promise<string> => (await refusal(res, fallback)).message

type Page = { claims: Claim[]; complete: boolean; total: number | null; pricesUnavailable: boolean }
/** One page, or the words to show instead. */
async function readPage(offset: number): Promise<Page | string> {
  try {
    const res = await fetch(`/api/physical/claims${offset ? `?offset=${offset}` : ""}`, { cache: "no-store" })
    if (!res.ok) return await errorCopy(res, "Couldn't load your cards. Try again.")
    const b = (await res.json()) as { claims?: unknown; complete?: unknown; total?: unknown; prices_unavailable?: unknown }
    if (!Array.isArray(b?.claims)) throw new Error("unexpected claims body")
    return { claims: b.claims as Claim[], complete: b.complete === true, total: typeof b.total === "number" ? b.total : null, pricesUnavailable: b.prices_unavailable === true }
  } catch {
    return "Couldn't load your cards — check your connection and try again."
  }
}

export default function MyPhysicalCards() {
  const [list, setListState] = useState<List>({ state: "loading" })
  // The list as it is now, for the loader: it runs across many renders while cards are being changed.
  const now = useRef<List>(list)
  const setList = useCallback((next: List | ((l: List) => List)) => {
    now.current = typeof next === "function" ? next(now.current) : next
    setListState(now.current)
  }, [])
  const run = useRef(0)
  const [cert, setCert] = useState("")
  const [certState, setCertState] = useState<{ state: "idle" | "busy" } | { state: "error" | "done"; message: string; dispute?: string }>({ state: "idle" })
  const [view, setView] = useState<View>(EVERYTHING)
  const [shown, setShown] = useState(FIRST_RAW)
  const [allSlabs, setAllSlabs] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [removing, setRemoving] = useState<string | null>(null)
  const [removeError, setRemoveError] = useState<string | null>(null)
  const [file, setFile] = useState<"idle" | "busy" | "failed">("idle")

  /** Every page after the first. The next page starts where the list now ends, so removing a card meanwhile skips none. */
  const loadRest = useCallback(async (mine: number) => {
    setList((l) => (l.state === "ok" ? { ...l, rest: "loading" } : l))
    for (let i = 0; i < MOST_PAGES; i++) {
      const l = now.current
      if (run.current !== mine || l.state !== "ok") return
      const page = await readPage(l.claims.length)
      if (run.current !== mine) return
      if (typeof page === "string") break
      let grew = false
      setList((cur) => {
        if (cur.state !== "ok") return cur
        const claims = merge(cur.claims, page.claims)
        grew = claims.length > cur.claims.length
        const total = page.total ?? cur.total
        return { ...cur, claims, total, pricesUnavailable: cur.pricesUnavailable || page.pricesUnavailable, rest: page.complete && (total == null || claims.length >= total) ? "done" : "loading" }
      })
      const after = now.current
      if (after.state === "ok" && after.rest === "done") return
      if (!grew) break
    }
    setList((l) => (l.state === "ok" ? { ...l, rest: "failed" } : l))
  }, [setList])

  const load = useCallback(async () => {
    const mine = ++run.current
    const page = await readPage(0)
    if (run.current !== mine) return
    if (typeof page === "string") {
      setList({ state: "error", message: page })
      return
    }
    setList({ state: "ok", claims: page.claims, rest: page.complete ? "done" : "loading", total: page.total, pricesUnavailable: page.pricesUnavailable })
    if (!page.complete) await loadRest(mine)
  }, [loadRest, setList])

  useEffect(() => {
    const current = run
    void load()
    return () => {
      current.current++
    }
  }, [load])

  // "Remove" asks once more, then forgets it was asked.
  useEffect(() => {
    if (!removing) return
    const t = setTimeout(() => setRemoving(null), 5000)
    return () => clearTimeout(t)
  }, [removing])

  const change = useCallback((v: Partial<View>) => {
    setView((cur) => ({ ...cur, ...v }))
    setShown(FIRST_RAW)
    setAllSlabs(false)
  }, [])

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

  // The list changes only after the server says the change landed; nothing else on it is read again.
  const remove = useCallback(async (id: string) => {
    setRemoveError(null)
    setRemoving(null)
    setBusy(id)
    try {
      const res = await fetch("/api/physical/claims", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) })
      if (!res.ok) {
        setRemoveError(await errorCopy(res, "Couldn't remove that card."))
        return
      }
      setList((l) => (l.state === "ok" ? { ...l, claims: l.claims.filter((c) => c.id !== id), total: l.total == null ? null : l.total - 1 } : l))
      announceClaimsChanged()
    } catch {
      setRemoveError("Couldn't remove that card — check your connection.")
    } finally {
      setBusy(null)
    }
  }, [setList])

  const patch = useCallback(async (id: string, change: { quantity: number } | { printing: string }, failed: string) => {
    setRemoveError(null)
    setBusy(id)
    try {
      const res = await fetch("/api/physical/claims", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, ...change }) })
      if (!res.ok) {
        setRemoveError(await errorCopy(res, `${failed}.`))
        return
      }
      setList((l) => (l.state === "ok" ? { ...l, claims: l.claims.map((c) => (c.id !== id ? c : "quantity" in change ? { ...c, quantity: change.quantity } : withPrinting(c, change.printing))) } : l))
      announceClaimsChanged()
    } catch {
      setRemoveError(`${failed} — check your connection.`)
    } finally {
      setBusy(null)
    }
  }, [setList])
  const setQuantity = useCallback((id: string, quantity: number) => patch(id, { quantity }, "Couldn't change the count"), [patch])
  const setPrinting = useCallback((id: string, printing: string) => patch(id, { printing }, "Couldn't change the printing"), [patch])
  const removeButton = (c: Claim, style: React.CSSProperties) =>
    removing === c.id ? (
      <button type="button" disabled={busy === c.id} onClick={() => void remove(c.id)} style={{ ...style, borderColor: "var(--rpc-red)", color: "var(--rpc-red-text)" }}>{c.quantity > 1 ? `Yes, remove all ${c.quantity}` : "Yes, remove"}</button>
    ) : (
      <button type="button" disabled={busy === c.id} onClick={() => setRemoving(c.id)} style={style}>{busy === c.id ? "…" : "Remove"}</button>
    )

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

  const claims = useMemo(() => (list.state === "ok" ? list.claims : []), [list])
  const raw = useMemo(() => claims.filter((c) => c.kind === "raw"), [claims])
  const found = useMemo(() => viewOf(claims, view), [claims, view])
  const foundRaw = found.filter((c) => c.kind === "raw")
  const slabs = found.filter((c) => c.kind === "graded")
  const complete = list.state === "ok" && list.rest === "done"
  const rawCount = raw.reduce((n, c) => n + c.quantity, 0)
  const priced = raw.filter((c) => c.market_usd != null)
  const pricedTotal = priced.reduce((n, c) => n + (c.market_usd as number) * c.quantity, 0)
  const toolsShown = claims.length > FIRST_RAW

  return (
    <div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginBottom: 18 }}>
        <Link href="/cards/scan" style={{ ...btn(true), display: "inline-flex", alignItems: "center", textDecoration: "none" }}>Scan or search a card</Link>
        <Link href="/cards/import" style={{ ...btn(), display: "inline-flex", alignItems: "center", textDecoration: "none" }}>Import from another app</Link>
        {list.state === "ok" && claims.length > 0 ? <button type="button" onClick={() => void download()} disabled={file === "busy"} style={btn()}>{file === "busy" ? "Making the file…" : "Download my list"}</button> : null}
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
      {list.state === "ok" && claims.length === 0 && complete ? (
        <p data-testid="cards-empty" style={muted}>No physical cards yet. Scan one, import a list from another app, or add a PSA slab by its cert number above.</p>
      ) : null}

      {toolsShown ? <CardListTools claims={claims} found={found} view={view} complete={complete} onChange={change} /> : null}
      {toolsShown && found.length === 0 ? (
        <p data-testid="cards-none-match" style={{ ...muted, marginBottom: 18 }}>
          {complete ? "None of your cards match." : list.state === "ok" && list.rest === "failed" ? "None of the cards loaded so far match, and the rest didn't load." : "None yet. Still loading the rest of your cards…"}
        </p>
      ) : null}

      {slabs.length > 0 ? (
        <section style={{ marginBottom: 22 }}>
          <h2 style={{ ...mono, fontSize: 13, margin: "0 0 8px", color: "var(--rpc-text-primary)", textTransform: "uppercase", letterSpacing: "0.08em" }}>Slabs · {slabs.length}</h2>
          <ul data-testid="cards-slabs" style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 8 }}>
            {(allSlabs ? slabs : slabs.slice(0, FIRST_SLABS)).map((c) => (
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
                  {removeButton(c, { ...btn(), minHeight: 44, fontSize: 12 })}
                </span>
              </li>
            ))}
          </ul>
          {slabs.length > FIRST_SLABS ? <button type="button" aria-expanded={allSlabs} onClick={() => setAllSlabs((v) => !v)} style={{ ...btn(), marginTop: 10 }}>{allSlabs ? "Show fewer slabs" : `Show all ${slabs.length} slabs`}</button> : null}
        </section>
      ) : null}

      {raw.length > 0 && (foundRaw.length > 0 || !toolsShown) ? (
        <section>
          <h2 style={{ ...mono, fontSize: 13, margin: "0 0 4px", color: "var(--rpc-text-primary)", textTransform: "uppercase", letterSpacing: "0.08em" }}>In my collection · {num(rawCount)}</h2>
          <p style={{ ...muted, margin: "0 0 10px" }}>
            {list.state === "ok" && list.pricesUnavailable
              ? "Prices couldn't be loaded just now."
              : priced.length > 0
                ? `${usd(pricedTotal)} at TCGplayer market for ${raw.length === 1 ? "this card" : priced.length === raw.length ? "all cards" : `${num(priced.length)} of ${num(raw.length)} cards`}${complete ? "" : " loaded so far"} — the card in general, not your copy's condition.`
                : "No TCGplayer market price for these cards yet."}
          </p>
          <ul data-testid="cards-raw" style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(130px, 1fr))", gap: 10 }}>
            {foundRaw.slice(0, shown).map((c) => (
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
                    <select aria-label={`Printing of ${c.card?.name ?? "card"}`} value={c.printing ?? ""} disabled={busy === c.id} onChange={(e) => e.target.value && void setPrinting(c.id, e.target.value)} style={{ ...mono, display: "block", width: "100%", minHeight: 36, marginTop: 2, fontSize: 12, borderRadius: 6, border: "1px solid var(--rpc-border)", background: "var(--rpc-surface)", color: "var(--rpc-text-primary)" }}>
                      {c.printing == null ? <option value="">Not said (lowest price shown)</option> : null}
                      {c.printings!.map((p) => <option key={p} value={p}>{p}</option>)}
                    </select>
                  </label>
                ) : c.printing ? <span style={{ ...muted, fontSize: 10, display: "block" }}>{c.printing}</span> : null}
                <span style={{ display: "flex", gap: 6, alignItems: "center", marginTop: 6, flexWrap: "wrap" }}>
                  <button type="button" aria-label={`One fewer ${c.card?.name ?? "card"}`} disabled={c.quantity <= 1 || busy === c.id} onClick={() => void setQuantity(c.id, c.quantity - 1)} style={{ ...btn(), minHeight: 44, minWidth: 44, padding: 0, fontSize: 16, opacity: c.quantity <= 1 ? 0.4 : 1 }}>−</button>
                  <span data-testid="raw-qty" style={{ ...mono, fontSize: 12, color: "var(--rpc-text-primary)" }}>{c.quantity}</span>
                  <button type="button" aria-label={`One more ${c.card?.name ?? "card"}`} disabled={c.quantity >= 999 || busy === c.id} onClick={() => void setQuantity(c.id, c.quantity + 1)} style={{ ...btn(), minHeight: 44, minWidth: 44, padding: 0, fontSize: 16 }}>+</button>
                  {removeButton(c, { ...btn(), minHeight: 44, fontSize: 11, padding: "0 12px" })}
                </span>
              </li>
            ))}
          </ul>
          {foundRaw.length > FIRST_RAW ? (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 10 }}>
              {foundRaw.length > shown ? <button type="button" onClick={() => setShown((n) => n + MORE)} style={btn()}>{foundRaw.length - shown > MORE ? `Show ${MORE} more of ${num(foundRaw.length)}` : `Show all ${num(foundRaw.length)}`}</button> : null}
              {shown > FIRST_RAW ? <button type="button" onClick={() => setShown(FIRST_RAW)} style={btn()}>Show fewer</button> : null}
            </div>
          ) : null}
        </section>
      ) : null}
      {list.state === "ok" && list.rest === "loading" ? <p role="status" style={{ ...muted, marginTop: 10 }}>Loading the rest of your cards… {num(claims.length)}{list.total != null ? ` of ${num(list.total)}` : ""} so far.</p> : null}
      {list.state === "ok" && list.rest === "failed" ? (
        <p data-testid="cards-rest-failed" style={{ ...muted, color: "var(--rpc-text-secondary)", marginTop: 10 }}>
          Your newest {num(claims.length)}{list.total != null ? ` of ${num(list.total)}` : ""} loaded. The rest didn&apos;t.{" "}
          <button type="button" onClick={() => void loadRest(run.current)} style={{ ...btn(), marginLeft: 6 }}>Load the rest</button>
        </p>
      ) : null}
      {raw.length > 0 ? <p style={{ ...muted, fontSize: 11, marginTop: 18 }}>{TCGPLAYER_CREDIT}</p> : null}
    </div>
  )
}
