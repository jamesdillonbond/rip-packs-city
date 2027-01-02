"use client"

// app/insights/trade-in-or-sell/TradeInOrSellClient.tsx
//
// The wallet tool of /insights/trade-in-or-sell. Takes a Flow address OR a Top Shot username, reads
// /api/public/insights/trade-in-or-sell, and lists each edition the wallet holds with what Top Shot's two trade-in
// programs count one Moment at beside what selling it now keeps — trade-in wins first. `?wallet=` in the page URL
// pre-runs it (the dashboard and the two trade-in boards link in). Signed in, a button reads the reader's own wallet;
// nothing runs on its own.
//
// HONESTY (lib/insights/trade-in-or-sell.ts): a failed read is a banner that says nothing about the wallet; a
// wallet RPC has never indexed is QUEUED and said to be indexing, never "holds nothing"; a missing figure is "—".

import WalletReadNote from "@/components/wallet/WalletReadNote"
import { askWalletRead } from "@/lib/wallet-search/ask-wallet-read"
import ShowMoreRows from "@/components/ui/ShowMoreRows"
import Link from "next/link"
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react"
import { useOwnFlowWallet } from "@/lib/hooks/useOwnFlowWallet"
import { shortSeriesLabel } from "@/lib/series-label"
import { onTablistKeyDown } from "@/lib/a11y/tablist-keys"
import { isSmallRow, tradeInOrSellEditionHref, type ScoredTradeInOrSellRow } from "@/lib/insights/trade-in-or-sell"

type Meta = {
  wallet: string
  username: string | null
  moments: number
  editions: number
  editions_compared: number
  editions_no_ask: number
  editions_no_value: number
  shown: number
  trade_in_wins: number
  seller_fee_pct: number
  oldest_bid_at: string | null
}

type State =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "not_found"; input: string }
  | { kind: "error" }
  | { kind: "ok"; meta: Meta; rows: ScoredTradeInOrSellRow[] }

type View = "trade_in" | "sell" | "all"
const VIEWS: { key: View; label: string }[] = [
  { key: "trade_in", label: "Worth more traded in" },
  { key: "sell", label: "Worth more sold" },
  { key: "all", label: "All" },
]

type QueueState = "idle" | "queued" | "failed"

function fmtUsd(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—"
  const v = Number(n)
  if (v >= 1000) return `$${Math.round(v).toLocaleString("en-US")}`
  return `$${v.toFixed(2)}`
}

function fmtPt(iso: string | null): string | null {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  return d.toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) + " PT"
}

/** Parses the route's 200 body; anything else is a failed read. */
function parseBody(j: unknown): { meta: Meta; rows: ScoredTradeInOrSellRow[] } | null {
  if (!j || typeof j !== "object") return null
  const o = j as { meta?: Meta; rows?: unknown }
  if (!o.meta || typeof o.meta.wallet !== "string" || typeof o.meta.moments !== "number" || !Array.isArray(o.rows)) return null
  return { meta: o.meta, rows: o.rows as ScoredTradeInOrSellRow[] }
}

