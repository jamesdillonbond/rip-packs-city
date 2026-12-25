"use client"

// components/candy/CandySealedPacks.tsx
//
// The sealed Candy packs a wallet holds, every product (2026-12-24): the Binder and the Packs tab.
// `quiet` (the Binder) shows nothing until there is a pack to show; the Packs tab answers in words either way.
// HONESTY: a failed read says so in both places. Zero is worded as what RPC has seen, not as a fact about the wallet.

import Link from "next/link"
import { useEffect, useState } from "react"
import { fetchJson } from "@/lib/analytics/fetch-json"
import { scrollRegion } from "@/lib/a11y/scroll-region"
import { toWalletSealedPacks, type WalletSealedPacks, type WalletSealedProduct } from "@/lib/candy/wallet-sealed-packs"

const n = (v: number) => v.toLocaleString("en-US")
const usd = (v: number) => "$" + v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const plural = (v: number, one: string) => `${n(v)} ${one}${v === 1 ? "" : "s"}`

/** A long list must not bury what is under it. */
const FIRST_ROWS = 6
/** The name column is narrow on a phone: eight numbers made one pack a third of a screen (12-24). */
const FIRST_SERIALS = 3

type State = { wallet: string; data: WalletSealedPacks | null }

function serialText(p: WalletSealedProduct): string | null {
  if (p.serials.length === 0) return null
  const shown = p.serials.slice(0, FIRST_SERIALS).map((s) => `#${n(s)}`).join(", ")
  return p.packs > FIRST_SERIALS ? `${shown} and ${n(p.packs - Math.min(FIRST_SERIALS, p.serials.length))} more` : shown
}

export default function CandySealedPacks({ wallet, quiet = false }: { wallet: string; quiet?: boolean }) {
  const [state, setState] = useState<State | null>(null)
  const [all, setAll] = useState(false)
  useEffect(() => {
    let cancelled = false
    fetchJson<unknown>(`/api/candy-sealed-packs?wallet=${encodeURIComponent(wallet)}`).then((r) => {
      if (!cancelled) setState({ wallet, data: r.ok ? toWalletSealedPacks(r.json) : null })
    })
    return () => {
      cancelled = true
    }
  }, [wallet])

  // An answer for another wallet is not this wallet's answer.
  const current = state?.wallet === wallet ? state : null
  if (!current) return quiet ? null : <p className="rpc-cp-note" role="status">Loading sealed packs…</p>
  if (!current.data) {
    return (
      <p className="rpc-cp-note" role="status" data-testid="candy-sealed-packs-failed">
        Couldn&rsquo;t load this wallet&rsquo;s sealed packs just now. That is a problem on our side; it does not mean there are none.
      </p>
    )
  }
  const { packs, products } = current.data
  if (products.length === 0) {
    return quiet ? null : (
      <p className="rpc-cp-note" data-testid="candy-sealed-packs-empty">
        RPC has seen no sealed Candy pack in this wallet.
      </p>
    )
  }
  const showTypical = products.some((p) => p.typicalUsd !== null)
  const shown = all ? products : products.slice(0, FIRST_ROWS)
  const table = (
    <>
      <p className="rpc-cp-note" style={{ marginTop: 0 }}>
        {plural(packs, "sealed pack")} from {plural(products.length, "Candy collection")}.
      </p>
      <div className="rpc-cp-scroll" {...scrollRegion("Sealed Candy packs")}>
        <table className="rpc-cp-table">
          <thead>
            <tr>
              <th scope="col">Pack</th>
              {showTypical ? <th scope="col">Typical pack</th> : null}
              <th scope="col">Lowest ask</th>
              <th scope="col">Last sale</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((p) => {
              const serials = serialText(p)
              return (
                <tr key={p.name}>
                  <th scope="row">
                    {p.setSlug ? (
                      <Link prefetch={false} href={`/candy-mlb/set/${encodeURIComponent(p.setSlug)}`} style={{ color: "inherit" }}>
                        {p.name}
                      </Link>
                    ) : (
                      p.name
                    )}
                    <span className="rpc-cp-sub" style={{ display: "block" }}>
                      {n(p.packs)} held{p.listed > 0 ? `, ${p.listed === p.packs ? (p.packs === 1 ? "listed" : "all listed") : `${n(p.listed)} listed`}` : ""}
                      {serials ? ` · ${serials}` : ""}
                    </span>
                  </th>
                  {showTypical ? <td>{p.typicalUsd === null ? "—" : usd(p.typicalUsd)}</td> : null}
                  <td>{p.asks === null ? "—" : p.asks === 0 ? "none" : p.lowestAskUsd === null ? `${n(p.asks)} listed` : usd(p.lowestAskUsd)}</td>
                  <td>{p.lastSaleUsd === null ? "—" : usd(p.lastSaleUsd)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {products.length > FIRST_ROWS ? (
        <button type="button" className="rpc-pill" aria-expanded={all} onClick={() => setAll((v) => !v)} style={{ marginTop: 10 }}>
          {all ? "Show fewer" : `Show all ${n(products.length)}`}
        </button>
      ) : null}
      <p className="rpc-cp-note">Sealed packs are not counted in this wallet&rsquo;s card total or value. A dash means RPC has no figure yet.{showTypical ? " Half of those packs hold at least the typical figure, at RPC’s prices." : ""}</p>
    </>
  )
  if (!quiet) return <div data-testid="candy-sealed-packs">{table}</div>
  return (
    <section data-testid="candy-sealed-packs" className="rpc-card" style={{ padding: "16px 20px", marginBottom: 16 }}>
      <h2 className="rpc-label" style={{ margin: "0 0 8px" }}>Sealed packs</h2>
      {table}
    </section>
  )
}
