"use client"

// components/alerts/MflListingAlerts.tsx
//
// MFL price alerts (2026-12-24). On the MFL Market the form opens on a tap (no request until then) and lists the
// reader's alerts; on /alerts the section shows only to someone who has one. Talks to /api/alerts/mfl-listing.
// Signed out, the proxy answers that route with a redirect to /login: the form then offers the sign-in.

import Link from "next/link"
import { useCallback, useEffect, useState } from "react"
import { relTimeShort } from "@/lib/pack-dist-format"
import { MFL_POSITIONS, describeListingCriteria, type MflListingCriteria } from "@/lib/alerts/mfl-listing"

interface ListingAlert extends MflListingCriteria {
  id: string
  active: boolean
  last_fired_at: string | null
  last_fired_count: number | null
  open_now: number
}
type State = { kind: "loading" } | { kind: "signed-out" } | { kind: "failed" } | { kind: "ok"; alerts: ListingAlert[]; channels: number | null }

const muted: React.CSSProperties = { fontSize: 13, color: "var(--rpc-text-secondary)", lineHeight: 1.5 }
const field: React.CSSProperties = { minHeight: 36, padding: "6px 10px", background: "var(--rpc-surface)", border: "1px solid var(--rpc-border)", borderRadius: 6, color: "var(--rpc-text-primary)" }
const linkButton: React.CSSProperties = { textDecoration: "underline", background: "none", border: "none", color: "inherit", cursor: "pointer", padding: 0, font: "inherit" }

/** Exported for tests. */
export function listingAlertStatus(a: Pick<ListingAlert, "active" | "open_now" | "last_fired_at" | "last_fired_count">): string {
  const open = a.open_now === 0 ? "none listed now" : `${a.open_now.toLocaleString("en-US")} listed now`
  if (!a.active) return `Paused · ${open}`
  return `On · ${open}${a.last_fired_at ? ` · last alert ${relTimeShort(a.last_fired_at)}${a.last_fired_count ? ` (${a.last_fired_count})` : ""}` : ""}`
}

const EMPTY = { position: "", min_overall: "", max_overall: "", max_age: "", max_price: "" }

