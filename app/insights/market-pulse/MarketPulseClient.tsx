"use client"

// app/insights/market-pulse/MarketPulseClient.tsx
//
// Client for /insights/market-pulse. Renders the server's rows immediately (SEO)
// with a 24h / 7d / 30d window toggle. Pure presentation over the windowed pulse
// — no refetch needed (all three windows arrive in one payload).

import { useMemo, useState } from "react"
import Link from "next/link"
import type { MarketPulseRow } from "@/lib/market-pulse-board"
import { fromDbSlug } from "@/lib/collections"
import { usdSignFirst } from "@/lib/usd-format"

type Win = "24h" | "7d" | "30d"
const WINDOWS: Win[] = ["24h", "7d", "30d"]

function usd(n: number | null): string {
  const neg = usdSignFirst(n, usd); if (neg !== null) return neg
  if (n == null) return "—"
  const v = Number(n)
  if (v >= 1000) return `$${Math.round(v).toLocaleString("en-US")}`
  if (v >= 1) return `$${v.toFixed(0)}`
  return `$${v.toFixed(2)}`
}
function cnt(n: number | null): string {
  if (n == null) return "—"
  const v = Number(n)
  if (v >= 1000) return `${(v / 1000).toFixed(1)}K`
  return v.toLocaleString("en-US")
}

const WINDOW_LABEL: Record<Win, string> = { "24h": "the last 24 hours", "7d": "the last 7 days", "30d": "the last 30 days" }

/** "Oct 11, 8:21 PM PT" — same zone as the page's "Updated" stamp, and as the site's other
 *  server-rendered stamps (this board alone read ET until the 2026-10-21 sweep). */
function whenPt(iso: string): string | null {
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return null
  return `${new Date(t).toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} PT`
}

/**
 * A window with no indexed sales is NOT rendered as "Volume $0 · Sales 0". That
 * reads as "nobody traded", and the board only knows what its feeds indexed — on
 * 2026-10-14 Candy's feed had been quiet for three days while a second venue sat
 * unindexed. Say what we know instead: nothing indexed in the window, and when
 * the last indexed sale was (`last_sale_at`; NULL = none in the 30-day scan;
 * absent = an older payload, so the date is simply not stated).
 */
function noSalesLine(r: MarketPulseRow, w: Win): string {
  const head = `No sales indexed in ${WINDOW_LABEL[w]}.`
  if (r.last_sale_at === undefined) return head
  if (r.last_sale_at === null) return `${head} None in the last 30 days either.`
  const when = whenPt(r.last_sale_at)
  return when ? `${head} Last indexed sale: ${when}.` : head
}

function pick(r: MarketPulseRow, w: Win) {
  if (w === "24h") return { volume: r.volume_24h, sales: r.sales_24h, buyers: r.buyers_24h, sellers: null as number | null, top: r.top_sale_24h }
  if (w === "7d") return { volume: r.volume_7d, sales: r.sales_7d, buyers: r.buyers_7d, sellers: r.sellers_7d, top: r.top_sale_7d }
  return { volume: r.volume_30d, sales: r.sales_30d, buyers: r.buyers_30d, sellers: null as number | null, top: r.top_sale_30d }
}

/**
 * @param fetchedAt When the server ASKED. ⚠ `null` when that read FAILED —
 * deep-audit R95 (2026-09-18): a render-time stamp beside a failed read does not
 * merely fail to inform, it CERTIFIES the failure as current. Render "—", never a clock.
 */
