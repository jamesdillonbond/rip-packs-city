"use client"

// components/ufc/UfcFightCard.tsx
//
// UFC Strike overview: this week's UFC card with every fighter's UFC Strike Moments (2026-12-11).
// Data, shape and the three states: lib/ufc-fight-card.ts + /api/ufc/fight-card.
//   loading      → nothing (the panel never flashes an empty card)
//   read failed  → one muted line saying it couldn't load
//   no card      → nothing (a quiet week is not an error)
//   a card       → the bouts, main card first; past FIRST_BOUTS the rest fold behind one button
//                  (Trevor 11-28: a long list must not bury the sections below it, checked on a phone)

import { useEffect, useState } from "react"
import Link from "next/link"
import { editionHref, momentSubjectHref } from "@/lib/entity-href"
import { boutWinner, fightCardWhen, fightersWithMoments, fighterRecordLine, parseUfcFightCard, type UfcFightCard, type UfcFightCardBout, type UfcFightCardFighter } from "@/lib/ufc-fight-card"

export const FIRST_BOUTS = 5

type State = { s: "loading" } | { s: "failed" } | { s: "ok"; card: UfcFightCard | null; servedAt: string | null }

function usd(n: number): string {
  return n < 1 ? `$${n.toFixed(2)}` : `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

/** Age of the card read, against the ROUTE's clock (served beside the card) — never this browser's. */
function relAgo(iso: string | null, servedAt: string | null): string | null {
  if (!iso || !servedAt) return null
  const ms = new Date(servedAt).getTime() - new Date(iso).getTime()
  if (!Number.isFinite(ms) || ms < 0) return null
  const h = Math.floor(ms / 3_600_000)
  if (h < 1) return "under an hour ago"
  if (h < 48) return `${h}h ago`
  return `${Math.floor(h / 24)}d ago`
}

/** What a collector can do about this fighter right now, in one line. */
export function fighterLine(f: UfcFightCardFighter): string {
  if (f.editions === 0) return "No UFC Strike Moments"
  const m = `${f.editions} ${f.editions === 1 ? "edition" : "editions"}`
  if (f.minAskUsd != null) return `${m} · from ${usd(f.minAskUsd)} on Aptos`
  return `${m} · none listed on Aptos`
}

function Fighter({ f, isWinner, decided, align }: { f: UfcFightCardFighter; isWinner: boolean; decided: boolean; align: "left" | "right" }) {
  const href = f.editions > 0 && f.rpcName ? momentSubjectHref("ufc", f.rpcName, null) : null
  const askHref = f.cheapestEditionKey ? editionHref("ufc", f.cheapestEditionKey, f.cheapestEditionKey) : null
  const dim = decided && !isWinner
  return (
    <div style={{ flex: 1, minWidth: 0, textAlign: align, opacity: dim ? 0.6 : 1 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 6, justifyContent: align === "right" ? "flex-end" : "flex-start" }}>
        {isWinner && align === "right" && <WinBadge />}
        {href
          ? <Link href={href} prefetch={false} className="rpc-heading" style={{ fontSize: "var(--text-sm)", color: "var(--rpc-text-primary)", textDecoration: "none", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{f.name}</Link>
          : <span className="rpc-heading" style={{ fontSize: "var(--text-sm)", color: "var(--rpc-text-secondary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{f.name}</span>}
        {isWinner && align === "left" && <WinBadge />}
      </div>
      {fighterRecordLine(f) && (
        <div className="rpc-mono" data-testid="ufc-fight-card-record" title="UFC record coming into this card (ESPN)" style={{ fontSize: "var(--text-xs)", color: "var(--rpc-text-secondary)", lineHeight: 1.4 }}>
          {fighterRecordLine(f)}
        </div>
      )}
      <div className="rpc-mono" style={{ fontSize: "var(--text-xs)", color: "var(--rpc-text-muted)", lineHeight: 1.4 }}>
        {askHref && f.minAskUsd != null
          ? <Link href={askHref} prefetch={false} style={{ color: "inherit", textDecoration: "underline dotted" }} title={f.cheapestSetName ?? undefined}>{fighterLine(f)}</Link>
          : fighterLine(f)}
      </div>
    </div>
  )
}

function WinBadge() {
  return (
    <span className="rpc-mono" data-testid="ufc-fight-card-win" style={{ fontSize: 10, fontWeight: 700, padding: "1px 5px", borderRadius: 4, border: "1px solid var(--rpc-success)", color: "var(--rpc-success-text)", flexShrink: 0 }}>W</span>
  )
}

function Bout({ b, label }: { b: UfcFightCardBout; label: string | null }) {
  const w = boutWinner(b)
  const decided = b.completed
  const [a, c] = b.fighters
  const meta = [label, b.weightClass, b.rounds ? `${b.rounds} rds` : null].filter(Boolean).join(" · ")
  const result = decided
    ? w ? `Won by ${w.name}${b.endPeriod ? ` · R${b.endPeriod}${b.endClock && b.endClock !== "-" ? ` ${b.endClock}` : ""}` : ""}` : "Result: no winner listed"
    : null
  return (
    <div data-testid="ufc-fight-card-bout" style={{ padding: "10px 0", borderTop: "1px solid var(--rpc-border)" }}>
      <div className="rpc-mono" style={{ fontSize: 10, color: "var(--rpc-text-muted)", textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: 4 }}>
        {meta}{result ? ` · ${result}` : ""}
      </div>
      <div style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
        <Fighter f={a} isWinner={w === a} decided={decided} align="left" />
        <span className="rpc-mono" aria-hidden style={{ fontSize: "var(--text-xs)", color: "var(--rpc-text-muted)", paddingTop: 2 }}>vs</span>
        <Fighter f={c} isWinner={w === c} decided={decided} align="right" />
      </div>
    </div>
  )
}

export default function UfcFightCardPanel({ accent }: { accent: string }) {
  const [state, setState] = useState<State>({ s: "loading" })
  const [showAll, setShowAll] = useState(false)

  useEffect(() => {
    let cancelled = false
    fetch("/api/ufc/fight-card")
      .then(async (r) => {
        if (!r.ok) throw new Error(String(r.status))
        const body = (await r.json()) as { card?: unknown; served_at?: unknown }
        const parsed = parseUfcFightCard(body?.card ?? null)
        const servedAt = typeof body?.served_at === "string" ? body.served_at : null
        if (!cancelled) setState(parsed.ok ? { s: "ok", card: parsed.card, servedAt } : { s: "failed" })
      })
      .catch(() => { if (!cancelled) setState({ s: "failed" }) })
    return () => { cancelled = true }
  }, [])

  if (state.s === "loading") return null
  if (state.s === "failed") {
    return (
      <p className="rpc-mono" data-testid="ufc-fight-card-unavailable" style={{ margin: "0 0 12px", fontSize: "var(--text-xs)", color: "var(--rpc-text-muted)" }}>
        Couldn{"’"}t load this week{"’"}s UFC card right now.
      </p>
    )
  }
  const card = state.card
  if (!card || card.bouts.length === 0) return null

  const owned = fightersWithMoments(card)
  const total = card.bouts.length * 2
  const finished = card.bouts.length > 0 && card.bouts.every((b) => b.completed)
  const when = fightCardWhen(card.eventAt)
  const shown = showAll ? card.bouts : card.bouts.slice(0, FIRST_BOUTS)
  const read = relAgo(card.cardReadAt, state.servedAt)

  return (
    <section className="rpc-card" style={{ padding: "16px 20px" }} data-testid="ufc-fight-card">
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
        <div style={{ width: 6, height: 6, borderRadius: "50%", background: accent }} />
        <span className="rpc-label">{finished ? "Fight Card · Results" : "Fight Card"}</span>
      </div>
      <h2 className="rpc-heading" style={{ margin: "0 0 2px", fontSize: "var(--text-base)", color: "var(--rpc-text-primary)" }}>{card.eventName}</h2>
      <p className="rpc-mono" style={{ margin: "0 0 8px", fontSize: "var(--text-xs)", color: "var(--rpc-text-muted)", lineHeight: 1.5 }}>
        {when ? `${when} · ` : ""}{owned} of {total} fighters on this card have UFC Strike Moments.
      </p>
      {shown.map((b, i) => <Bout key={b.competitionId} b={b} label={i === 0 ? "Main event" : i === 1 && (b.rounds ?? 0) >= 5 ? "Co-main" : null} />)}
      {card.bouts.length > FIRST_BOUTS && (
        <button
          type="button"
          onClick={() => setShowAll((v) => !v)}
          className="rpc-mono"
          style={{ marginTop: 8, background: "none", border: "1px solid var(--rpc-border)", borderRadius: 6, padding: "6px 10px", fontSize: "var(--text-xs)", color: "var(--rpc-text-secondary)", cursor: "pointer", minHeight: 32 }}
        >
          {showAll ? "Show fewer bouts" : `Show all ${card.bouts.length} bouts`}
        </button>
      )}
      {owned > 0 && !finished && (
        <Link
          href="/ufc/sniper?card=1"
          prefetch={false}
          data-testid="ufc-fight-card-sniper-link"
          className="rpc-mono"
          style={{ display: "inline-block", marginTop: 8, marginLeft: card.bouts.length > FIRST_BOUTS ? 8 : 0, fontSize: "var(--text-xs)", color: "var(--rpc-text-secondary)", minHeight: 32, lineHeight: "32px" }}
        >
          Every Aptos ask for this card →
        </Link>
      )}
      <p className="rpc-mono" style={{ margin: "8px 0 0", fontSize: 10, color: "var(--rpc-text-muted)", lineHeight: 1.5 }}>
        Card and results from ESPN{read ? `, read ${read}` : ""}. Asks are live single listings on Aptos marketplaces; tap one to open that edition.
      </p>
    </section>
  )
}
