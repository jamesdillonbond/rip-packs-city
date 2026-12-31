"use client"

// WalletSoldMomentsView — the "Sold" body under the Collection tab's
// Moments sub-toggle (Trevor 2026-07-18: "for Moments have Owned and Sold").
//
// Owned is the existing wmc-backed grid; this is its counterpart: the moments
// this wallet has SOLD, newest first, with art / title / set / serial / sale
// price / buyer.
//
// Data: the existing (tested) /api/wallet/transaction-history?kind=sells,
// which wraps SECDEF get_wallet_transaction_history. No new backend surface.
//
// TWO HONEST CONSTRAINTS, both surfaced in the UI rather than hidden:
//  1. That route gates on a VERIFIED saved wallet (saved_wallets.verified_at),
//     exactly like pack P&L — so this is an own-wallet view. A 401/403 renders
//     a sign-in / verify CTA, not an error.
//  2. The RPC has no collection parameter, so we filter by collection_slug
//     client-side. ⚠ 2026-11-14: one 200-row page is NOT "essentially every
//     wallet" — `kind=sells` also returns `pack_sell` rows (the founder's wallet:
//     502 pack sells, 42 moment sells), so a pack seller's 200 newest sells could
//     all be packs or another collection, and the board then said "No moments
//     sold … in NFL All Day" with $0.00 proceeds out of a partial list. Now: pack
//     rows are dropped (momentSellsOnly), every page is read up to MAX_PAGES, and
//     when the cap is hit the tiles are marked as a floor and the empty state
//     says what was searched instead of concluding.

import Link from "next/link"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useSearchParams } from "next/navigation"
import { getOwnerKey } from "@/lib/owner-key"
import { getCollection, toDbSlug, fromDbSlug } from "@/lib/collections"
import { proxyIpfsImageUrl } from "@/lib/ipfs-media"
import {
  fmtSoldUsd,
  relativeSaleTime,
  shortSellerAddr,
  filterSoldEventsByCollection,
  sumSoldProceeds,
  momentSellsOnly,
  soldListComplete,
} from "@/lib/collection-sold-moments-format"
import { accentText } from "@/lib/accent-text"
import { SALE_PROFIT_TITLE, saleCostText, saleProfit, type SaleCost } from "@/lib/wallet/sale-costs"

const mono = "var(--font-mono)"
const display = "var(--font-display)"
const FETCH_LIMIT = 200 // the route's per-page cap
// 10 pages = the 2,000 most recent sells. Pages are read in sequence, so a
// typical wallet (< 200 sells) still costs one request.
const MAX_PAGES = 10

interface SellEvent {
  kind: string
  nft_id: string | null
  title: string | null
  subtitle: string | null
  thumbnail_url: string | null
  serial_number: number | null
  amount_usd: number | null
  currency: string | null
  occurred_at: string | null
  counterparty: string | null
  collection_slug: string | null
  /** What the wallet paid. Absent = it could not be read. */
  cost?: SaleCost | null
}

interface TxHistory {
  /** Some costs could not be read, so a blank one is not "not on file". */
  costsFailed: boolean
  events: SellEvent[]
  total_count: number | null
  /** Every sale the wallet has was read (not cut off by MAX_PAGES). */
  complete: boolean
}

