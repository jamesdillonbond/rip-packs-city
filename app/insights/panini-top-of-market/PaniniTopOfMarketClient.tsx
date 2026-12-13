// app/insights/panini-top-of-market/PaniniTopOfMarketClient.tsx
//
// Client layer for Panini Top of Market (2026-12-13). The whole board arrives server-rendered (crawlable); this
// layer only toggles how many rows show. RPC tokens only — no hardcoded hex.
// Three states, never two: a failed read says so, an unbuilt table says so, and only a built, empty board says
// no card qualifies. A missing ask is a dash ("none confirmed"), never "$0" and never "not for sale".
"use client"

import { useState, type CSSProperties } from "react"
import Link from "next/link"
import { FreshnessStamp } from "@/components/insights/FreshnessStamp"
import { sectionEmptyCopy } from "@/lib/entity/section-empty-copy"
import { scrollRegion } from "@/lib/a11y/scroll-region"
import { slugifyPlayerName } from "@/lib/entity-labels"
import {
  PANINI_TOP_OF_MARKET_METHOD,
  paniniSaleMonth,
  type PaniniTopOfMarketPayload,
} from "@/lib/insights/panini-top-of-market"

const FIRST_PAGE = 25

function fmtInt(n: number | null): string {
  return n != null && Number.isFinite(n) ? Math.round(n).toLocaleString("en-US") : "—"
}
function fmtUsd(n: number | null): string {
  if (n == null || !Number.isFinite(n)) return "—"
  return `$${Math.round(n).toLocaleString("en-US")}`
}
function thStyle(align: "left" | "right"): CSSProperties {
  return { textAlign: align, padding: "10px 12px", fontFamily: "var(--font-mono)", fontSize: 10, letterSpacing: "0.1em", textTransform: "uppercase", color: "var(--rpc-text-muted)", borderBottom: "1px solid var(--rpc-border)", whiteSpace: "nowrap" }
}
function tdStyle(align: "left" | "right"): CSSProperties {
  return { textAlign: align, padding: "11px 12px", borderBottom: "1px solid var(--rpc-border-subtle)", verticalAlign: "middle" }
}
const eyebrow: CSSProperties = { fontFamily: "var(--font-mono)", fontSize: 11, letterSpacing: "0.14em", textTransform: "uppercase", color: "var(--rpc-text-secondary)", margin: "0 0 10px" }

