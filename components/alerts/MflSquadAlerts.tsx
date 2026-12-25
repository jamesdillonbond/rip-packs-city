"use client"

// components/alerts/MflSquadAlerts.tsx
//
// MFL squad alerts (2026-12-24): one per saved wallet, "tell me when a Player's rating or a Club's division
// changes". The section sits on /alerts for a collector whose saved wallet holds MFL (nobody else sees it); the
// control sits in the MFL Binder on your own squad. Both talk to /api/alerts/mfl-squad.
// A failed read never reads as "off", and an alert with no linked channel says it can't reach you.

import Link from "next/link"
import { useCallback, useEffect, useState } from "react"
import { relTimeShort } from "@/lib/pack-dist-format"
import { SQUAD_CADENCES, SQUAD_CADENCE_LABEL, type SquadCadence } from "@/lib/alerts/mfl-squad-cadence"

interface SquadWallet { wallet_addr: string; label: string | null; players: number | null; clubs: number | null }
interface SquadAlert {
  id: string
  wallet_addr: string
  label: string | null
  cadence: SquadCadence
  active: boolean
  last_checked_at: string | null
  last_fired_at: string | null
  last_fired_count: number | null
}
type State = { kind: "loading" } | { kind: "failed" } | { kind: "ok"; wallets: SquadWallet[]; alerts: SquadAlert[]; channels: number | null }

const muted: React.CSSProperties = { fontSize: 13, color: "var(--rpc-text-secondary)", lineHeight: 1.5 }
const linkButton: React.CSSProperties = { textDecoration: "underline", background: "none", border: "none", color: "inherit", cursor: "pointer", padding: 0, font: "inherit" }