export default function TradeInOrSellClient() {
  const [input, setInput] = useState("")
  const [state, setState] = useState<State>({ kind: "idle" })
  const [view, setView] = useState<View>("trade_in")
  const [hideSmall, setHideSmall] = useState(true)
  const [queue, setQueue] = useState<QueueState>("idle")
  const ctrlRef = useRef<AbortController | null>(null)
  const own = useOwnFlowWallet()

  /** `quiet`: more of the wallet landed. Keep what is shown until the new answer is in, or if it fails. */
  const read = useCallback((raw: string, quiet = false) => {
    const w = raw.trim()
    if (!w) return
    ctrlRef.current?.abort()
    const ctrl = new AbortController()
    ctrlRef.current = ctrl
    if (!quiet) {
      setState({ kind: "loading" })
      setQueue("idle")
      askWalletRead(w)
    }
    fetch(`/api/public/insights/trade-in-or-sell?wallet=${encodeURIComponent(w)}`, { signal: ctrl.signal })
      .then(async (res) => {
        if (ctrl.signal.aborted) return
        let body: unknown = null
        try {
          body = await res.json()
        } catch {
          body = null
        }
        if (ctrl.signal.aborted) return
        // Only Top Shot's own "no such user" is an answer about what was typed.
        if (res.status === 404 && (body as { code?: unknown } | null)?.code === "username_not_found") {
          setState({ kind: "not_found", input: w })
          return
        }
        const parsed = res.ok ? parseBody(body) : null
        if (parsed) setState({ kind: "ok", ...parsed })
        else if (!quiet) setState({ kind: "error" })
      })
      .catch(() => {
        if (!ctrl.signal.aborted && !quiet) setState({ kind: "error" })
      })
  }, [])

  useEffect(() => () => ctrlRef.current?.abort(), [])

  // ?wallet= pre-runs the tool once on mount.
  useEffect(() => {
    const w = new URLSearchParams(window.location.search).get("wallet")?.trim() ?? ""
    if (!w) return
    const t = setTimeout(() => {
      setInput(w)
      read(w)
    }, 0)
    return () => clearTimeout(t)
  }, [read])

  // A wallet RPC has never indexed is queued once (the same dispatch /share and squeeze-check use).
  const okWallet = state.kind === "ok" && state.meta.moments === 0 ? state.meta.wallet : null
  useEffect(() => {
    if (!okWallet) return
    let cancelled = false
    fetch("/api/public/queue-wallet", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ wallet: okWallet }) })
      .then(async (r) => {
        let queued = false
        try {
          queued = r.ok && (await r.json())?.queued === true
        } catch {
          queued = false
        }
        if (!cancelled) setQueue(queued ? "queued" : "failed")
      })
      .catch(() => {
        if (!cancelled) setQueue("failed")
      })
    return () => {
      cancelled = true
    }
  }, [okWallet])

  function submit(e: React.FormEvent) {
    e.preventDefault()
    read(input)
  }

  return (
    <section style={{ marginTop: 8 }}>
      <form onSubmit={submit} style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Top Shot username or wallet (0x…)"
          aria-label="Top Shot username or Flow wallet address"
          className="rpc-mono"
          style={inputStyle}
        />
        <button type="submit" style={chipBtn(true)} disabled={state.kind === "loading"}>
          {state.kind === "loading" ? "Reading…" : "Check my Moments"}
        </button>
        {own.wallet && !own.loading ? (
          <button
            type="button"
            style={chipBtn(false)}
            onClick={() => {
              setInput(own.wallet as string)
              read(own.wallet as string)
            }}
          >
            Use my wallet
          </button>
        ) : null}
      </form>

      {state.kind === "error" ? (
        <p data-testid="tios-error" style={muted}>
          Couldn&apos;t read that wallet just now &mdash; this says nothing about what it holds. Try again in a minute.
        </p>
      ) : state.kind === "not_found" ? (
        <p data-testid="tios-not-found" style={muted}>
          Top Shot has no user named &ldquo;{state.input}&rdquo;. Check the spelling, or paste the wallet address.
        </p>
      ) : state.kind === "ok" ? (
        state.meta.moments === 0 ? (
          <p data-testid="tios-not-indexed" style={muted}>
            RPC hasn&apos;t indexed any Top Shot Moments for {label(state.meta)} yet.{" "}
            {queue === "queued"
              ? "It's being read now, which usually takes a minute or two. Check again shortly."
              : queue === "failed"
                ? "Indexing couldn't be started just now. Try again later."
                : "Starting that now…"}{" "}
            {queue !== "idle" ? (
              <button type="button" style={linkBtn} onClick={() => read(state.meta.wallet)}>
                Check again
              </button>
            ) : null}
          </p>
        ) : (
          <>
            <WalletReadNote wallet={state.meta.wallet} collections={["nba_top_shot"]} onChange={() => read(state.meta.wallet, true)} />
            <Result meta={state.meta} rows={state.rows} view={view} setView={setView} hideSmall={hideSmall} setHideSmall={setHideSmall} />
          </>
        )
      ) : null}
    </section>
  )
}

function label(m: Meta): string {
  return m.username ? `${m.username} (${m.wallet})` : m.wallet
}

