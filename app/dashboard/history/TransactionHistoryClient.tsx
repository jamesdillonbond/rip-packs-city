"use client"

// app/dashboard/history/page.tsx
//
// Unified transaction history — one reverse-chronological timeline of pack
// buys, pack opens, moment buys, moment pulls, and moment sells for the user's
// saved wallets. Auth-gated via proxy.ts + the /dashboard layout (noindex).
// Wallets resolve via /api/profile/saved-wallets (every saved wallet — 09-06, #59); the timeline
// comes from /api/wallet/transaction-history, which wraps the wallet-agnostic
// SECDEF RPC get_wallet_transaction_history.
//
// Kind tabs: All / Packs / Buys / Sells / Pulls. "All" shows pack opens
// summarized (moments_pulled badge) but not the individual pulled moments — the
// "Pulls" tab surfaces those, so a pack open is never double-counted.

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import DashboardTabs from "@/components/dashboard/DashboardTabs"
import SaleSummaryTiles from "@/components/dashboard/SaleSummaryTiles"
import { useQuietRefresh } from "@/lib/hooks/use-quiet-refresh"
import { fmtUsd, relativeTime, truncAddr } from "@/lib/dashboard/format"
import { currencySuffix } from "@/lib/usd-format"
import { storePriceText } from "@/lib/dashboard/store-price"
import { SALE_PROFIT_TITLE, saleCostText, saleProfit, type SaleCost } from "@/lib/wallet/sale-costs"
import Link from "next/link"
import { DB_SLUG_TO_SLUG } from "@/lib/collections"
import { proxyIpfsImageUrl } from "@/lib/ipfs-media"
import {
  fetchVerifiedWallets,
  VERIFIED_WALLETS_UNAVAILABLE,
  type VerifiedWallet as SavedWallet,
} from "@/lib/wallet/verified-wallets"
import { ownLookup } from "@/lib/safe-lookup"
import { accentText } from "@/lib/accent-text"

const condensedFont = "var(--font-display)"
const monoFont = "var(--font-mono)"
const ACCENT_RED = "var(--rpc-red, #E03A2F)"
const RED_FILL = "var(--rpc-red-fill, #D93529)" // under white label text (AA, 2026-11-07)

type Kind = "pack_buy" | "pack_open" | "pack_sell" | "moment_buy" | "moment_pull" | "moment_sell" | "moment_send"

interface TxEvent {
  kind: Kind
  occurred_at: string | null
  collection_id: string
  collection_slug: string
  collection_name: string
  title: string
  subtitle: string | null
  thumbnail_url: string | null
  amount_usd: number | null
  currency: string | null
  counterparty: string | null
  method: string | null
  /** A rewards store purchase: how many Trade Tickets or points it took. */
  store_price?: number | string | null
  store_currency?: string | null
  moments_pulled: number | null
  serial_number: number | null
  nft_id: string | null
  pack_nft_id: string | null
  dist_id: string | null
  /** Sell rows only: what the wallet paid. Absent = it could not be read (see costs_failed). */
  cost?: SaleCost | null
}

interface HistoryResponse {
  wallet: string
  kind_filter: string
  limit: number
  offset: number
  total_count: number
  events: TxEvent[]
  costs_failed?: boolean
  computed_at?: string
  error?: string
}

type FilterKey = "all" | "packs" | "buys" | "sells" | "pulls"

const FILTER_OPTIONS: Array<{ key: FilterKey; label: string }> = [
  { key: "all", label: "All" },
  { key: "packs", label: "Packs" },
  { key: "buys", label: "Buys" },
  { key: "sells", label: "Sells" },
  { key: "pulls", label: "Pulls" },
]

const PAGE_SIZE = 50