export default function MflListingAlerts({ page }: { page: "market" | "alerts" }) {
  const [open, setOpen] = useState(page === "alerts")
  const [state, setState] = useState<State>({ kind: "loading" })
  const [reload, setReload] = useState(0)
  const [form, setForm] = useState(EMPTY)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ bad: boolean; text: string } | null>(null)

  useEffect(() => {
    if (!open) return
    let live = true
    fetch("/api/alerts/mfl-listing")
      .then(async (res) => {
        if (res.redirected || res.status === 401) { if (live) setState({ kind: "signed-out" }); return }
        if (!res.ok) throw new Error(String(res.status))
        const j = (await res.json()) as { alerts?: unknown; channels?: unknown }
        if (!Array.isArray(j.alerts)) throw new Error("shape")
        if (live) setState({ kind: "ok", alerts: j.alerts as ListingAlert[], channels: typeof j.channels === "number" ? j.channels : null })
      })
      .catch(() => { if (live) setState({ kind: "failed" }) })
    return () => { live = false }
  }, [open, reload])

  const send = useCallback(async (url: string, init: RequestInit, done: (j: { open_now?: unknown }) => string | null) => {
    setBusy(true)
    setNote(null)
    let reason = ""
    try {
      const res = await fetch(url, { ...init, headers: { "content-type": "application/json" } })
      const j = (await res.json()) as { error?: unknown; open_now?: unknown }
      if (!res.ok) {
        if (typeof j?.error === "string") reason = j.error
        throw new Error(String(res.status))
      }
      const text = done(j)
      if (text) setNote({ bad: false, text })
      setReload((k) => k + 1)
      return true
    } catch {
      setNote({ bad: true, text: reason || "Couldn't save that change. Try again." })
      return false
    } finally {
      setBusy(false)
    }
  }, [])

  if (!open) return <p style={{ margin: "0 0 12px" }}><button type="button" className="rpc-chip" onClick={() => setOpen(true)}>Set a price alert</button></p>
  if (page === "alerts" && (state.kind === "loading" || state.kind === "signed-out" || (state.kind === "ok" && state.alerts.length === 0))) return null

  const input = (k: keyof typeof EMPTY, label: string, size: number, placeholder: string, mode: "numeric" | "decimal" = "numeric") => (
    <label style={muted}>{`${label} `}<input value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} inputMode={mode} size={size} placeholder={placeholder} style={field} /></label>
  )
  const create = async (e: React.FormEvent) => {
    e.preventDefault()
    const ok = await send("/api/alerts/mfl-listing", { method: "POST", body: JSON.stringify({ ...form, max_price: form.max_price.replace(/[$,\s]/g, "") }) }, (j) =>
      `Alert on. ${typeof j.open_now === "number" && j.open_now > 0 ? `${j.open_now.toLocaleString("en-US")} listed now already match; you'll hear about new ones.` : "None listed now match; you'll hear when one is."}`)
    if (ok) setForm(EMPTY)
  }

  return (
    <section style={page === "alerts" ? { marginTop: 24 } : { margin: "0 0 16px", padding: 14, border: "1px solid var(--rpc-border)", borderRadius: 8 }} data-section="mfl-listing-alerts" aria-label="MFL price alerts">
      {page === "alerts" ? <h2 style={{ fontFamily: "var(--font-display)", fontSize: 18, letterSpacing: "0.06em", textTransform: "uppercase", margin: "0 0 8px" }}>MFL price alerts</h2>
        : <h3 style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 15, letterSpacing: "0.04em", textTransform: "uppercase", margin: "0 0 6px" }}>Price alert</h3>}
      <p style={{ ...muted, margin: "0 0 10px" }}>Hear when a Player like this is newly listed on MFL at your price or less. RPC reads the listings twice a day, late afternoon and late evening Pacific time.</p>

      {state.kind === "signed-out" ? (
        <p style={muted}><Link prefetch={false} href="/login?next=%2Fmfl%2Fmarket%23listings" style={{ textDecoration: "underline" }}>Sign in</Link>{" to set one."}</p>
      ) : state.kind === "failed" ? (
        <p role="alert" style={{ color: "var(--rpc-warning-text)" }}>{"Couldn't load your price alerts just now. This says nothing about which are on. "}<button type="button" style={linkButton} onClick={() => { setState({ kind: "loading" }); setReload((k) => k + 1) }}>Try again</button></p>
      ) : (
        <>
          {page === "market" ? (
            <form onSubmit={create} style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginBottom: 10 }}>
              <label style={muted}>{"Position "}
                <select value={form.position} onChange={(e) => setForm({ ...form, position: e.target.value })} style={field}>
                  <option value="">Any</option>
                  {MFL_POSITIONS.map((p) => <option key={p} value={p}>{p}</option>)}
                </select>
              </label>
              <span style={{ display: "inline-flex", gap: 6, whiteSpace: "nowrap" }}>
                {input("min_overall", "Rating", 3, "any")}
                {input("max_overall", "to", 3, "any")}
              </span>
              {input("max_age", "Age up to", 3, "any")}
              {input("max_price", "Price up to $", 5, "5", "decimal")}
              <button type="submit" className="rpc-chip" disabled={busy || form.max_price.trim() === ""}>{busy ? "Saving…" : "Turn on"}</button>
            </form>
          ) : (
            <p style={{ ...muted, margin: "0 0 10px" }}><Link href="/mfl/market#listings" style={{ textDecoration: "underline" }}>Add one on the MFL Market</Link></p>
          )}
          {note ? <p role={note.bad ? "alert" : "status"} style={{ ...muted, margin: "0 0 10px", color: note.bad ? "var(--rpc-danger-text)" : "var(--rpc-success-text)" }}>{note.text}</p> : null}
          {state.kind === "ok" ? state.alerts.map((a) => (
            <div key={a.id} style={{ display: "flex", flexWrap: "wrap", gap: 8, justifyContent: "space-between", alignItems: "center", borderTop: "1px solid var(--rpc-border)", padding: "8px 0" }}>
              <span style={{ ...muted, flex: "1 1 220px" }}><b style={{ color: "var(--rpc-text-primary)" }}>{describeListingCriteria({ ...a, max_price: Number(a.max_price) })}</b><br />{listingAlertStatus(a)}</span>
              <span style={{ display: "flex", gap: 8 }}>
                <button type="button" className="rpc-chip" disabled={busy} onClick={() => send("/api/alerts/mfl-listing", { method: "PATCH", body: JSON.stringify({ id: a.id, active: !a.active }) }, () => null)}>{a.active ? "Pause" : "Resume"}</button>
                <button type="button" className="rpc-chip" disabled={busy} onClick={() => send(`/api/alerts/mfl-listing?id=${encodeURIComponent(a.id)}`, { method: "DELETE" }, () => null)}>Delete</button>
              </span>
            </div>
          )) : null}
          {state.kind === "ok" && state.channels === 0 && state.alerts.some((a) => a.active) ? (
            <p style={{ ...muted, color: "var(--rpc-warning-text)", margin: "8px 0 0" }} data-no-channel>
              {page === "alerts" ? "Nothing can reach you yet: link email, Telegram or Discord at the top of this page." : <>{"Nothing can reach you yet: "}<Link href="/alerts" style={{ textDecoration: "underline", color: "inherit" }}>link email, Telegram or Discord</Link>{"."}</>}
            </p>
          ) : null}
        </>
      )}
    </section>
  )
}