function Result({
  meta,
  rows,
  view,
  setView,
  hideSmall,
  setHideSmall,
}: {
  meta: Meta
  rows: ScoredTradeInOrSellRow[]
  view: View
  setView: (v: View) => void
  hideSmall: boolean
  setHideSmall: (b: boolean) => void
}) {
  const wins = rows.filter((r) => r.verdict === "trade_in")
  const winMoments = wins.reduce((n, r) => n + r.moments, 0)
  const shown = rows.filter((r) => (view === "all" || r.verdict === view) && !(hideSmall && isSmallRow(r)))
  const hiddenSmall = rows.filter((r) => (view === "all" || r.verdict === view) && isSmallRow(r)).length
  const feePct = Math.round(meta.seller_fee_pct * 1000) / 10
  const bidAt = fmtPt(meta.oldest_bid_at)

  return (
    <div data-testid="tios-result">
      <p data-testid="tios-summary" style={{ fontSize: 15, color: "var(--rpc-text-primary)", margin: "4px 0 6px", lineHeight: 1.5 }}>
        <strong>{wins.length.toLocaleString("en-US")}</strong> of the {meta.editions_compared.toLocaleString("en-US")} editions RPC could compare for{" "}
        {label(meta)} count for more in a trade-in than a sale would keep ({winMoments.toLocaleString("en-US")} Moment{winMoments === 1 ? "" : "s"}).
      </p>
      <p style={{ ...muted, margin: "0 0 12px" }}>
        {meta.editions.toLocaleString("en-US")} editions indexed.
        {meta.editions_no_ask > 0 ? ` ${meta.editions_no_ask.toLocaleString("en-US")} have no live listing to compare against.` : ""}
        {meta.editions_no_value > 0 ? ` ${meta.editions_no_value.toLocaleString("en-US")} have no trade-in figure yet.` : ""}
        {meta.shown < meta.editions_compared ? ` Showing the ${meta.shown.toLocaleString("en-US")} with the biggest trade-in edge.` : ""}
      </p>

      <div role="tablist" onKeyDown={onTablistKeyDown} tabIndex={-1} aria-label="Which Moments" style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 8, alignItems: "center" }}>
        {VIEWS.map((v) => (
          <button key={v.key} role="tab" aria-selected={view === v.key} onClick={() => setView(v.key)} className="rpc-mono" style={chipBtn(view === v.key)}>
            {v.label}
          </button>
        ))}
        <label className="rpc-mono" style={{ fontSize: 12, color: "var(--rpc-text-secondary)", display: "inline-flex", gap: 6, alignItems: "center", marginLeft: 4 }}>
          <input type="checkbox" checked={hideSmall} onChange={(e) => setHideSmall(e.target.checked)} />
          Hide Moments under $1
        </label>
      </div>

      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontFamily: "var(--font-mono)", fontSize: 12 }}>
          <thead>
            <tr style={{ textAlign: "left", color: "var(--rpc-text-muted)", fontSize: 10, textTransform: "uppercase", letterSpacing: "0.06em" }}>
              <th scope="col" style={th}>Moment</th>
              <th scope="col" style={{ ...th, textAlign: "right" }}>Held</th>
              <th scope="col" style={{ ...th, textAlign: "right" }}>Top Shot This</th>
              <th scope="col" style={{ ...th, textAlign: "right" }}>Auction bid</th>
              <th scope="col" style={{ ...th, textAlign: "right" }}>Sell now</th>
              <th scope="col" style={{ ...th, textAlign: "right" }}>Better by</th>
            </tr>
          </thead>
          <ShowMoreRows initial={25}>
            {shown.map((r) => (
              <tr key={r.edition_id} data-testid="tios-row" style={{ borderTop: "1px solid var(--rpc-border)" }}>
                <td style={td}>
                  <Link href={tradeInOrSellEditionHref(r.external_id)} prefetch={false} style={{ color: "var(--rpc-text-primary)", textDecoration: "none", fontWeight: 600 }}>
                    {r.player_name ?? "—"}
                  </Link>
                  <div style={{ fontSize: 10, color: "var(--rpc-text-muted)" }}>
                    {r.set_name ?? "—"}
                    {r.series != null ? ` · ${shortSeriesLabel(r.series, "nba-top-shot")}` : ""}
                    {r.printing !== "Standard" ? ` · ${r.printing}` : ""}
                    {r.tier ? ` · ${r.tier.toLowerCase()}` : ""}
                  </div>
                </td>
                <td style={{ ...td, textAlign: "right", color: "var(--rpc-text-secondary)" }}>{r.moments}</td>
                <td style={{ ...td, textAlign: "right", ...best(r, "top_shot_this") }}>{fmtUsd(r.asp)}</td>
                <td style={{ ...td, textAlign: "right", ...best(r, "auction") }}>
                  {fmtUsd(r.auction_value)}
                  {r.auction_value != null ? (
                    <div style={{ fontSize: 10, color: "var(--rpc-text-muted)", fontWeight: 400 }} title={r.auction_official && r.official_auction ? r.official_auction : undefined}>
                      {r.auction_official ? "Top Shot's, open auction" : "estimate"}
                    </div>
                  ) : null}
                </td>
                <td style={{ ...td, textAlign: "right", color: "var(--rpc-text-primary)", fontWeight: r.verdict === "sell" ? 800 : 400 }}>
                  {fmtUsd(r.sell_net)}
                  <div style={{ fontSize: 10, color: "var(--rpc-text-muted)", fontWeight: 400 }}>ask {fmtUsd(r.low_ask)}</div>
                </td>
                <td style={{ ...td, textAlign: "right", fontWeight: 800, color: r.verdict === "trade_in" ? "var(--rpc-red-text)" : "var(--rpc-text-secondary)" }}>
                  {r.verdict === "trade_in" ? `Trade in +${fmtUsd(r.edge)}` : r.edge > -0.01 ? "Even" : `Sell +${fmtUsd(-r.edge)}`}
                </td>
              </tr>
            ))}
          </ShowMoreRows>
        </table>
        {shown.length === 0 ? (
          <p data-testid="tios-empty-view" style={{ ...muted, textAlign: "center", padding: 24 }}>
            {view === "trade_in"
              ? "None of this wallet's compared Moments count for more in a trade-in than a sale would keep right now."
              : view === "sell"
                ? "None of this wallet's compared Moments would keep more from a sale than a trade-in counts them at right now."
                : "Nothing to compare."}
            {hideSmall && hiddenSmall > 0 ? ` ${hiddenSmall.toLocaleString("en-US")} under $1 are hidden.` : ""}
          </p>
        ) : null}
      </div>

      <p style={{ ...muted, fontSize: 11, marginTop: 12 }}>
        Per Moment. Sell now is the lowest ask minus Top Shot&apos;s {feePct}% seller fee: what you keep if you match the cheapest listing.
        A trade-in figure is credit, not cash: Top Shot This turns every $10 of one player&apos;s average sale price into a pack of that player,
        and an auction ranks bids by the bid value committed. Auction estimates are RPC&apos;s rebuild of Top Shot&apos;s rule
        {bidAt ? `, computed since ${bidAt}` : ""}; only an open auction&apos;s values are Top Shot&apos;s own. Confirm eligibility in the Top Shot app before you
        trade in.
      </p>
    </div>
  )
}

