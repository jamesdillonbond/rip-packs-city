"use client"

// components/ufc/UfcAptosActivity.tsx
//
// UFC Strike overview: what sold and what was listed on Aptos, newest first (2026-12-24).
// Data, shape and states: lib/ufc-aptos-activity.ts + /api/ufc/activity.
//   loading → nothing · read failed → one muted line · no events → nothing ·
//   events  → FIRST_EVENTS rows, the rest behind one button (a long list must not bury what is below it)

import { useEffect, useState } from "react"
import Link from "next/link"
import { editionHref } from "@/lib/entity-href"
import { parseUfcAptosActivity, ufcAptosActivitySummary, ufcAptosEventLabel, type UfcAptosActivity, type UfcAptosEvent } from "@/lib/ufc-aptos-activity"

export const FIRST_EVENTS = 6

type State = { s: "loading" } | { s: "failed" } | { s: "ok"; activity: UfcAptosActivity; servedAt: string | null }

/** Age against the ROUTE's clock, never this browser's. */
export function agoLabel(iso: string | null, servedAt: string | null): string | null {
  if (!iso || !servedAt) return null
  const min = Math.floor((new Date(servedAt).getTime() - new Date(iso).getTime()) / 60_000)
  if (!Number.isFinite(min) || min < 0) return null
  if (min < 1) return "just now"
  if (min < 60) return `${min}m ago`
  if (min < 48 * 60) return `${Math.floor(min / 60)}h ago`
  return `${Math.floor(min / 1440)}d ago`
}

function Row({ e, servedAt }: { e: UfcAptosEvent; servedAt: string | null }) {
  const { tag, title } = ufcAptosEventLabel(e)
  const href = e.editionKey ? editionHref("ufc", e.editionKey, e.editionKey) : null
  const sold = tag === "Sold"
  const sub = [e.setName, e.fromStore ? (sold ? "from the UFC Strike store" : "by the UFC Strike store") : null].filter(Boolean).join(" · ")
  const ago = agoLabel(e.at, servedAt)
  return (
    <div data-testid="ufc-aptos-event" style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 0", borderTop: "1px solid var(--rpc-border)" }}>
      <span
        className="rpc-mono"
        style={{ fontSize: 10, fontWeight: 700, padding: "1px 6px", borderRadius: 4, flexShrink: 0, width: 52, textAlign: "center", border: `1px solid ${sold ? "var(--rpc-success)" : "var(--rpc-border)"}`, color: sold ? "var(--rpc-success-text)" : "var(--rpc-text-secondary)" }}
      >
        {tag}
      </span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: "var(--text-sm)", color: "var(--rpc-text-primary)" }}>
          {href ? <Link href={href} prefetch={false} style={{ color: "inherit", textDecoration: "none" }}>{title}</Link> : title}
        </div>
        {sub && <div className="rpc-mono" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: 10, color: "var(--rpc-text-muted)" }}>{sub}</div>}
      </div>
      <div className="rpc-mono" style={{ textAlign: "right", flexShrink: 0 }}>
        <div style={{ fontSize: "var(--text-sm)", fontWeight: 700, color: "var(--rpc-text-primary)" }}>
          {e.estimated ? "≈" : ""}${e.priceUsd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
        </div>
        {ago && <div style={{ fontSize: 10, color: "var(--rpc-text-muted)" }}>{ago}</div>}
      </div>
    </div>
  )
}

export default function UfcAptosActivityPanel({ accent }: { accent: string }) {
  const [state, setState] = useState<State>({ s: "loading" })
  const [showAll, setShowAll] = useState(false)

  useEffect(() => {
    let cancelled = false
    fetch("/api/ufc/activity")
      .then(async (r) => {
        if (!r.ok) throw new Error(String(r.status))
        const body = (await r.json()) as { activity?: unknown; served_at?: unknown }
        const parsed = parseUfcAptosActivity(body?.activity)
        const servedAt = typeof body?.served_at === "string" ? body.served_at : null
        if (!cancelled) setState(parsed.ok ? { s: "ok", activity: parsed.activity, servedAt } : { s: "failed" })
      })
      .catch(() => { if (!cancelled) setState({ s: "failed" }) })
    return () => { cancelled = true }
  }, [])

  if (state.s === "loading") return null
  if (state.s === "failed") {
    return (
      <p className="rpc-mono" data-testid="ufc-aptos-activity-unavailable" style={{ margin: "0 0 12px", fontSize: "var(--text-xs)", color: "var(--rpc-text-muted)" }}>
        Couldn{"’"}t load UFC Strike{"’"}s Aptos activity right now.
      </p>
    )
  }
  const { activity, servedAt } = state
  if (activity.events.length === 0) return null
  const shown = showAll ? activity.events : activity.events.slice(0, FIRST_EVENTS)
  const summary = ufcAptosActivitySummary(activity)
  const read = agoLabel(activity.asOf, servedAt)

  return (
    <section className="rpc-card" style={{ padding: "16px 20px" }} data-testid="ufc-aptos-activity">
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
        <div style={{ width: 6, height: 6, borderRadius: "50%", background: accent }} />
        <h2 className="rpc-label" style={{ margin: 0 }}>Aptos Activity</h2>
      </div>
      {summary && <p className="rpc-mono" style={{ margin: "0 0 8px", fontSize: "var(--text-xs)", color: "var(--rpc-text-muted)", lineHeight: 1.5 }}>{summary}</p>}
      {shown.map((e, i) => <Row key={`${e.at}-${e.kind}-${e.editionKey ?? ""}-${e.serial ?? ""}-${i}`} e={e} servedAt={servedAt} />)}
      {activity.events.length > FIRST_EVENTS && (
        <button
          type="button"
          onClick={() => setShowAll((v) => !v)}
          className="rpc-mono"
          style={{ marginTop: 8, background: "none", border: "1px solid var(--rpc-border)", borderRadius: 6, padding: "6px 10px", fontSize: "var(--text-xs)", color: "var(--rpc-text-secondary)", cursor: "pointer", minHeight: 32 }}
        >
          {showAll ? "Show less" : `Show all ${activity.events.length}`}
        </button>
      )}
      <p className="rpc-mono" style={{ margin: "8px 0 0", fontSize: 10, color: "var(--rpc-text-muted)", lineHeight: 1.5 }}>
        Sales, and listings still open, read from the Aptos chain{activity.current ? "" : read ? `, last caught up ${read}` : ", catching up now"}. Prices are paid in APT; ≈ means converted at the latest close.
      </p>
    </section>
  )
}
