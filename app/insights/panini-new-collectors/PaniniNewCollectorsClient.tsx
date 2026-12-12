// app/insights/panini-new-collectors/PaniniNewCollectorsClient.tsx
//
// Client layer for Panini New Collectors (2026-12-11). The whole board arrives server-rendered (crawlable); this
// layer only toggles how many months show. RPC tokens only — no hardcoded hex.
// Months whose sales are still arriving are marked, never compared as if complete: Panini sales reach RPC days
// to weeks late, so an unmarked newest month would read as a collapse that is only the lag.
"use client"

import { useState, type CSSProperties } from "react"
import Link from "next/link"
import { FreshnessStamp } from "@/components/insights/FreshnessStamp"
import { sectionEmptyCopy } from "@/lib/entity/section-empty-copy"
import { scrollRegion } from "@/lib/a11y/scroll-region"
import { slugifyPlayerName } from "@/lib/entity-labels"
import {
  PANINI_NEW_COLLECTORS_METHOD,
  paniniMonthLabel,
  type PaniniNCMonth,
  type PaniniNewCollectorsPayload,
} from "@/lib/insights/panini-new-collectors"

function fmtInt(n: number | null): string {
  return n != null && Number.isFinite(n) ? Math.round(n).toLocaleString("en-US") : "—"
}
function fmtUsd(n: number | null): string {
  if (n == null || !Number.isFinite(n)) return "—"
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`
  if (n >= 10_000) return `$${Math.round(n / 1000).toLocaleString("en-US")}k`
  return `$${n.toLocaleString("en-US", { maximumFractionDigits: n < 100 ? 2 : 0 })}`
}
function fmtPct(n: number | null): string {
  return n != null && Number.isFinite(n) ? `${n.toFixed(1)}%` : "—"
}
function thStyle(align: "left" | "right"): CSSProperties {
  return { textAlign: align, padding: "10px 12px", fontFamily: "var(--font-mono)", fontSize: 10, letterSpacing: "0.1em", textTransform: "uppercase", color: "var(--rpc-text-muted)", borderBottom: "1px solid var(--rpc-border)", whiteSpace: "nowrap" }
}
function tdStyle(align: "left" | "right"): CSSProperties {
  return { textAlign: align, padding: "11px 12px", borderBottom: "1px solid var(--rpc-border-subtle)", verticalAlign: "middle", whiteSpace: "nowrap" }
}
const eyebrow: CSSProperties = { fontFamily: "var(--font-mono)", fontSize: 11, letterSpacing: "0.14em", textTransform: "uppercase", color: "var(--rpc-text-secondary)", margin: "0 0 10px" }

/** The busiest complete month in the table (the "peak" the headline compares against). */
function peakComplete(months: PaniniNCMonth[]): PaniniNCMonth | null {
  let best: PaniniNCMonth | null = null
  for (const m of months) if (m.complete && (!best || m.new_buyers > best.new_buyers)) best = m
  return best
}

export default function PaniniNewCollectorsClient({
  data,
  failed,
}: {
  data: PaniniNewCollectorsPayload
  /** The server read failed: the empty payload is a fallback, not a measurement. */
  failed: boolean
}) {
  const [showAll, setShowAll] = useState(false)
  const months = showAll ? data.months : data.months.slice(0, 12)
  const latestComplete = data.months.find((m) => m.complete) ?? null
  const peak = peakComplete(data.months)
  const unbuilt = !failed && data.computedAt == null
  const maxNew = Math.max(1, ...data.months.map((m) => m.new_buyers))

  const mix = data.spendMix
  const mixRows: [string, number][] = mix
    ? [["Under $5", mix.lt5], ["$5–25", mix.b5_25], ["$25–100", mix.b25_100], ["$100–500", mix.b100_500], ["$500+", mix.b500plus]]
    : []
  const gwLabel = data.gatewayWindow?.fromMonth && data.gatewayWindow?.toMonth
    ? `${paniniMonthLabel(data.gatewayWindow.fromMonth)} – ${paniniMonthLabel(data.gatewayWindow.toMonth)}`
    : null

  return (
    <div style={{ maxWidth: 1100, margin: "0 auto", padding: "24px 16px 60px" }}>
      <div className="rpc-mono" style={{ fontSize: 11, letterSpacing: "0.22em", color: "var(--rpc-red-text)", textTransform: "uppercase" }}>
        Rip Packs City · Insights · Panini
      </div>
      <h1 style={{ margin: "10px 0 0", fontFamily: "var(--font-display)", fontWeight: 900, fontSize: 40, letterSpacing: "0.03em", color: "var(--rpc-text-primary)", textTransform: "uppercase", lineHeight: 1.03 }}>
        Panini New Collectors
      </h1>
      <p style={{ margin: "10px 0 0", maxWidth: 760, fontSize: 15, lineHeight: 1.5, color: "var(--rpc-text-secondary)" }}>
        Who is <strong style={{ color: "var(--rpc-text-primary)" }}>entering</strong> Panini Blockchain each month — collectors
        making their first marketplace purchase, what they spend, which products and players bring them in, and how many
        come back — from every Panini sale RPC has on record.
      </p>

      <div className="rpc-mono" style={{ marginTop: 14, display: "flex", flexWrap: "wrap", gap: 16, fontSize: 11, color: "var(--rpc-text-muted)" }}>
        <span>
          {failed
            ? "Couldn’t load the board"
            : data.buyersOnRecord != null
              ? `${fmtInt(data.buyersOnRecord)} Panini buyers on record${data.firstSaleOnRecord ? ` since ${paniniMonthLabel(data.firstSaleOnRecord)}` : ""}`
              : "No buyers on record yet"}
        </span>
        <span>· Rebuilt <FreshnessStamp iso={failed ? null : data.computedAt} /></span>
      </div>

      {data.months.length === 0 ? (
        <div className="rpc-card" style={{ marginTop: 18, padding: 24, textAlign: "center", color: "var(--rpc-text-muted)", fontFamily: "var(--font-mono)", fontSize: 13 }}>
          {unbuilt
            ? "This board is being built for the first time — check back soon."
            : sectionEmptyCopy(!failed, "Panini new collectors", "No Panini purchases are on record yet.")}
        </div>
      ) : (
        <>
          {latestComplete && (
            <div style={{ marginTop: 18, display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 10 }} data-testid="panini-nc-headline">
              <Stat label={`New collectors · ${paniniMonthLabel(latestComplete.month)}`} value={fmtInt(latestComplete.new_buyers)}
                sub={peak && peak.month !== latestComplete.month ? `peak ${fmtInt(peak.new_buyers)} in ${paniniMonthLabel(peak.month)}` : "the busiest complete month on record"} />
              <Stat label="Active buyers" value={fmtInt(latestComplete.active_buyers)} sub={`${fmtInt(latestComplete.returning_buyers)} returning`} />
              <Stat label="Median first purchase" value={fmtUsd(latestComplete.median_first_buy)} sub={`new collectors spent ${fmtUsd(latestComplete.new_usd)} that month`} />
              <Stat label="Marketplace volume" value={fmtUsd(latestComplete.market_usd)} sub="every buyer, that month" />
            </div>
          )}

          <section style={{ marginTop: 26 }}>
            <h2 style={eyebrow}>Month by month</h2>
            <div className="rpc-scroll-x" {...scrollRegion("Panini new collectors by month")} style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", minWidth: 820, borderCollapse: "collapse" }} data-testid="panini-nc-months">
                <thead>
                  <tr>
                    <th scope="col" style={thStyle("left")}>Month</th>
                    <th scope="col" style={thStyle("right")}>New</th>
                    <th scope="col" style={thStyle("left")}><span className="rpc-sr-only">Bar</span></th>
                    <th scope="col" style={thStyle("right")}>Active</th>
                    <th scope="col" style={thStyle("right")}>Volume</th>
                    <th scope="col" style={thStyle("right")}>Median 1st buy</th>
                    <th scope="col" style={thStyle("right")}>Back in 30d</th>
                    <th scope="col" style={thStyle("right")}>Back in 90d</th>
                    <th scope="col" style={thStyle("right")}>Median 90d spend</th>
                  </tr>
                </thead>
                <tbody>
                  {months.map((m) => (
                    <tr key={m.month}>
                      <td style={tdStyle("left")}>
                        <span style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 15, color: "var(--rpc-text-primary)" }}>{paniniMonthLabel(m.month)}</span>
                        {!m.complete && (
                          <span className="rpc-mono" style={{ marginLeft: 8, fontSize: 9, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--rpc-text-muted)", border: "1px solid var(--rpc-border)", borderRadius: 3, padding: "1px 5px" }}>
                            still arriving
                          </span>
                        )}
                      </td>
                      <td style={tdStyle("right")}>
                        <span style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 16, color: m.complete ? "var(--rpc-red-text)" : "var(--rpc-text-secondary)" }}>
                          {m.complete ? fmtInt(m.new_buyers) : `${fmtInt(m.new_buyers)}+`}
                        </span>
                      </td>
                      <td style={{ ...tdStyle("left"), width: 140 }} aria-hidden="true">
                        <div style={{ height: 6, borderRadius: 3, background: "var(--rpc-border-subtle)", width: 120 }}>
                          <div style={{ height: 6, borderRadius: 3, width: `${Math.round((m.new_buyers / maxNew) * 120)}px`, background: m.complete ? "var(--rpc-red)" : "var(--rpc-text-muted)" }} />
                        </div>
                      </td>
                      <td style={tdStyle("right")}><span className="rpc-mono" style={{ color: "var(--rpc-text-primary)" }}>{fmtInt(m.active_buyers)}{m.complete ? "" : "+"}</span></td>
                      <td style={tdStyle("right")}><span className="rpc-mono" style={{ color: "var(--rpc-text-secondary)" }}>{fmtUsd(m.market_usd)}{m.complete ? "" : "+"}</span></td>
                      <td style={tdStyle("right")}><span className="rpc-mono" style={{ color: "var(--rpc-text-secondary)" }}>{fmtUsd(m.median_first_buy)}</span></td>
                      <td style={tdStyle("right")}><span className="rpc-mono" style={{ color: "var(--rpc-text-primary)" }}>{fmtPct(m.repeat_30d_pct)}</span></td>
                      <td style={tdStyle("right")}><span className="rpc-mono" style={{ color: "var(--rpc-text-primary)" }}>{fmtPct(m.repeat_90d_pct)}</span></td>
                      <td style={tdStyle("right")}><span className="rpc-mono" style={{ color: "var(--rpc-text-secondary)" }}>{fmtUsd(m.median_spend_90d)}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {data.months.length > 12 && (
              <button type="button" onClick={() => setShowAll((v) => !v)} className="rpc-mono" aria-expanded={showAll}
                style={{ marginTop: 10, background: "transparent", border: "1px solid var(--rpc-border)", borderRadius: 4, padding: "6px 12px", fontSize: 11, color: "var(--rpc-text-secondary)", cursor: "pointer" }}>
                {showAll ? "Show the last 12 months" : `Show all ${data.months.length} months`}
              </button>
            )}
            <p className="rpc-mono" style={{ marginTop: 8, fontSize: 10, lineHeight: 1.5, color: "var(--rpc-text-muted)" }}>
              “Still arriving” months are floors (+): their sales are still reaching RPC. A dash in a repeat column means that window has not closed yet.
            </p>
          </section>

          <section style={{ marginTop: 26 }} data-testid="panini-nc-gateway">
            <h2 style={eyebrow}>What brings them in{gwLabel ? ` · first purchases ${gwLabel}` : ""}</h2>
            {data.gatewayWindow && data.gatewayWindow.newBuyers > 0 ? (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(280px, 100%), 1fr))", gap: 14 }}>
                <GatewayCard title="Gateway products" total={data.gatewayWindow.newBuyers}
                  rows={data.gatewayProducts.map((p) => ({ key: p.name, label: p.name, sub: p.sport, href: p.slug ? `/panini-blockchain/product/${encodeURIComponent(p.slug)}` : null, n: p.buyers }))} />
                <GatewayCard title="Gateway players" total={data.gatewayWindow.newBuyers}
                  rows={data.gatewayPlayers.map((p) => ({ key: p.name, label: p.name, sub: null, href: `/panini-blockchain/player/${encodeURIComponent(slugifyPlayerName(p.name))}`, n: p.buyers }))} />
                {mix && mix.total > 0 && (
                  <div className="rpc-card" style={{ padding: 16 }}>
                    <div className="rpc-mono" style={{ fontSize: 10, letterSpacing: "0.1em", textTransform: "uppercase", color: "var(--rpc-text-muted)", marginBottom: 10 }}>First purchase price</div>
                    {mixRows.map(([label, n]) => (
                      <div key={label} style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 6 }}>
                        <span className="rpc-mono" style={{ width: 72, fontSize: 11, color: "var(--rpc-text-secondary)" }}>{label}</span>
                        <div style={{ flex: 1, height: 6, borderRadius: 3, background: "var(--rpc-border-subtle)" }}>
                          <div style={{ height: 6, borderRadius: 3, width: `${Math.round((n / mix.total) * 100)}%`, background: "var(--rpc-red)" }} />
                        </div>
                        <span className="rpc-mono" style={{ width: 70, textAlign: "right", fontSize: 11, color: "var(--rpc-text-primary)" }}>{fmtInt(n)} · {Math.round((n / mix.total) * 100)}%</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="rpc-card" style={{ padding: 18, color: "var(--rpc-text-muted)", fontFamily: "var(--font-mono)", fontSize: 12 }}>
                No complete month with a first purchase on record yet.
              </div>
            )}
          </section>
        </>
      )}

      <p className="rpc-mono" style={{ marginTop: 22, fontSize: 11, lineHeight: 1.55, color: "var(--rpc-text-muted)" }}>
        {PANINI_NEW_COLLECTORS_METHOD}
      </p>
      <div style={{ marginTop: 16, display: "flex", gap: 16, flexWrap: "wrap" }}>
        <Link href="/insights" className="rpc-mono" style={{ fontSize: 12, color: "var(--rpc-red-text)", textDecoration: "none" }}>← All insights</Link>
        <Link href="/insights/new-collectors" className="rpc-mono" style={{ fontSize: 12, color: "var(--rpc-text-secondary)", textDecoration: "none" }}>Top Shot new collectors →</Link>
        <Link href="/panini-blockchain" className="rpc-mono" style={{ fontSize: 12, color: "var(--rpc-text-secondary)", textDecoration: "none" }}>Panini Blockchain on RPC →</Link>
      </div>
    </div>
  )
}

function Stat({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="rpc-card" style={{ padding: "14px 16px" }}>
      <div className="rpc-mono" style={{ fontSize: 10, letterSpacing: "0.1em", textTransform: "uppercase", color: "var(--rpc-text-muted)" }}>{label}</div>
      <div style={{ marginTop: 6, fontFamily: "var(--font-display)", fontWeight: 900, fontSize: 28, color: "var(--rpc-text-primary)", lineHeight: 1 }}>{value}</div>
      <div className="rpc-mono" style={{ marginTop: 6, fontSize: 10, color: "var(--rpc-text-muted)" }}>{sub}</div>
    </div>
  )
}

function GatewayCard({
  title,
  total,
  rows,
}: {
  title: string
  total: number
  rows: { key: string; label: string; sub: string | null; href: string | null; n: number }[]
}) {
  return (
    <div className="rpc-card" style={{ padding: 16 }}>
      <div className="rpc-mono" style={{ fontSize: 10, letterSpacing: "0.1em", textTransform: "uppercase", color: "var(--rpc-text-muted)", marginBottom: 10 }}>{title}</div>
      {rows.length === 0 ? (
        <div className="rpc-mono" style={{ fontSize: 12, color: "var(--rpc-text-muted)" }}>None placed.</div>
      ) : (
        <ol style={{ margin: 0, padding: 0, listStyle: "none" }}>
          {rows.map((r, i) => (
            <li key={r.key} style={{ display: "flex", alignItems: "baseline", gap: 8, padding: "5px 0", borderBottom: "1px solid var(--rpc-border-subtle)" }}>
              <span className="rpc-mono" style={{ width: 18, fontSize: 11, color: "var(--rpc-text-muted)" }}>{i + 1}</span>
              <span style={{ flex: 1, minWidth: 0 }}>
                {r.href ? (
                  <Link href={r.href} prefetch={false} style={{ fontSize: 13, color: "var(--rpc-text-primary)", textDecoration: "none" }}>{r.label}</Link>
                ) : (
                  <span style={{ fontSize: 13, color: "var(--rpc-text-primary)" }}>{r.label}</span>
                )}
                {r.sub && <span className="rpc-mono" style={{ marginLeft: 6, fontSize: 10, color: "var(--rpc-text-muted)" }}>{r.sub}</span>}
              </span>
              <span className="rpc-mono" style={{ fontSize: 11, color: "var(--rpc-text-secondary)", whiteSpace: "nowrap" }}>
                {r.n.toLocaleString("en-US")} · {total > 0 ? Math.round((r.n / total) * 100) : 0}%
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}
