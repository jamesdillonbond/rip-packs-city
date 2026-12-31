"use client"

// SaleSummaryTiles: what this wallet sold in the last 30 days and what it made, above Transaction History (2026-12-31).
// `version` changes when the wallet's history does, so a new sale updates the total without a reload.

import { useEffect, useState } from "react"
import { fmtUsd } from "@/lib/dashboard/format"
import { SALE_PROFIT_TITLE } from "@/lib/wallet/sale-costs"
import type { SaleSummary } from "@/lib/wallet/sale-summary"

const count = (n: number) => n.toLocaleString("en-US")

/** NULL = the read failed. */
async function readSummary(wallet: string): Promise<SaleSummary | null> {
  try {
    const res = await fetch("/api/wallet/transaction-history?" + new URLSearchParams({ wallet, summary: "1" }).toString(), { cache: "no-store" })
    return res.ok ? (await res.json())?.summary ?? null : null
  } catch {
    return null
  }
}

export default function SaleSummaryTiles({ wallet, version }: { wallet: string; version: number }) {
  const [state, setState] = useState<{ wallet: string; summary: SaleSummary | null } | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let current = true
    void readSummary(wallet).then((summary) => {
      // A failed refresh keeps the figures already shown for this wallet.
      if (current) setState((prev) => (!summary && prev?.wallet === wallet && prev.summary ? prev : { wallet, summary }))
    })
    return () => { current = false }
  }, [wallet, version, attempt])

  if (!state || state.wallet !== wallet) return null
  const retry = <button type="button" className="rpc-chip" onClick={() => setAttempt((n) => n + 1)}>Try again</button>
  const note = { fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--rpc-text-secondary)", display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" } as const
  if (!state.summary) return <div role="status" style={note}><span>Your 30-day sales total didn&apos;t load.</span>{retry}</div>

  const s = state.summary
  if (s.sales === 0) return null
  const profit = s.profit_usd
  const tiles: Array<{ label: string; value: string; tint?: string; title?: string }> = [
    { label: s.capped ? `Newest ${count(s.sales)} sales` : "Sold in 30 days", value: fmtUsd(s.sold_usd) },
  ]
  if (!s.capped) tiles.push({ label: "Sales", value: count(s.sales) })
  if (profit != null && s.priced) {
    tiles.push({
      label: s.priced < s.sales ? `Profit on ${count(s.priced)} with a known cost` : "Profit",
      value: (profit < 0 ? "−" : "+") + fmtUsd(Math.abs(profit)),
      tint: profit < 0 ? "var(--rpc-danger-text)" : "var(--rpc-success-text)",
      title: SALE_PROFIT_TITLE,
    })
  }
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <section aria-label="Sales in the last 30 days" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 10 }}>
        {tiles.map((t) => (
          <div key={t.label} className="rpc-card" title={t.title} style={{ padding: "12px 14px" }}>
            <div style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--rpc-text-muted)", letterSpacing: "0.12em", textTransform: "uppercase" }}>{t.label}</div>
            <div style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 24, lineHeight: 1.1, color: t.tint ?? "var(--rpc-text-primary)", marginTop: 4 }}>{t.value}</div>
          </div>
        ))}
      </section>
      {s.costs_failed && <div role="status" style={note}><span>Your profit didn&apos;t load.</span>{retry}</div>}
    </div>
  )
}