// Per-kind presentation. `verb` is the timeline label; `tint` colors the chip
// and (for sells, which are proceeds) the amount.
const KIND_META: Record<Kind, { verb: string; tint: string }> = {
  pack_buy: { verb: "Bought pack", tint: "#A855F7" },
  pack_open: { verb: "Opened pack", tint: "#3B82F6" },
  // 2026-09-25: packs the wallet SOLD (on-chain seller rows + the Dapper
  // marketplace index) — 502 of Trevor's 544 sells were packs and none showed.
  pack_sell: { verb: "Sold pack", tint: "#34D399" },
  moment_buy: { verb: "Bought", tint: "#F59E0B" },
  moment_pull: { verb: "Pulled", tint: "#A855F7" },
  moment_sell: { verb: "Sold", tint: "#34D399" },
  // 2026-12-14: a Moment the wallet moved out with no sale on chain (wallet_chain_history kind T,
  // "all" timeline only) — never counted as a sale.
  moment_send: { verb: "Sent", tint: "#94A3B8" },
}

// Acquisition method → friendlier label for non-marketplace moment_buy rows.
const METHOD_LABEL: Record<string, string> = {
  gift: "Gift",
  challenge_reward: "Challenge reward",
  loan_default: "Loan default",
  store_purchase: "Rewards store",
  // 2026-12-14: on-chain ledger rows — a transfer in, and a buy settled in a currency other than USD/DUC
  // (no dollar amount is claimed for it).
  transfer: "Received",
  non_usd: "Bought (non-USD)",
}

// 2026-12-14: a moment_send to a Top Shot / All Day system account (buyback, pack or contract account) is a
// trade-in, not a gift.
const SEND_METHOD_LABEL: Record<string, string> = {
  trade_in: "Traded in",
}

// fmtUsd / relativeTime / truncAddr extracted to @/lib/dashboard/format (unit-tested there).

function urlSlug(dbSlug: string): string {
  return ownLookup(DB_SLUG_TO_SLUG, dbSlug) ?? dbSlug
}

function eventHref(e: TxEvent): string | null {
  if (e.kind === "pack_buy" || e.kind === "pack_open" || e.kind === "pack_sell") {
    // 2026-09-25: the pack's distribution page, not the simulator. The simulator
    // needs an indexed drop pool and dead-ends on "Drop pool not indexed" for
    // every reward/leaderboard pack and every dist whose pool Dapper never
    // served (dists 8734+ — searchPackNft 530s since ~08-28), so Trevor's two
    // newest packs (8825, 8735) read as broken links. /pack/dist resolves any
    // dist in pack_distributions, pool or not (same target as every other pack link).
    return e.dist_id ? `/${urlSlug(e.collection_slug)}/pack/dist/${encodeURIComponent(e.dist_id)}` : null
  }
  return e.nft_id ? `/moment/${encodeURIComponent(e.nft_id)}` : null
}