const shortAddr = (a: string) => (a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a)
const count = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`

/** Where an alert stands. Exported for tests. */
export function squadAlertStatus(a: Pick<SquadAlert, "active" | "last_checked_at" | "last_fired_at" | "last_fired_count">): string {
  if (!a.active) return "Paused"
  if (a.last_fired_at) return `On · last alert ${relTimeShort(a.last_fired_at)}${a.last_fired_count ? ` (${count(a.last_fired_count, "change", "changes")})` : ""}`
  if (!a.last_checked_at) return "On · first check in the morning"
  return "On · checked each morning, nothing to report yet"
}

/** The squads the /alerts section lists: saved wallets holding MFL, plus any alert whose wallet was since unsaved. Exported for tests. */
export function squadRows(wallets: SquadWallet[], alerts: SquadAlert[]) {
  const byAddr = new Map(alerts.map((a) => [a.wallet_addr, a]))
  const rows = wallets
    .filter((w) => (w.players ?? 0) + (w.clubs ?? 0) > 0 || byAddr.has(w.wallet_addr))
    .map((w) => ({ wallet: w.wallet_addr, label: w.label, players: w.players, clubs: w.clubs, alert: byAddr.get(w.wallet_addr) ?? null }))
  const seen = new Set(wallets.map((w) => w.wallet_addr))
  for (const a of alerts) if (!seen.has(a.wallet_addr)) rows.push({ wallet: a.wallet_addr, label: a.label, players: null, clubs: null, alert: a })
  return rows
}

function useSquadAlerts(enabled = true) {
  const [state, setState] = useState<State>({ kind: "loading" })
  const [reload, setReload] = useState(0)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!enabled) return
    let live = true
    fetch("/api/alerts/mfl-squad")
      .then(async (res) => {
        if (!res.ok || res.redirected) throw new Error(String(res.status))
        const j = (await res.json()) as { wallets?: unknown; alerts?: unknown; channels?: unknown }
        if (!Array.isArray(j.wallets) || !Array.isArray(j.alerts)) throw new Error("shape")
        if (live) setState({ kind: "ok", wallets: j.wallets as SquadWallet[], alerts: j.alerts as SquadAlert[], channels: typeof j.channels === "number" ? j.channels : null })
      })
      .catch(() => { if (live) setState({ kind: "failed" }) })
    return () => { live = false }
  }, [reload, enabled])

  const retry = useCallback(() => { setState({ kind: "loading" }); setReload((k) => k + 1) }, [])

  const send = useCallback(async (wallet: string, url: string, init: RequestInit) => {
    setBusy(wallet)
    setError(null)
    let reason = ""
    try {
      const res = await fetch(url, { ...init, headers: { "content-type": "application/json" } })
      if (!res.ok) {
        // The refusal's own reason when the body carries one; the action reads as failed either way.
        const j = (await res.json()) as { error?: unknown }
        if (typeof j?.error === "string") reason = j.error
        throw new Error(String(res.status))
      }
      setReload((k) => k + 1)
    } catch {
      setError(reason || "Couldn't save that change. Try again.")
    } finally {
      setBusy(null)
    }
  }, [])

  return {
    state, busy, error, retry,
    turnOn: (wallet: string, cadence: SquadCadence) => send(wallet, "/api/alerts/mfl-squad", { method: "POST", body: JSON.stringify({ wallet_addr: wallet, cadence }) }),
    setActive: (a: SquadAlert, active: boolean) => send(a.wallet_addr, "/api/alerts/mfl-squad", { method: "PATCH", body: JSON.stringify({ id: a.id, active }) }),
    remove: (a: SquadAlert) => send(a.wallet_addr, `/api/alerts/mfl-squad?id=${encodeURIComponent(a.id)}`, { method: "DELETE" }),
  }
}
type Api = ReturnType<typeof useSquadAlerts>

/** On / off, how often, pause and delete for one squad. */
function Controls({ api, wallet, name, alert }: { api: Api; wallet: string; name: string; alert: SquadAlert | null }) {
  const busy = api.busy === wallet
  if (!alert) {
    return <button type="button" className="rpc-chip" disabled={busy} aria-label={`Turn on squad alerts for ${name}`} onClick={() => api.turnOn(wallet, "daily")}>{busy ? "Turning on…" : "Turn on"}</button>
  }
  return (
    // The picker sits last, where "Turn on" was: a second tap there must never land on Delete.
    <span style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
      <button type="button" className="rpc-chip" disabled={busy} onClick={() => api.remove(alert)}>Delete</button>
      <button type="button" className="rpc-chip" disabled={busy} onClick={() => api.setActive(alert, !alert.active)}>{alert.active ? "Pause" : "Resume"}</button>
      <select aria-label={`How often to send squad alerts for ${name}`} value={alert.cadence} disabled={busy} onChange={(e) => api.turnOn(wallet, e.target.value as SquadCadence)} style={{ minHeight: 36, padding: "6px 10px", background: "var(--rpc-surface)", border: "1px solid var(--rpc-border)", borderRadius: 6, color: "var(--rpc-text-primary)" }}>
        {SQUAD_CADENCES.map((c) => <option key={c} value={c}>{SQUAD_CADENCE_LABEL[c]}</option>)}
      </select>
    </span>
  )
}

/** An alert that is on but has nowhere to go. */
function NoChannel({ onAlertsPage }: { onAlertsPage: boolean }) {
  return (
    <p style={{ ...muted, color: "var(--rpc-warning-text)", margin: "8px 0 0" }} data-no-channel>
      {onAlertsPage ? "Nothing can reach you yet: link email, Telegram or Discord at the top of this page." : (
        <>{"Nothing can reach you yet: "}<Link href="/alerts" style={{ textDecoration: "underline", color: "inherit" }}>link email, Telegram or Discord</Link>{"."}</>
      )}
    </p>
  )
}

/** The Binder's control, on your own squad only. */
export function MflSquadAlertControl({ wallet }: { wallet: string }) {
  const api = useSquadAlerts()
  const { state } = api
  if (state.kind === "loading") return null
  if (state.kind === "failed") {
    return <p style={muted} role="status" data-squad-alert="failed">{"Couldn't check your squad alert just now. "}<button type="button" onClick={api.retry} style={linkButton}>Try again</button></p>
  }
  const alert = state.alerts.find((a) => a.wallet_addr === wallet) ?? null
  // A wallet the reader has not saved cannot carry an alert; say nothing rather than offer one that is refused.
  if (!alert && !state.wallets.some((w) => w.wallet_addr === wallet)) return null
  return (
    <div data-squad-alert={alert ? (alert.active ? "on" : "paused") : "off"} style={{ borderTop: "1px solid var(--rpc-border)", marginTop: 8, paddingTop: 10 }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", justifyContent: "space-between" }}>
        <span style={{ ...muted, flex: "1 1 220px" }}>
          <b style={{ color: "var(--rpc-text-primary)" }}>Squad alerts. </b>
          {alert ? squadAlertStatus(alert) : "Get a message when a Player's rating or a Club's division changes."}
        </span>
        <Controls api={api} wallet={wallet} name="this squad" alert={alert} />
      </div>
      {alert?.active && state.channels === 0 ? <NoChannel onAlertsPage={false} /> : null}
      {api.error ? <p role="alert" style={{ ...muted, color: "var(--rpc-danger-text)", margin: "8px 0 0" }}>{api.error}</p> : null}
    </div>
  )
}

export default function MflSquadAlerts() {
  const api = useSquadAlerts()
  const { state } = api
  if (state.kind === "loading") return null
  const rows = state.kind === "ok" ? squadRows(state.wallets, state.alerts) : []
  if (state.kind === "ok" && rows.length === 0) return null
  return (
    <section style={{ marginTop: 24 }} data-section="mfl-squad-alerts">
      <h2 style={{ fontFamily: "var(--font-display)", fontSize: 18, letterSpacing: "0.06em", textTransform: "uppercase", margin: "0 0 8px" }}>MFL squad alerts</h2>
      <p style={{ ...muted, margin: "0 0 12px" }}>
        {"Hear when a Player in your squad changes rating or a Club changes division. Checked each morning; Daily sends one message a day at most, and only when something changed. RPC reads each Player again once a week, so a change can be a few days old. Many squads go weeks with none."}
      </p>
      {api.error ? <p role="alert" style={{ ...muted, color: "var(--rpc-danger-text)" }}>{api.error}</p> : null}
      {state.kind === "failed" ? (
        <p role="alert" style={{ color: "var(--rpc-warning-text)" }}>
          {"Couldn't load your squad alerts just now. This says nothing about which are on. "}
          <button type="button" onClick={api.retry} style={linkButton}>Try again</button>
        </p>
      ) : (
        <div style={{ display: "grid", gap: 10 }}>
          {rows.map(({ wallet, label, players, clubs, alert }) => (
            <div key={wallet} style={{ padding: 14, background: "var(--rpc-surface)", border: "1px solid var(--rpc-border)", borderRadius: 12, display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
              <div style={{ minWidth: 0 }}>
                <Link href={`/mfl/collection?wallet=${encodeURIComponent(wallet)}`} prefetch={false} style={{ fontWeight: 800, fontSize: 15, color: "var(--rpc-text-primary)" }}>{label ?? shortAddr(wallet)}</Link>
                <div style={{ fontSize: 12, color: "var(--rpc-text-secondary)", fontFamily: "var(--font-mono)", marginTop: 2 }}>
                  {[players ? count(players, "Player", "Players") : "", clubs ? count(clubs, "Club", "Clubs") : "", alert ? squadAlertStatus(alert) : "Off"].filter(Boolean).join(" · ")}
                </div>
              </div>
              <Controls api={api} wallet={wallet} name={label ?? shortAddr(wallet)} alert={alert} />
            </div>
          ))}
          {state.channels === 0 && rows.some((r) => r.alert?.active) ? <NoChannel onAlertsPage /> : null}
        </div>
      )}
    </section>
  )
}