function best(r: ScoredTradeInOrSellRow, program: ScoredTradeInOrSellRow["best_program"]): CSSProperties {
  const on = r.verdict === "trade_in" && r.best_program === program
  return { color: on ? "var(--rpc-red-text)" : "var(--rpc-text-secondary)", fontWeight: on ? 800 : 400 }
}

const muted: CSSProperties = { color: "var(--rpc-text-muted)", fontSize: 13, lineHeight: 1.5 }
const th: CSSProperties = { padding: "8px 10px", fontWeight: 600 }
const td: CSSProperties = { padding: "10px", verticalAlign: "top" }
const inputStyle: CSSProperties = {
  flex: 1,
  minWidth: 220,
  padding: "6px 10px",
  borderRadius: 999,
  border: "1px solid var(--rpc-border)",
  background: "var(--rpc-bg)",
  color: "var(--rpc-text-primary)",
  fontSize: 12,
}
const linkBtn: CSSProperties = { background: "none", border: 0, padding: 0, color: "var(--rpc-text-primary)", fontWeight: 600, cursor: "pointer", fontFamily: "inherit", fontSize: "inherit", textDecoration: "underline" }

function chipBtn(active: boolean): CSSProperties {
  return {
    padding: "6px 12px",
    borderRadius: 999,
    fontSize: 12,
    cursor: "pointer",
    fontFamily: "var(--font-mono)",
    border: `1px solid ${active ? "var(--rpc-red)" : "var(--rpc-border)"}`,
    background: active ? "var(--rpc-red-fill)" : "transparent",
    color: active ? "#fff" : "var(--rpc-text-secondary)",
  }
}
