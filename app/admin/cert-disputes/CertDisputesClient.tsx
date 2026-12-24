"use client"

// app/admin/cert-disputes — slabs a collector says are theirs (Trevor-only, 2026-12-24). Both sides of each request, a
// draft email to either, and two answers: move the slab, or leave it. Moving asks twice. A list that could not be read is
// an error, never "nothing to settle".

import { useCallback, useState } from "react"
import { useAdminResource } from "@/lib/admin/use-admin-resource"
import { fmtBoardDay } from "@/lib/insights/pinnacle-board-format"
import { claimantMailto, holderMailto, REPLY_DAYS } from "@/lib/physical/cert-dispute-email"
import type { AdminDispute, DisputePerson } from "@/app/api/admin/cert-disputes/route"

type Payload = { disputes: AdminDispute[]; unreadable: number }
const mono: React.CSSProperties = { fontFamily: "var(--font-mono)" }
const muted: React.CSSProperties = { ...mono, fontSize: 12, color: "var(--rpc-text-secondary)", lineHeight: 1.6 }
const btn = (primary = false): React.CSSProperties => ({
  ...mono, fontSize: 12, minHeight: 44, padding: "0 14px", borderRadius: 999, cursor: "pointer", textDecoration: "none", display: "inline-flex", alignItems: "center",
  border: `1px solid ${primary ? "var(--rpc-red)" : "var(--rpc-border)"}`, background: primary ? "var(--rpc-red-fill)" : "transparent",
  // brand-exception: white label on the red fill — theme-independent
  color: primary ? "#fff" : "var(--rpc-text-secondary)",
})
const who = (p: DisputePerson) => (p.username ? `@${p.username}` : "a collector with no username")
const mail = (p: DisputePerson) => (p.email_error ? "email couldn't be loaded" : (p.email ?? "no email"))

