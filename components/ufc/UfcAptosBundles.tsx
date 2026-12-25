"use client"

// components/ufc/UfcAptosBundles.tsx
//
// UFC Strike's Sniper: the bundles for sale on Aptos, best value first, each opening to what is inside (2026-12-24).
// Data, shape and states: lib/ufc-aptos-bundles.ts + /api/ufc/bundles.
//   loading → nothing · read failed → one muted line · none, or the listings book is behind → nothing ·
//   bundles → FIRST_BUNDLES rows, the rest behind one button (it sits above the deals and must not bury them)

import { useEffect, useState } from "react"
import Link from "next/link"
import { editionHref } from "@/lib/entity-href"
import { bundleExplorerUrl, bundleSavingPct, bundleSinglesLine, bundleUsd, parseUfcBundles, type UfcBundle } from "@/lib/ufc-aptos-bundles"

export const FIRST_BUNDLES = 2

type State = { s: "loading" } | { s: "failed" } | { s: "ok"; bundles: UfcBundle[] }

const BUTTON = { background: "none", border: "1px solid var(--rpc-border)", borderRadius: 6, padding: "6px 10px", fontSize: "var(--text-xs)", color: "var(--rpc-text-secondary)", cursor: "pointer", minHeight: 32 } as const

function BundleRow({ b }: { b: UfcBundle }) {
  const [open, setOpen] = useState(false)
  const saving = bundleSavingPct(b)
  return (
    <div data-testid="ufc-bundle" style={{ padding: "10px 0", borderTop: "1px solid var(--rpc-border)" }}>
      <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: "var(--text-sm)", color: "var(--rpc-text-primary)" }}>
            {b.moments} Moments
            {saving != null && <span style={{ marginLeft: 8, fontSize: "var(--text-xs)", fontWeight: 700, color: "var(--rpc-success-text)" }}>{saving}% less</span>}
          </div>
          <div className="rpc-mono" style={{ fontSize: 11, color: "var(--rpc-text-muted)", lineHeight: 1.5 }}>
            {bundleSinglesLine(b)}{b.fromStore ? " · from the UFC Strike store" : ""}
          </div>
        </div>
        <div className="rpc-mono" style={{ textAlign: "right", flexShrink: 0 }}>
          <div style={{ fontSize: "var(--text-sm)", fontWeight: 700, color: "var(--rpc-text-primary)" }}>≈{bundleUsd(b.priceUsd)}</div>
          {b.priceApt != null && <div style={{ fontSize: 10, color: "var(--rpc-text-muted)" }}>{b.priceApt.toLocaleString("en-US", { maximumFractionDigits: 2 })} APT</div>}
        </div>
      </div>
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="rpc-mono" style={{ ...BUTTON, marginTop: 8 }}>
        {open ? "Hide" : "What's inside"}
      </button>
      {open && (
        <>
          <ul style={{ listStyle: "none", margin: "8px 0 0", padding: 0 }}>
            {b.items.map((i, n) => {
              const name = `${i.player ?? "UFC Strike Moment"}${i.serial != null ? ` #${i.serial}` : ""}`
              return (
                <li key={`${i.editionKey ?? ""}-${i.serial ?? n}`} style={{ display: "flex", gap: 10, padding: "4px 0", fontSize: "var(--text-xs)" }}>
                  <div style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "var(--rpc-text-primary)" }}>
                    {i.editionKey ? <Link href={editionHref("ufc", i.editionKey, i.editionKey)} prefetch={false} style={{ color: "inherit" }}>{name}</Link> : name}
                    {i.setName && <span style={{ color: "var(--rpc-text-muted)" }}> · {i.setName}</span>}
                  </div>
                  <span className="rpc-mono" style={{ flexShrink: 0, color: "var(--rpc-text-secondary)" }}>{i.singleUsd != null ? bundleUsd(i.singleUsd) : "not listed"}</span>
                </li>
              )
            })}
          </ul>
          <a href={bundleExplorerUrl(b.listing)} target="_blank" rel="noopener noreferrer" className="rpc-mono" style={{ display: "inline-block", marginTop: 6, fontSize: 11, color: "var(--rpc-text-secondary)" }}>
            This listing on the Aptos explorer ↗
          </a>
        </>
      )}
    </div>
  )
}

export default function UfcAptosBundles({ accent }: { accent: string }) {
  const [state, setState] = useState<State>({ s: "loading" })
  const [showAll, setShowAll] = useState(false)

  useEffect(() => {
    let cancelled = false
    fetch("/api/ufc/bundles")
      .then(async (r) => {
        if (!r.ok) throw new Error(String(r.status))
        const parsed = parseUfcBundles(((await r.json()) as { bundles?: unknown })?.bundles)
        if (!cancelled) setState(parsed.ok ? { s: "ok", bundles: parsed.data.current ? parsed.data.bundles : [] } : { s: "failed" })
      })
      .catch(() => { if (!cancelled) setState({ s: "failed" }) })
    return () => { cancelled = true }
  }, [])

  if (state.s === "loading") return null
  if (state.s === "failed") {
    return (
      <p className="rpc-mono" data-testid="ufc-bundles-unavailable" style={{ margin: "0 0 12px", fontSize: "var(--text-xs)", color: "var(--rpc-text-muted)" }}>
        Couldn{"’"}t load UFC Strike{"’"}s bundles right now.
      </p>
    )
  }
  const { bundles } = state
  if (bundles.length === 0) return null
  const shown = showAll ? bundles : bundles.slice(0, FIRST_BUNDLES)
  return (
    <section className="rpc-card" style={{ padding: "14px 16px", marginBottom: 12 }} data-testid="ufc-bundles">
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
        <div style={{ width: 6, height: 6, borderRadius: "50%", background: accent }} />
        <h2 className="rpc-label" style={{ margin: 0 }}>Bundles for sale</h2>
      </div>
      <p className="rpc-mono" style={{ margin: "0 0 8px", fontSize: "var(--text-xs)", color: "var(--rpc-text-muted)", lineHeight: 1.5 }}>
        Several Moments for one price, paid in APT. Compared with the cheapest single listing of each Moment inside.
      </p>
      {shown.map((b) => <BundleRow key={b.listing} b={b} />)}
      {bundles.length > FIRST_BUNDLES && (
        <button type="button" onClick={() => setShowAll((v) => !v)} className="rpc-mono" style={{ ...BUTTON, marginTop: 8 }}>
          {showAll ? "Show less" : `Show all ${bundles.length}`}
        </button>
      )}
    </section>
  )
}