export default function PaniniTopOfMarketClient({
  data,
  failed,
}: {
  data: PaniniTopOfMarketPayload
  /** The server read failed: the empty payload is a fallback, not a measurement. */
  failed: boolean
}) {
  const [showAll, setShowAll] = useState(false)
  const cards = showAll ? data.cards : data.cards.slice(0, FIRST_PAGE)
  const unbuilt = !failed && data.computedAt == null
  const top = data.cards[0] ?? null
  const minSales = data.minSales ?? 3
  const shownTotal = data.cards.reduce((s, c) => s + c.fmvUsd, 0)
  const pending = data.pendingOver10k

  return (
    <div style={{ maxWidth: 1100, margin: "0 auto", padding: "24px 16px 60px" }}>
      <div className="rpc-mono" style={{ fontSize: 11, letterSpacing: "0.22em", color: "var(--rpc-red-text)", textTransform: "uppercase" }}>
        Rip Packs City · Insights · Panini
      </div>
      <h1 style={{ margin: "10px 0 0", fontFamily: "var(--font-display)", fontWeight: 900, fontSize: 40, letterSpacing: "0.03em", color: "var(--rpc-text-primary)", textTransform: "uppercase", lineHeight: 1.03 }}>
        Panini Top of Market
      </h1>
      <p style={{ margin: "10px 0 0", maxWidth: 760, fontSize: 15, lineHeight: 1.5, color: "var(--rpc-text-secondary)" }}>
        The most valuable Panini Blockchain cards by RPC&rsquo;s published price —{" "}
        <strong style={{ color: "var(--rpc-text-primary)" }}>listed only when at least {minSales} sales stand behind it</strong>,
        with the price at or under the median of the last {minSales}. A card priced off an asking price alone is not ranked here.
      </p>

      <div className="rpc-mono" style={{ marginTop: 14, display: "flex", flexWrap: "wrap", gap: 16, fontSize: 11, color: "var(--rpc-text-muted)" }}>
        <span>
          {failed
            ? "Couldn’t load the board"
            : data.backed != null && data.floorUsd != null
              ? `${fmtInt(data.backed)} cards at ${fmtUsd(data.floorUsd)}+ qualify · top ${fmtInt(data.cards.length)} shown`
              : unbuilt
                ? "Not built yet"
                : `${fmtInt(data.cards.length)} cards shown`}
        </span>
        <span>· Rebuilt <FreshnessStamp iso={failed ? null : data.computedAt} /></span>
      </div>

      {data.cards.length === 0 ? (
        <div className="rpc-card" style={{ marginTop: 18, padding: 24, textAlign: "center", color: "var(--rpc-text-muted)", fontFamily: "var(--font-mono)", fontSize: 13 }}>
          {unbuilt
            ? "This board is being built for the first time — check back soon."
            : sectionEmptyCopy(!failed, "Panini top of market", `No Panini card has a published price with ${minSales} or more counted sales behind it right now.`)}
        </div>
      ) : (
        <>
          <div style={{ marginTop: 18, display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(170px, 100%), 1fr))", gap: 10 }} data-testid="panini-tom-headline">
            {top && (
              <Stat label="Highest price" value={fmtUsd(top.fmvUsd)} sub={[top.player, top.set].filter(Boolean).join(" · ") || "—"} />
            )}
            <Stat label="Above $10,000" value={fmtInt(data.over10k)}
              sub={pending != null && pending > 0 ? `${fmtInt(pending)} more qualify and appear once RPC re-reads them` : "cards with a published price above $10,000"} />
            <Stat label={`Top ${fmtInt(data.cards.length)} combined`} value={fmtUsd(shownTotal)} sub="one card of each, at RPC's price" />
          </div>

          <section style={{ marginTop: 26 }}>
            <h2 style={eyebrow}>Ranked by price</h2>
            <div className="rpc-scroll-x" {...scrollRegion("Panini top of market, ranked by price")} style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", minWidth: 760, borderCollapse: "collapse" }} data-testid="panini-tom-table">
                <thead>
                  <tr>
                    <th scope="col" style={thStyle("right")}>#</th>
                    <th scope="col" style={thStyle("left")}>Card</th>
                    <th scope="col" style={thStyle("right")}>Minted</th>
                    <th scope="col" style={thStyle("right")}>FMV</th>
                    <th scope="col" style={thStyle("right")}>Counted sales</th>
                    <th scope="col" style={thStyle("right")}>Last counted sale</th>
                    <th scope="col" style={thStyle("right")}>Lowest ask</th>
                  </tr>
                </thead>
                <tbody>
                  {cards.map((c) => (
                    <tr key={c.externalId}>
                      <td style={{ ...tdStyle("right"), whiteSpace: "nowrap" }}><span className="rpc-mono" style={{ fontSize: 12, color: "var(--rpc-text-muted)" }}>{c.rank}</span></td>
                      <td style={tdStyle("left")}>
                        <Link href={`/panini-blockchain/edition/${encodeURIComponent(c.externalId)}`} prefetch={false}
                          style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 16, color: "var(--rpc-text-primary)", textDecoration: "none" }}>
                          {c.player ?? c.set ?? "Panini card"}
                        </Link>
                        <div className="rpc-mono" style={{ marginTop: 2, fontSize: 11, color: "var(--rpc-text-secondary)" }}>
                          {c.player && c.set ? c.set : null}
                          {c.product && (
                            <>
                              {c.player && c.set ? " · " : null}
                              {c.productSlug ? (
                                <Link href={`/panini-blockchain/product/${encodeURIComponent(c.productSlug)}`} prefetch={false} style={{ color: "var(--rpc-text-muted)", textDecoration: "none" }}>{c.product}</Link>
                              ) : (
                                <span style={{ color: "var(--rpc-text-muted)" }}>{c.product}</span>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                      <td style={{ ...tdStyle("right"), whiteSpace: "nowrap" }}><span className="rpc-mono" style={{ fontSize: 12, color: "var(--rpc-text-secondary)" }}>{c.mintCap != null ? `/${fmtInt(c.mintCap)}` : "—"}</span></td>
                      <td style={{ ...tdStyle("right"), whiteSpace: "nowrap" }}>
                        <span style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 17, color: "var(--rpc-red-text)" }}>{fmtUsd(c.fmvUsd)}</span>
                      </td>
                      <td style={{ ...tdStyle("right"), whiteSpace: "nowrap" }}><span className="rpc-mono" style={{ color: "var(--rpc-text-primary)" }}>{fmtInt(c.sales)}</span></td>
                      <td style={{ ...tdStyle("right"), whiteSpace: "nowrap" }}>
                        <span className="rpc-mono" style={{ color: "var(--rpc-text-primary)" }}>{fmtUsd(c.lastSaleUsd)}</span>
                        {paniniSaleMonth(c.lastSaleAt) && (
                          <span className="rpc-mono" style={{ marginLeft: 6, fontSize: 10, color: "var(--rpc-text-muted)" }}>{paniniSaleMonth(c.lastSaleAt)}</span>
                        )}
                      </td>
                      <td style={{ ...tdStyle("right"), whiteSpace: "nowrap" }}><span className="rpc-mono" style={{ color: "var(--rpc-text-secondary)" }}>{fmtUsd(c.lowAskUsd)}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {data.cards.length > FIRST_PAGE && (
              <button type="button" onClick={() => setShowAll((v) => !v)} className="rpc-mono" aria-expanded={showAll}
                style={{ marginTop: 10, background: "transparent", border: "1px solid var(--rpc-border)", borderRadius: 4, padding: "6px 12px", fontSize: 11, color: "var(--rpc-text-secondary)", cursor: "pointer" }}>
                {showAll ? `Show the top ${FIRST_PAGE}` : `Show all ${data.cards.length}`}
              </button>
            )}
            <p className="rpc-mono" style={{ marginTop: 8, fontSize: 10, lineHeight: 1.5, color: "var(--rpc-text-muted)" }}>
              A dash under Lowest ask means RPC confirmed no ask in the last 7 days, not that the card is unlisted.
            </p>
          </section>

          <section style={{ marginTop: 22 }} data-testid="panini-tom-players">
            <h2 style={eyebrow}>Players on the board</h2>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              {playersOnBoard(data).map((p) => (
                <Link key={p.name} href={`/panini-blockchain/player/${encodeURIComponent(slugifyPlayerName(p.name))}`} prefetch={false} className="rpc-mono"
                  style={{ fontSize: 11, color: "var(--rpc-text-primary)", textDecoration: "none", border: "1px solid var(--rpc-border)", borderRadius: 4, padding: "5px 9px" }}>
                  {p.name} · {p.n}
                </Link>
              ))}
            </div>
          </section>
        </>
      )}

      <p className="rpc-mono" style={{ marginTop: 22, fontSize: 11, lineHeight: 1.55, color: "var(--rpc-text-muted)" }}>
        {PANINI_TOP_OF_MARKET_METHOD}
      </p>
      <div style={{ marginTop: 16, display: "flex", gap: 16, flexWrap: "wrap" }}>
        <Link href="/insights" className="rpc-mono" style={{ fontSize: 12, color: "var(--rpc-red-text)", textDecoration: "none" }}>← All insights</Link>
        <Link href="/insights/panini-premiums" className="rpc-mono" style={{ fontSize: 12, color: "var(--rpc-text-secondary)", textDecoration: "none" }}>Panini premiums →</Link>
        <Link href="/panini-blockchain" className="rpc-mono" style={{ fontSize: 12, color: "var(--rpc-text-secondary)", textDecoration: "none" }}>Panini Blockchain on RPC →</Link>
      </div>
    </div>
  )
}

/** Players with the most cards on the board, most first (ties by name). */
function playersOnBoard(data: PaniniTopOfMarketPayload): { name: string; n: number }[] {
  const m = new Map<string, number>()
  for (const c of data.cards) if (c.player) m.set(c.player, (m.get(c.player) ?? 0) + 1)
  return [...m.entries()]
    .map(([name, n]) => ({ name, n }))
    .sort((a, b) => b.n - a.n || (a.name < b.name ? -1 : 1))
    .slice(0, 12)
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