export default function CertDisputesClient() {
  const { token, tokenInput, setTokenInput, submitToken, data, loading, error, stale, refresh } = useAdminResource<Payload>("/api/admin/cert-disputes")
  const [asking, setAsking] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<string | null>(null)

  const settle = useCallback(async (d: AdminDispute, action: "move" | "leave") => {
    setBusy(true)
    setSaid(null)
    setAsking(null)
    try {
      const res = await fetch("/api/admin/cert-disputes", {
        method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ id: d.id, action, holder_id: d.holder?.id }),
      })
      const b = (await res.json()) as { moved?: unknown; closed?: unknown; error?: unknown }
      if (!res.ok) setSaid(typeof b.error === "string" ? b.error : `That failed (HTTP ${res.status}).`)
      else if (b.moved === true) setSaid(`Slab ${d.cert} is now on ${who(d.claimant)}'s profile.${b.closed === true ? "" : " The request didn't close, so it's still listed below. The slab did move."}`)
      else setSaid(`Left slab ${d.cert} where it is.`)
    } catch {
      setSaid("Couldn't confirm that. The list below is what's saved.")
    }
    setBusy(false)
    refresh()
  }, [token, refresh])

  const page: React.CSSProperties = { minHeight: "100vh", background: "var(--rpc-black)", color: "var(--rpc-text-primary)", padding: "24px 16px 60px" }
  if (!token) {
    return (
      <main style={page}>
        <h1 className="rpc-heading" style={{ fontSize: 24, marginBottom: 18 }}>Slab disputes — admin</h1>
        <form onSubmit={(e) => { e.preventDefault(); submitToken() }} style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <input type="password" aria-label="Admin token" placeholder="RPC_ADMIN_TOKEN" value={tokenInput} onChange={(e) => setTokenInput(e.target.value)} style={{ ...mono, flex: 1, minWidth: 0, maxWidth: 360, minHeight: 44, padding: "0 10px", background: "var(--rpc-surface-raised)", border: "1px solid var(--rpc-border)", borderRadius: 4, color: "var(--rpc-text-primary)", fontSize: 16 }} />
          <button type="submit" style={btn(true)}>Authenticate</button>
        </form>
        {error ? <p role="alert" style={muted}>{error}</p> : null}
      </main>
    )
  }

  return (
    <main style={page}>
      <div style={{ maxWidth: 820, margin: "0 auto" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <h1 className="rpc-heading" style={{ fontSize: 24, margin: 0 }}>Slab disputes</h1>
          <button type="button" onClick={refresh} style={btn()}>Refresh</button>
        </div>
        <p style={muted}>
          PSA confirms the card and grade, not who holds the slab. Ask whoever has it listed for the same photo and give them {REPLY_DAYS} days.
          Only the person with the slab in hand can photograph it beside the code. The email buttons open a draft in your own mail app.
        </p>
        {said ? <p role="status" data-testid="dispute-said" style={{ ...muted, color: "var(--rpc-text-primary)" }}>{said}</p> : null}
        {error ? <p role="alert" data-testid="dispute-error" style={muted}>{error}{stale ? " What's below is from the last good read." : ""}</p> : null}
        {loading && !data ? <p style={muted}>Loading…</p> : null}
        {data && data.unreadable > 0 ? <p style={muted}>{data.unreadable} more open {data.unreadable === 1 ? "request" : "requests"} couldn&apos;t be read. Look in Beta Feedback.</p> : null}
        {data && data.disputes.length === 0 && data.unreadable === 0 && !error ? <p data-testid="dispute-none" style={muted}>Nothing to settle.</p> : null}
        <ul style={{ listStyle: "none", margin: "16px 0 0", padding: 0, display: "grid", gap: 12 }}>
          {(data?.disputes ?? []).map((d) => {
            const slab = { cert: d.cert, subject: d.slab?.subject ?? null, grade: d.slab?.grade ?? null }
            return (
              <li key={d.id} style={{ border: "1px solid var(--rpc-border)", borderRadius: 12, padding: 14, background: "var(--rpc-surface)" }}>
                <div style={{ fontSize: 15 }}>{d.slab ? [d.slab.year, d.slab.subject].filter(Boolean).join(" ") || "PSA slab" : "PSA slab"} <span style={muted}>{[d.slab?.set_name, d.slab?.grade].filter(Boolean).join(" · ")}</span></div>
                <div style={muted}>
                  <a href={`https://www.psacard.com/cert/${d.cert}`} target="_blank" rel="noopener noreferrer" style={{ color: "var(--rpc-red-text)" }}>Cert {d.cert}</a> · code <span style={{ color: "var(--rpc-text-primary)" }}>{d.code}</span> · asked {fmtBoardDay(d.asked_at)}
                </div>
                <div style={{ ...muted, marginTop: 8 }}>Says it&apos;s theirs: {who(d.claimant)}, {mail(d.claimant)}</div>
                <div style={muted}>{d.holder ? <>Has it listed: {who(d.holder)}, {mail(d.holder)}{d.slab ? `, since ${fmtBoardDay(d.slab.added_at)}` : ""}</> : "It isn't on anyone's profile now, so they can add it themselves."}</div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
                  {d.holder?.email ? <a href={holderMailto(d.holder.email, d.holder.username, slab, d.code)} style={btn()}>Email who has it</a> : null}
                  {d.claimant.email ? <a href={claimantMailto(d.claimant.email, d.claimant.username, slab, d.code)} style={btn()}>Email who asked</a> : null}
                  {d.holder ? (
                    asking === d.id
                      ? <button type="button" disabled={busy} onClick={() => void settle(d, "move")} style={btn(true)}>Yes, move it to {who(d.claimant)}</button>
                      : <button type="button" disabled={busy} onClick={() => setAsking(d.id)} style={btn()}>Move to {who(d.claimant)}</button>
                  ) : null}
                  <button type="button" disabled={busy} onClick={() => void settle(d, "leave")} style={btn()}>{d.holder ? "Leave it" : "Close"}</button>
                </div>
              </li>
            )
          })}
        </ul>
      </div>
    </main>
  )
}