export default function TransactionHistoryClient() {
  const [wallets, setWallets] = useState<SavedWallet[]>([])
  const [walletsLoading, setWalletsLoading] = useState(true)
  // ⚠ Distinct from `wallets.length === 0`: an empty list is a real answer
  // about this account, a failed read is a statement about us.
  const [walletsFailed, setWalletsFailed] = useState(false)
  const [activeWallet, setActiveWallet] = useState<string | null>(null)

  const [history, setHistory] = useState<HistoryResponse | null>(null)
  const [historyLoading, setHistoryLoading] = useState(false)
  const [historyError, setHistoryError] = useState<string | null>(null)
  /** Counts the changes the quiet refresh brought in, so the sales total is re-read with them. */
  const [changes, setChanges] = useState(0)

  const [filter, setFilter] = useState<FilterKey>("all")
  const [page, setPage] = useState(0)

  // ── Load saved wallets on mount ───────────────────────────────────────
  useEffect(() => {
    let cancelled = false
    async function load() {
      setWalletsLoading(true)
      try {
        const { wallets: list, ok } = await fetchVerifiedWallets()
        if (cancelled) return
        setWalletsFailed(!ok)
        setWallets(list)
        if (list.length > 0) setActiveWallet(list[0].wallet_addr)
      } finally {
        if (!cancelled) setWalletsLoading(false)
      }
    }
    load()
    return () => {
      cancelled = true
    }
  }, [])

  // ── Load timeline when wallet / filter / page change ─────────────────────
  // 2026-11-14: only the NEWEST request may land. Changing filter or wallet on page 2+ fires two
  // reads (the new filter at the old offset, then offset 0 after the page reset), and switching wallet
  // races the previous wallet's read — whichever answered last won, so "No activity for this filter."
  // could show over a filter with rows, and a Dapper wallet's rows could land under the Candy chip.
  const historySeq = useRef(0)
  const historyUrl = useMemo(
    () =>
      activeWallet
        ? "/api/wallet/transaction-history?" +
          new URLSearchParams({
            wallet: activeWallet,
            kind: filter,
            limit: String(PAGE_SIZE),
            offset: String(page * PAGE_SIZE),
          }).toString()
        : null,
    [activeWallet, filter, page],
  )
  const loadHistory = useCallback(async () => {
    if (!historyUrl) return
    const seq = ++historySeq.current
    const current = () => seq === historySeq.current
    setHistoryLoading(true)
    setHistoryError(null)
    try {
      const res = await fetch(historyUrl, { cache: "no-store" })
      const json = await res.json()
      if (!current()) return
      if (!res.ok) {
        setHistoryError(json?.error ?? "Failed to load history")
        setHistory(null)
      } else {
        setHistory(json as HistoryResponse)
      }
    } catch (err) {
      if (!current()) return
      setHistoryError(err instanceof Error ? err.message : String(err))
    } finally {
      if (current()) setHistoryLoading(false)
    }
  }, [historyUrl])

  useEffect(() => {
    loadHistory()
  }, [loadHistory])

  // A sale shows without a reload (2026-12-21).
  useQuietRefresh<HistoryResponse>({
    url: historyUrl,
    shown: history,
    loading: historyLoading,
    seq: historySeq,
    onRead: (next, shown) => {
      if (!Array.isArray(next.events)) return
      const rows = (h: HistoryResponse) => JSON.stringify([h.events, h.total_count])
      if (rows(next) === rows(shown)) return
      setHistory(next)
      setChanges((n) => n + 1)
    },
  })

  // Reset page when filter / wallet changes.
  useEffect(() => {
    setPage(0)
  }, [filter, activeWallet])

  const totalPages = useMemo(() => {
    if (!history) return 1
    return Math.max(1, Math.ceil(history.total_count / PAGE_SIZE))
  }, [history])

  return (
    <div style={{ minHeight: "100vh", background: "var(--rpc-bg)", color: "var(--rpc-text-primary)", paddingBottom: 80 }}>
      <style>{`
        .rpc-tx-row { transition: background 120ms ease; }
        .rpc-tx-row:hover { background: var(--rpc-surface-hover); }
        .rpc-tx-chip { display: inline-flex; padding: 2px 8px; font-family: ${monoFont}; font-size: 10px; letter-spacing: 0.06em; border-radius: 3px; text-transform: uppercase; }
      `}</style>

      <main style={{ maxWidth: 1000, margin: "0 auto", padding: "26px 22px 60px", display: "flex", flexDirection: "column", gap: 18 }}>
        {/* Header */}
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 14, flexWrap: "wrap" }}>
          <div>
            <h1 style={{ fontFamily: condensedFont, fontWeight: 900, fontSize: 28, letterSpacing: "0.04em", textTransform: "uppercase", margin: 0 }}>
              Transaction History
            </h1>
            <div style={{ fontFamily: monoFont, fontSize: 11, color: "var(--rpc-text-muted)", marginTop: 2 }}>
              Every pack and moment that moved through your saved wallets.
            </div>
          </div>
          
        </div>

        {/* IA Phase 1 (2026-11-06): the same five-tab row the dashboard shows, with this page current. */}
        <DashboardTabs active="history" />

        {/* Wallet selector */}
        {walletsLoading ? (
          <div style={{ fontFamily: monoFont, fontSize: 12, color: "var(--rpc-text-muted)" }}>Loading wallets…</div>
        ) : walletsFailed ? (
          /* ⚠ MUST precede the empty branch. Below it, a failed read tells a
             collector who HAS saved a wallet that they have none, and points
             them at the dashboard to redo it. */
          <div
            role="status"
            style={{ padding: 18, border: "1px dashed #444", borderRadius: 8, textAlign: "center" }}
          >
            <div style={{ fontFamily: monoFont, fontSize: 12, color: "var(--rpc-text-secondary)" }}>
              {VERIFIED_WALLETS_UNAVAILABLE}
            </div>
          </div>
        ) : wallets.length === 0 ? (
          <div style={{ padding: 18, border: "1px dashed #444", borderRadius: 8, textAlign: "center" }}>
            <div style={{ fontFamily: condensedFont, fontSize: 18, fontWeight: 700, color: "var(--rpc-text-primary)", marginBottom: 6 }}>
              No saved wallets yet
            </div>
            <div style={{ fontFamily: monoFont, fontSize: 11, color: "var(--rpc-text-muted)", marginBottom: 12 }}>
              Transaction history reads from your saved wallets. Save a wallet from your dashboard, then come back here.
            </div>
            <Link href="/dashboard" style={{ display: "inline-block", padding: "8px 16px", background: RED_FILL, color: "#fff", borderRadius: 6, fontFamily: condensedFont, fontWeight: 700, fontSize: 12, letterSpacing: "0.08em", textTransform: "uppercase", textDecoration: "none" }}>
              Open dashboard
            </Link>
          </div>
        ) : (
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {wallets.map((w) => (
              <button
                key={w.wallet_addr}
                onClick={() => setActiveWallet(w.wallet_addr)}
                style={{
                  padding: "8px 12px",
                  background: w.wallet_addr === activeWallet ? RED_FILL : "var(--rpc-surface)",
                  border: `1px solid ${w.wallet_addr === activeWallet ? ACCENT_RED : "var(--rpc-border)"}`,
                  color: w.wallet_addr === activeWallet ? "#fff" : "var(--rpc-text-secondary)",
                  borderRadius: 6,
                  cursor: "pointer",
                  fontFamily: monoFont,
                  fontSize: 11,
                  letterSpacing: "0.04em",
                }}
              >
                {w.wallet_addr.slice(0, 6) + "…" + w.wallet_addr.slice(-4)}
              </button>
            ))}
          </div>
        )}

        {/* Kind filter */}
        {activeWallet && (
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {FILTER_OPTIONS.map((o) => (
              <button
                key={o.key}
                onClick={() => setFilter(o.key)}
                style={{
                  padding: "6px 14px",
                  background: o.key === filter ? RED_FILL : "var(--rpc-surface)",
                  color: o.key === filter ? "#fff" : "var(--rpc-text-secondary)",
                  border: `1px solid ${o.key === filter ? ACCENT_RED : "var(--rpc-border)"}`,
                  borderRadius: 5,
                  cursor: "pointer",
                  fontFamily: condensedFont,
                  fontWeight: 700,
                  fontSize: 11,
                  letterSpacing: "0.1em",
                  textTransform: "uppercase",
                }}
              >
                {o.label}
              </button>
            ))}
          </div>
        )}

        {/* 2026-12-31: what the last 30 days of sales made, beside the list it is summed from. */}
        {activeWallet && (filter === "all" || filter === "sells") && history?.wallet === activeWallet.toLowerCase() && (
          <SaleSummaryTiles wallet={activeWallet} version={changes} />
        )}

        {/* Timeline */}
        {activeWallet && (
          <section style={{ background: "var(--rpc-surface)", border: "1px solid var(--rpc-border)", borderRadius: 8, overflow: "hidden" }}>
            {historyLoading ? (
              <div style={{ padding: 18, fontFamily: monoFont, fontSize: 12, color: "var(--rpc-text-muted)", textAlign: "center" }}>Loading history…</div>
            ) : historyError ? (
              <div style={{ padding: 14, fontFamily: monoFont, fontSize: 12, color: "var(--rpc-danger-text)", display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                <span role="alert">{historyError}</span>
                <button type="button" className="rpc-chip" onClick={() => { void loadHistory() }}>Try again</button>
              </div>
            ) : !history || history.events.length === 0 ? (
              <div style={{ padding: 28, textAlign: "center", color: "var(--rpc-text-muted)", fontFamily: monoFont, fontSize: 12 }}>
                No activity for this filter.
              </div>
            ) : (
              <div>
                {history.costs_failed && (
                  <div role="status" style={{ padding: "10px 14px", borderBottom: "1px solid var(--rpc-border-subtle)", fontFamily: monoFont, fontSize: 11, color: "var(--rpc-text-secondary)", display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                    <span>Some of what you paid didn&apos;t load.</span>
                    <button type="button" className="rpc-chip" onClick={() => { void loadHistory() }}>Try again</button>
                  </div>
                )}
                {history.events.map((e, i) => (
                  <TimelineRow key={`${e.kind}-${e.pack_nft_id ?? e.nft_id ?? i}-${e.occurred_at ?? i}-${i}`} e={e} />
                ))}
              </div>
            )}

            {/* Pagination */}
            {history && history.total_count > PAGE_SIZE && (
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 14px", borderTop: "1px solid var(--rpc-border)", fontFamily: monoFont, fontSize: 11, color: "var(--rpc-text-secondary)" }}>
                <div>
                  Showing {page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, history.total_count)} of {history.total_count}
                </div>
                <div style={{ display: "flex", gap: 6 }}>
                  <button disabled={page === 0} onClick={() => setPage((p) => Math.max(0, p - 1))} style={pagerBtn(page === 0)}>← Prev</button>
                  <button disabled={page + 1 >= totalPages} onClick={() => setPage((p) => p + 1)} style={pagerBtn(page + 1 >= totalPages)}>Next →</button>
                </div>
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  )
}

// ── Subcomponents ──────────────────────────────────────────────────────────

function TimelineRow({ e }: { e: TxEvent }) {
  const meta = KIND_META[e.kind]
  const isPack = e.kind === "pack_buy" || e.kind === "pack_open" || e.kind === "pack_sell"
  const href = eventHref(e)

  // Verb: moment_buy with a non-marketplace method reads its method label.
  // 2026-09-24: a pack_buy whose method is `primary_withdraw` came straight
  // from the collection's own contract (a drop, reward or set-completion pack —
  // pack_purchases.is_primary_drop). Trevor's history showed 101 such rows as
  // "BOUGHT PACK · from 0x0b2a…7e29 · —", the Top Shot contract, as if bought
  // from a collector for an unknown price. The pack page already calls them
  // "$0 (reward)". Say what they are.
  const isPrimaryPack = e.kind === "pack_buy" && e.method === "primary_withdraw"
  const verb =
    e.kind === "moment_buy" && e.method && METHOD_LABEL[e.method]
      ? METHOD_LABEL[e.method]
      : e.kind === "moment_send" && e.method && SEND_METHOD_LABEL[e.method]
        ? SEND_METHOD_LABEL[e.method]
        : isPrimaryPack
          ? "Received pack"
          : meta.verb

  // Amount tint: sells are proceeds (green); everything else neutral.
  const amountTint = e.kind === "moment_sell" || e.kind === "pack_sell" ? accentText("#34D399") : "var(--rpc-text-primary)"
  // 2026-09-25: a dollar-pegged unit (USD, Dapper's DUC) shows no ticker — "$35.00", never "$35.00 DUC".
  const amountText = storePriceText(e) ?? (e.amount_usd != null ? fmtUsd(e.amount_usd) + currencySuffix(e.currency) : "—")

  const costText = saleCostText(e.cost, fmtUsd)
  const profit = saleProfit(e)

  const counterpartyLabel =
    (e.kind === "moment_sell" || e.kind === "pack_sell" || e.kind === "moment_send") && e.counterparty
      ? "to " + truncAddr(e.counterparty)
      : isPrimaryPack
        ? "drop / reward"
        : (e.kind === "moment_buy" || e.kind === "pack_buy") && e.counterparty
          ? "from " + truncAddr(e.counterparty)
          : null

  // 2026-11-06: a pack event with NO dist is a pack whose identity Dapper's
  // searchPackNft index has not returned yet (#218: the index froze 10-29; the
  // retry lane re-asks 300/day). The SQL falls back to the bare word "Pack",
  // which read as a NAME beside "WNBA Hustle & Show Challenge Reward Pack". Say
  // what it is — unidentified — keyed on dist_id, never on the title string.
  const unidentifiedPack = (e.kind === "pack_buy" || e.kind === "pack_open" || e.kind === "pack_sell") && !e.dist_id
  const titleText = unidentifiedPack ? "Pack — not yet identified" : e.title
  const titleNode = (
    // display:block + minWidth 0 — an inline span ignores text-overflow, so a long
    // pack title ran under the amount column on a phone instead of truncating.
    <span
      title={unidentifiedPack ? "Dapper has not indexed this pack's distribution yet; the name fills in once it does." : undefined}
      style={{ display: "block", minWidth: 0, fontFamily: condensedFont, fontWeight: 700, fontSize: 14, letterSpacing: "0.01em", color: href ? "var(--rpc-text-primary)" : "var(--rpc-text-secondary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontStyle: unidentifiedPack ? "italic" : undefined }}
    >
      {titleText}
    </span>
  )

  return (
    <div className="rpc-tx-row" style={{ display: "flex", alignItems: "center", gap: 12, padding: "11px 14px", borderBottom: "1px solid var(--rpc-border-subtle)" }}>
      {/* Thumbnail */}
      <div style={{ width: 44, height: 44, borderRadius: 5, background: "var(--rpc-surface-raised)", overflow: "hidden", flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", color: "var(--rpc-text-muted)", fontFamily: monoFont, fontSize: 16 }}>
        {e.thumbnail_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={proxyIpfsImageUrl(e.thumbnail_url, 320) ?? undefined} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
        ) : isPack ? "▣" : "?"}
      </div>

      {/* Title + meta */}
      <div style={{ display: "flex", flexDirection: "column", minWidth: 0, flex: 1, gap: 3 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
          <span className="rpc-tx-chip" style={{ background: meta.tint + "22", color: accentText(meta.tint), border: `1px solid ${meta.tint}66`, flexShrink: 0 }}>{verb}</span>
          {href ? (
            <Link href={href} style={{ textDecoration: "none", minWidth: 0, overflow: "hidden" }}>{titleNode}</Link>
          ) : (
            titleNode
          )}
        </div>
        <div style={{ fontFamily: monoFont, fontSize: 10, color: "var(--rpc-text-muted)", display: "flex", gap: 8, flexWrap: "wrap" }}>
          {e.subtitle && <span>{e.subtitle}</span>}
          <span>{e.collection_name}</span>
          {e.kind === "pack_open" && e.moments_pulled != null && <span>· {e.moments_pulled} pulled</span>}
          {counterpartyLabel && <span>· {counterpartyLabel}</span>}
        </div>
      </div>

      {/* Amount + time */}
      <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", flexShrink: 0, gap: 3 }}>
        <span style={{ fontFamily: condensedFont, fontWeight: 700, fontSize: 14, color: amountTint }}>{amountText}</span>
        {costText && (
          <span style={{ fontFamily: monoFont, fontSize: 10, color: "var(--rpc-text-secondary)", whiteSpace: "nowrap" }}>
            {costText}
            {profit != null && (
              <span title={SALE_PROFIT_TITLE} style={{ color: profit < 0 ? "var(--rpc-danger-text)" : "var(--rpc-success-text)" }}>
                {" · " + (profit < 0 ? "−" : "+") + fmtUsd(Math.abs(profit))}
              </span>
            )}
          </span>
        )}
        <span style={{ fontFamily: monoFont, fontSize: 10, color: "var(--rpc-text-muted)" }}>{relativeTime(e.occurred_at)}</span>
      </div>
    </div>
  )
}

function pagerBtn(disabled: boolean): React.CSSProperties {
  return {
    padding: "6px 12px",
    background: disabled ? "var(--rpc-surface)" : "var(--rpc-surface-hover)",
    color: disabled ? "var(--rpc-text-muted)" : "var(--rpc-text-primary)",
    border: "1px solid var(--rpc-border)",
    borderRadius: 4,
    cursor: disabled ? "not-allowed" : "pointer",
    fontFamily: monoFont,
    fontSize: 10,
    letterSpacing: "0.06em",
  }
}