export default function MarketPulseClient({ initialRows, fetchedAt }: { initialRows: MarketPulseRow[]; fetchedAt: string | null }) {
  const [win, setWin] = useState<Win>("7d")

  const ranked = useMemo(() => {
    return [...initialRows].sort((a, b) => pick(b, win).volume - pick(a, win).volume)
  }, [initialRows, win])

  return (
    <main style={{ maxWidth: 1040, margin: "0 auto", padding: "32px 16px 80px" }}>
      <header style={{ marginBottom: 20 }}>
        <div className="rpc-label" style={{ color: "var(--rpc-red-text)", letterSpacing: "0.12em", fontSize: 11 }}>SURFACE · LIVE</div>
        <h1 style={{ fontFamily: "var(--font-display)", fontSize: "clamp(28px, 5vw, 44px)", margin: "6px 0 10px", lineHeight: 1.02 }}>Market Pulse</h1>
        <p style={{ color: "var(--rpc-text-secondary)", maxWidth: 720, fontSize: 15, lineHeight: 1.5 }}>
          Secondary-market health for every collection we track in one view — volume, sales, buyers and sellers.
          Top Shot and dapper.market show one league at a time; this shows them side by side.
        </p>
      </header>

      <div style={{ display: "flex", gap: 8, marginBottom: 18 }}>
        {WINDOWS.map((w) => (
          <button
            aria-pressed={win === w}
            key={w}
            onClick={() => setWin(w)}
            className="rpc-mono"
            style={{
              padding: "8px 18px", borderRadius: 999, fontSize: 13, cursor: "pointer",
              border: `1px solid ${win === w ? "var(--rpc-red)" : "var(--rpc-border)"}`,
              background: win === w ? "var(--rpc-red-fill)" : "transparent",
              color: win === w ? "#fff" : "var(--rpc-text-secondary)",
            }}
          >
            {w}
          </button>
        ))}
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 300px), 1fr))", gap: 12 }}>
        {ranked.map((r) => {
          const d = pick(r, win)
          // Canonical URL slug (registry) so UFC → "ufc", not the "ufc-strike"
          // alias a naive underscore→hyphen replace on the sales-table slug
          // would emit — a self-canonicalizing duplicate /overview link.
          const collSlug = fromDbSlug(r.slug) ?? r.slug.replace(/_/g, "-")
          return (
            <div key={r.slug} style={{ border: "1px solid var(--rpc-border)", borderRadius: 12, padding: 18, background: "var(--rpc-surface)" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 14 }}>
                <Link href={`/${collSlug}/overview`} style={{ fontFamily: "var(--font-display)", fontSize: 20, color: "var(--rpc-text-primary)", textDecoration: "none" }}>
                  {r.collection_name}
                </Link>
                {d.top != null && <span style={{ fontSize: 11, color: "var(--rpc-text-muted)" }}>top {usd(d.top)}</span>}
              </div>
              {Number(d.sales) > 0 ? (
                <div style={{ display: "grid", gridTemplateColumns: d.sellers != null ? "1fr 1fr 1fr 1fr" : "1fr 1fr 1fr", gap: 10 }}>
                  <Stat label="Volume" value={usd(d.volume)} big />
                  <Stat label="Sales" value={cnt(d.sales)} />
                  <Stat label="Buyers" value={cnt(d.buyers)} />
                  {d.sellers != null && <Stat label="Sellers" value={cnt(d.sellers)} />}
                </div>
              ) : (
                <p data-testid="pulse-no-sales" style={{ margin: 0, fontSize: 13, lineHeight: 1.5, color: "var(--rpc-text-secondary)" }}>
                  {noSalesLine(r, win)}
                </p>
              )}
            </div>
          )
        })}
      </div>

      <p style={{ marginTop: 18, fontSize: 11, color: "var(--rpc-text-muted)", lineHeight: 1.5 }}>
        Secondary-market sales across all indexed sources (not just one marketplace). Buyers/sellers are distinct wallets in the window.{" "}
        {fetchedAt
          ? `Updated ${new Date(fetchedAt).toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} PT.`
          : "Updated — (the read did not complete, so there is no data time to show)."}{" "}
        See the biggest individual sales on <Link href="/insights/top-sales" style={{ color: "var(--rpc-red-text)" }}>Top Sales</Link>.
      </p>
    </main>
  )
}

function Stat({ label, value, big }: { label: string; value: string; big?: boolean }) {
  return (
    <div>
      <div style={{ fontSize: 10, color: "var(--rpc-text-muted)", textTransform: "uppercase", letterSpacing: "0.06em" }}>{label}</div>
      <div className="rpc-mono" style={{ fontSize: big ? 20 : 16, fontWeight: 800, color: big ? "var(--rpc-text-primary)" : "var(--rpc-text-secondary)" }}>{value}</div>
    </div>
  )
}
