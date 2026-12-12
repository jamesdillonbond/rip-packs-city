// PaniniOneAwayCard — on the Panini Sets tab for a username (2026-12-11 evening): sets completed across every product,
// and every set the username is ONE player away from, naming the missing player (get_panini_one_away_sets via
// /api/panini-set-progress `one_away`). Links: the set's own page, and Panini's marketplace page for an edition of the
// missing player (external; RPC edition pages are not linked here — not every catalogued Panini edition has one).
//
// HONESTY: `failed` says so (never "0 completed"); counts are floors as of the last daily rebuild; the list shows only
// sets whose live read still lacks exactly one player. Long lists collapse (Trevor 11-28: long lists never bury sections).
"use client"

import { useState } from "react"
import Link from "next/link"
import { paniniEditionUrl } from "@/lib/panini/edition-url"
import type { PaniniOneAwaySummary } from "@/lib/panini/set-progress"

const SHOWN = 5

export default function PaniniOneAwayCard({ username, summary, failed }: { username: string; summary: PaniniOneAwaySummary | null; failed: boolean }) {
  const [all, setAll] = useState(false)
  const box: React.CSSProperties = { margin: "12px 0", padding: "12px 14px", border: "1px solid var(--rpc-border)", borderRadius: 8, background: "var(--rpc-surface)" }
  const muted: React.CSSProperties = { fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--rpc-text-muted)", lineHeight: 1.5 }
  if (failed || !summary) {
    return (
      <div data-testid="panini-one-away" style={box}>
        <div role="alert" style={muted}>Couldn&rsquo;t load {username}&rsquo;s completed and one-away sets — the table below is unaffected.</div>
      </div>
    )
  }
  const rows = all ? summary.sets : summary.sets.slice(0, SHOWN)
  return (
    <div data-testid="panini-one-away" style={box}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 18px", alignItems: "baseline" }}>
        <span style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 15, color: "var(--rpc-text-primary)", textTransform: "uppercase", letterSpacing: "0.04em" }}>
          {summary.completed.toLocaleString("en-US")} {summary.completed === 1 ? "set" : "sets"} completed
        </span>
        <span style={{ fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--rpc-text-secondary)" }}>
          {summary.oneAway.toLocaleString("en-US")} one player away · across every product
        </span>
      </div>
      {rows.length > 0 ? (
        <ul style={{ margin: "10px 0 0", padding: 0, listStyle: "none" }}>
          {rows.map((s) => {
            const buy = paniniEditionUrl(s.missingEditionId)
            return (
              <li key={`${s.productSetId}:${s.setName}`} style={{ display: "flex", flexWrap: "wrap", gap: "2px 10px", alignItems: "baseline", padding: "6px 0", borderTop: "1px solid var(--rpc-border-subtle, var(--rpc-border))" }}>
                <span style={{ flex: "1 1 240px", minWidth: 0, fontSize: 13, color: "var(--rpc-text-primary)" }}>
                  {s.setSlug ? (
                    <Link href={`/panini-blockchain/set/${encodeURIComponent(s.setSlug)}`} prefetch={false} style={{ color: "inherit" }}>{s.setName}</Link>
                  ) : s.setName}
                  <span style={{ ...muted, marginLeft: 6 }}>{s.productName ?? `Product ${s.productSetId}`} · {s.players} players</span>
                </span>
                <span style={{ fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--rpc-red-text)" }}>
                  needs {s.missingPlayer}
                  {buy ? (
                    <a href={buy} target="_blank" rel="noopener noreferrer" style={{ marginLeft: 8, color: "var(--rpc-text-secondary)" }}>on Panini ↗</a>
                  ) : null}
                </span>
              </li>
            )
          })}
        </ul>
      ) : null}
      {summary.sets.length > SHOWN ? (
        <button type="button" onClick={() => setAll((v) => !v)} aria-expanded={all}
          style={{ marginTop: 8, background: "transparent", border: "1px solid var(--rpc-border)", borderRadius: 4, padding: "5px 10px", fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--rpc-text-secondary)", cursor: "pointer" }}>
          {all ? "Show fewer" : `Show all ${summary.sets.length}`}
        </button>
      ) : null}
      <div style={{ ...muted, marginTop: 8 }}>
        Sets of 5+ players, counted once a day from Panini&rsquo;s serial pages, so counts are at least what is shown and can trail a recent buy or sale.
      </div>
    </div>
  )
}