export default function WalletSoldMomentsView({ collection, wallet: walletProp, walletPending = false }: { collection: string; wallet?: string | null; walletPending?: boolean }) {
  const searchParams = useSearchParams()
  const accent = getCollection(collection)?.accent ?? "var(--rpc-red)"
  // Resolve the canonical DB slug ("nba_top_shot") the RPC emits. `collection` is
  // normally the URL slug ("nba-top-shot"), but accept it ALREADY being the DB
  // slug too (fromDbSlug resolves it) so a mis-passed form can't silently zero the
  // board. Null only when the collection is genuinely unrecognizable.
  const dbSlug = toDbSlug(collection) ?? (fromDbSlug(collection) ? collection : null)

  const [wallet, setWallet] = useState<string | null>(null)
  const [data, setData] = useState<TxHistory | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [authRequired, setAuthRequired] = useState(false)
  // 401 = signed out; 403 = signed in, but this wallet is not saved on the account.
  const [notYourWallet, setNotYourWallet] = useState(false)

  useEffect(() => {
    // 2026-11-07: the BINDER's wallet first. This view used to re-derive its own from
    // ?wallet= or the device key, so a signed-in collector whose saved wallet the
    // Moments tab had just loaded saw the Packs tab ask for a DIFFERENT wallet (this
    // device's old key) — and, 403'd on it, read "Sign in" while signed in.
    const fromUrl = searchParams.get("wallet") || searchParams.get("address")
    const owner = getOwnerKey()
    if (walletPending) return // the binder is still resolving the account's saved wallet
    const resolved = (walletProp || fromUrl || owner || "").trim().toLowerCase()
    setWallet(resolved && resolved.startsWith("0x") ? resolved : null)
  }, [searchParams, walletProp, walletPending])

  // A response for a wallet the view has since moved off must not land.
  const loadSeq = useRef(0)

  const load = useCallback(async () => {
    const seq = ++loadSeq.current
    const current = () => seq === loadSeq.current
    if (!wallet) { setData(null); return }
    setLoading(true)
    setError(null)
    setAuthRequired(false)
    setNotYourWallet(false)
    try {
      const events: SellEvent[] = []
      let total: number | null = null
      let lastPageShort = false
      let costsFailed = false
      for (let page = 0; page < MAX_PAGES; page++) {
        const res = await fetch(
          "/api/wallet/transaction-history?" +
            new URLSearchParams({ wallet, kind: "sells", limit: String(FETCH_LIMIT), offset: String(page * FETCH_LIMIT), pack_costs: "0" }).toString(),
          { cache: "no-store" },
        )
        if (!current()) return
        if (res.status === 401 || res.status === 403) {
          setAuthRequired(res.status === 401)
          setNotYourWallet(res.status === 403)
          setData(null)
          return
        }
        const json = await res.json().catch(() => null)
        if (!current()) return
        // A 200 whose body did not parse is a FAILED read, not an empty history —
        // it used to render "No moments sold from this wallet" and $0.00 (2026-11-02).
        // A later page failing fails the whole read: a partial list is not the answer.
        if (!res.ok || json == null) {
          setError(json?.error ?? "Failed to load sold moments")
          setData(null)
          return
        }
        const pageEvents: SellEvent[] = Array.isArray(json.events) ? json.events : []
        events.push(...pageEvents)
        if (json.costs_failed === true) costsFailed = true
        if (typeof json.total_count === "number") total = json.total_count
        lastPageShort = pageEvents.length < FETCH_LIMIT
        if (soldListComplete(events.length, total, lastPageShort)) break
      }
      setData({ events, costsFailed, total_count: total, complete: soldListComplete(events.length, total, lastPageShort) })
    } catch (err) {
      if (!current()) return
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      if (current()) setLoading(false)
    }
  }, [wallet])

  useEffect(() => { load() }, [load])

  // Collection filter is client-side (the RPC takes no collection param). Accept
  // either identifier form (DB slug or raw prop) and TRIM the event value, so a
  // slug-form or stray-whitespace mismatch can't drop every real row — matching
  // the sibling WalletPacksView's two-form comparison. Both members of `accept`
  // are THIS collection's own identifiers, so this never leaks another
  // collection's sales onto the board. When the collection is unresolvable
  // (dbSlug null), fall back to showing everything (documented) rather than nothing.
  const rows = useMemo(() => {
    return filterSoldEventsByCollection(momentSellsOnly(data?.events ?? []), dbSlug, collection)
  }, [data, dbSlug, collection])

  // Diagnostic: if the fetch returned events but the filter zeroed them out,
  // surface dbSlug + the raw prop + a sample of event slugs side-by-side in the
  // console, so a slug mismatch is visible rather than a silent empty board.
  useEffect(() => {
    if (!loading && (data?.events?.length ?? 0) > 0 && rows.length === 0) {
      console.warn("[WalletSoldMomentsView] filtered to 0 rows", {
        dbSlug,
        collection,
        sampleEventSlugs: Array.from(
          new Set((data?.events ?? []).map((e) => e.collection_slug)),
        ).slice(0, 5),
      })
    }
  }, [loading, data, rows.length, dbSlug, collection])

  const totalProceeds = useMemo(() => sumSoldProceeds(rows), [rows])
  // Profit covers only the sales whose cost is a known dollar amount; the tile says how many that is.
  const profit = useMemo(() => {
    const known = rows.map(saleProfit).filter((p): p is number => p != null)
    return { n: known.length, usd: known.reduce((a, b) => a + b, 0) }
  }, [rows])
  const signed = (n: number) => (n < 0 ? "−" : "+") + fmtSoldUsd(Math.abs(n))
  const profitTint = (n: number) => (n < 0 ? "var(--rpc-danger-text)" : "var(--rpc-success-text)")

  // Cut off at MAX_PAGES: the count and proceeds are a floor, and "none" is not known.
  const truncated = data != null && !data.complete
  const floor = truncated ? "+" : ""
  const label = getCollection(collection)?.label ?? "this collection"

  if (walletPending && !wallet) {
    return (
      <div className="rpc-card rpc-mono" role="status" style={{ padding: 24, fontSize: 12, color: "var(--rpc-text-muted)" }}>
        Loading your wallet…
      </div>
    )
  }

  if (!wallet) {
    return (
      <div className="rpc-card" style={{ padding: 32, textAlign: "center", display: "flex", flexDirection: "column", gap: 12, alignItems: "center" }}>
        <div style={{ fontSize: 30, color: "var(--rpc-text-muted)" }}>💸</div>
        <div className="rpc-heading" style={{ fontSize: 16 }}>Moments you&apos;ve sold</div>
        <div className="rpc-mono" style={{ fontSize: 12, color: "var(--rpc-text-muted)", maxWidth: 460, lineHeight: 1.7 }}>
          Search a wallet to see the moments it has sold in {label}.
        </div>
      </div>
    )
  }

  if (notYourWallet) {
    return (
      <div className="rpc-card" style={{ padding: 32, textAlign: "center", display: "flex", flexDirection: "column", gap: 12, alignItems: "center" }}>
        <div style={{ fontSize: 30, color: "var(--rpc-text-muted)" }}>🔒</div>
        <div className="rpc-heading" style={{ fontSize: 16 }}>Sale history is for your own wallet</div>
        <div className="rpc-mono" style={{ fontSize: 12, color: "var(--rpc-text-muted)", maxWidth: 460, lineHeight: 1.7 }}>
          This wallet isn&apos;t the one saved on your account, so its sale history stays private.
        </div>
        <Link href="/dashboard" className="rpc-chip" style={{ marginTop: 4, color: accentText(accent), borderColor: accent }}>Your saved wallet →</Link>
      </div>
    )
  }

  if (authRequired) {
    return (
      <div className="rpc-card" style={{ padding: 32, textAlign: "center", display: "flex", flexDirection: "column", gap: 12, alignItems: "center" }}>
        <div style={{ fontSize: 30, color: "var(--rpc-text-muted)" }}>🔒</div>
        <div className="rpc-heading" style={{ fontSize: 16 }}>Sign in to see sold moments</div>
        <div className="rpc-mono" style={{ fontSize: 12, color: "var(--rpc-text-muted)", maxWidth: 460, lineHeight: 1.7 }}>
          Sale history is part of your personal dashboard — it&apos;s available for wallets verified on your
          own account.
        </div>
        <Link prefetch={false} href="/login" className="rpc-chip" style={{ marginTop: 4, color: accentText(accent), borderColor: accent }}>Sign in →</Link>
      </div>
    )
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10 }}>
        <div className="rpc-card" style={{ padding: "12px 14px" }}>
          <div style={{ fontFamily: mono, fontSize: 10, color: "var(--rpc-text-muted)", letterSpacing: "0.12em", textTransform: "uppercase" }}>Moments sold</div>
          <div style={{ fontFamily: display, fontWeight: 800, fontSize: 26, lineHeight: 1.1, color: "var(--rpc-text-primary)", marginTop: 4 }}>
            {loading || error ? "—" : rows.length.toLocaleString("en-US") + floor}
          </div>
        </div>
        <div className="rpc-card" style={{ padding: "12px 14px" }}>
          <div style={{ fontFamily: mono, fontSize: 10, color: "var(--rpc-text-muted)", letterSpacing: "0.12em", textTransform: "uppercase" }}>Total proceeds</div>
          <div style={{ fontFamily: display, fontWeight: 800, fontSize: 26, lineHeight: 1.1, color: "var(--rpc-success-text)", marginTop: 4 }}>
            {loading || error ? "—" : fmtSoldUsd(totalProceeds) + floor}
          </div>
        </div>
        {!loading && !error && profit.n > 0 && (
          <div className="rpc-card" style={{ padding: "12px 14px" }} title={SALE_PROFIT_TITLE}>
            <div style={{ fontFamily: mono, fontSize: 10, color: "var(--rpc-text-muted)", letterSpacing: "0.12em", textTransform: "uppercase" }}>
              {profit.n < rows.length ? `Profit on ${profit.n.toLocaleString("en-US")} with a known cost` : "Profit"}
            </div>
            <div style={{ fontFamily: display, fontWeight: 800, fontSize: 26, lineHeight: 1.1, color: profitTint(profit.usd), marginTop: 4 }}>
              {signed(profit.usd)}
            </div>
          </div>
        )}
      </section>

      <section className="rpc-card" style={{ padding: 0, overflow: "hidden" }}>
        {!loading && !error && data?.costsFailed && (
          <div role="status" style={{ padding: "10px 14px", borderBottom: "1px solid var(--rpc-border)", fontFamily: mono, fontSize: 11, color: "var(--rpc-text-secondary)", display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <span>Some of what you paid didn&apos;t load.</span>
            <button type="button" className="rpc-chip" onClick={() => { void load() }}>Try again</button>
          </div>
        )}
        {loading ? (
          <div style={{ padding: 24, textAlign: "center", fontFamily: mono, fontSize: 12, color: "var(--rpc-text-muted)" }}>Loading sold moments…</div>
        ) : error ? (
          <div style={{ padding: 16, fontFamily: mono, fontSize: 12, color: "var(--rpc-danger-text)" }}>{error}</div>
        ) : rows.length === 0 ? (
          <div style={{ padding: 26, textAlign: "center", fontFamily: mono, fontSize: 12, color: "var(--rpc-text-muted)" }}>
            {truncated
              ? <>No moment sales in {label} among this wallet&apos;s {(data?.events.length ?? 0).toLocaleString("en-US")} most recent sales; older ones were not loaded.</>
              : <>No moments sold from this wallet in {label}.</>}
          </div>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", minWidth: 780, borderCollapse: "collapse", fontFamily: mono, fontSize: 11 }}>
              <thead>
                <tr style={{ borderBottom: "1px solid var(--rpc-border)", color: "var(--rpc-text-muted)", textTransform: "uppercase", letterSpacing: "0.1em", fontSize: 9 }}>
                  <th scope="col" style={{ padding: "9px 12px", textAlign: "left", fontWeight: 700 }}>Moment</th>
                  <th scope="col" style={{ padding: "9px 12px", textAlign: "left", fontWeight: 700 }}>Serial</th>
                  <th scope="col" style={{ padding: "9px 12px", textAlign: "left", fontWeight: 700 }}>When</th>
                  <th scope="col" style={{ padding: "9px 12px", textAlign: "left", fontWeight: 700 }}>Buyer</th>
                  <th scope="col" style={{ padding: "9px 12px", textAlign: "right", fontWeight: 700 }}>Paid</th>
                  <th scope="col" style={{ padding: "9px 12px", textAlign: "right", fontWeight: 700 }}>Sold for</th>
                  <th scope="col" title={SALE_PROFIT_TITLE} style={{ padding: "9px 12px", textAlign: "right", fontWeight: 700 }}>Profit</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => {
                  const p = saleProfit(r)
                  return (
                  <tr key={`${r.nft_id ?? "row"}-${i}`} style={{ borderBottom: "1px solid var(--rpc-border)" }}>
                    <td style={{ padding: "9px 12px" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                        <span style={{ width: 52, height: 52, borderRadius: 6, background: "var(--rpc-surface-hover)", overflow: "hidden", flexShrink: 0, display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: 18, color: "var(--rpc-text-muted)" }}>
                          {r.thumbnail_url ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={proxyIpfsImageUrl(r.thumbnail_url, 160) ?? undefined} alt="" width={52} height={52} style={{ objectFit: "cover", width: 52, height: 52 }} />
                          ) : (
                            <span aria-hidden>🏀</span>
                          )}
                        </span>
                        <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                          <span style={{ fontFamily: display, fontWeight: 700, fontSize: 12, color: "var(--rpc-text-primary)" }}>
                            {r.title ?? `Moment #${r.nft_id ?? "—"}`}
                          </span>
                          {r.subtitle && (
                            <span style={{ fontSize: 10, color: "var(--rpc-text-muted)" }}>{r.subtitle}</span>
                          )}
                        </span>
                      </div>
                    </td>
                    <td style={{ padding: "9px 12px", color: "var(--rpc-text-secondary)" }}>
                      {r.serial_number != null ? `#${r.serial_number}` : "—"}
                    </td>
                    <td style={{ padding: "9px 12px", color: "var(--rpc-text-secondary)" }}>{relativeSaleTime(r.occurred_at)}</td>
                    <td style={{ padding: "9px 12px", color: "var(--rpc-text-secondary)" }}>{shortSellerAddr(r.counterparty)}</td>
                    <td style={{ padding: "9px 12px", textAlign: "right", color: "var(--rpc-text-secondary)" }}>
                      {r.cost?.kind === "paid" && r.cost.usd != null ? fmtSoldUsd(r.cost.usd) : saleCostText(r.cost, fmtSoldUsd) ?? "—"}
                    </td>
                    <td style={{ padding: "9px 12px", textAlign: "right", fontFamily: display, fontWeight: 700, color: "var(--rpc-text-primary)" }}>
                      {fmtSoldUsd(r.amount_usd)}
                    </td>
                    <td style={{ padding: "9px 12px", textAlign: "right", fontFamily: display, fontWeight: 700, color: p == null ? "var(--rpc-text-muted)" : profitTint(p) }}>
                      {p == null ? "—" : signed(p)}
                    </td>
                  </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}

        {truncated && (
          <div style={{ padding: "10px 14px", borderTop: "1px solid var(--rpc-border)", fontFamily: mono, fontSize: 11, color: "var(--rpc-text-muted)" }}>
            Read the {(data?.events.length ?? 0).toLocaleString("en-US")} most recent sales across all collections
            {data?.total_count != null ? <>; this wallet has {data.total_count.toLocaleString("en-US")} in all</> : null}. Older sales are not counted above.
          </div>
        )}

        {/* Coverage disclosure — REQUIRED, do not drop. A "Sold" list that looks
            complete but isn't is worse than no list. `sales` only carries
            buyer/seller for rows ingested by the ON-CHAIN indexer; the bulk of
            history came from the Dapper studio-platform backfills, which carry
            price/edition/serial but NO wallet addresses. Measured 2026-07-18:
            counterparty coverage is 20.9% of NBA Top Shot sales (2.96M rows),
            12.1% All Day, 0.2% Golazos, ~0% UFC Strike. So this list is a
            LOWER BOUND — older sales legitimately go missing. */}
        {!loading && !error && (
          <div style={{ padding: "10px 14px", borderTop: "1px solid var(--rpc-border)", fontFamily: mono, fontSize: 10, color: "var(--rpc-text-muted)", lineHeight: 1.6 }}>
            Shows sales where the seller was recorded on-chain. Much of the historical sales record was
            imported with price and edition but no wallet addresses, so sales you made before RPC indexed
            your wallet — or on a venue we only have summary data for — won&apos;t appear here yet. Treat this
            as a lower bound, not a complete sale history.
          </div>
        )}
      </section>
    </div>
  )
}
