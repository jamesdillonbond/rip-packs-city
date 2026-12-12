// app/insights/panini-set-completers/PaniniSetCompletersClient.tsx
//
// Client layer for Panini Set Completers (2026-12-11). The whole board arrives server-rendered (crawlable);
// this layer only sorts and filters by sport in memory. RPC tokens only — no hardcoded hex.
// Every count is a FLOOR (serials the walk has not read cannot add to a holder), so the copy says "at least".
"use client"

import ShowMoreRows from "@/components/ui/ShowMoreRows"
import { useMemo, useState, type CSSProperties } from "react"
import Link from "next/link"
import { FreshnessStamp } from "@/components/insights/FreshnessStamp"
import { sectionEmptyCopy } from "@/lib/entity/section-empty-copy"
import { scrollRegion } from "@/lib/a11y/scroll-region"
import { textIncludes } from "@/lib/filter-match"
import {
  PANINI_SET_COMPLETERS_METHOD,
  paniniCollectorHref,
  type PaniniSetCompletersPayload,
} from "@/lib/insights/panini-set-completers"

type SortKey = "completers" | "one_away" | "holders" | "size"

function fmtInt(n: number): string {
  return Number.isFinite(n) ? Math.round(n).toLocaleString("en-US") : "—"
}
function thStyle(align: "left" | "right"): CSSProperties {
  return { textAlign: align, padding: "10px 12px", fontFamily: "var(--font-mono)", fontSize: 10, letterSpacing: "0.1em", textTransform: "uppercase", color: "var(--rpc-text-muted)", borderBottom: "1px solid var(--rpc-border)", whiteSpace: "nowrap" }
}
function tdStyle(align: "left" | "right"): CSSProperties {
  return { textAlign: align, padding: "12px", borderBottom: "1px solid var(--rpc-border-subtle)", verticalAlign: "middle" }
}

export default function PaniniSetCompletersClient({
  data,
  failed,
}: {
  data: PaniniSetCompletersPayload
  /** The server read failed: the empty payload is a fallback, not a measurement. */
  failed: boolean
}) {
  const [sort, setSort] = useState<SortKey>("completers")
  const [sport, setSport] = useState<string>("all")
  // 2026-12-11 evening: a set / product search over the loaded rows.
  const [query, setQuery] = useState("")

  const sports = useMemo(() => {
    const s = new Set<string>()
    for (const r of data.rows) if (r.sport) s.add(r.sport)
    return [...s].sort()
  }, [data.rows])

  const rows = useMemo(() => {
    const qn = query.trim()
    const r = data.rows.filter((x) => (sport === "all" || x.sport === sport)
      && (!qn || textIncludes(x.set_name, qn) || textIncludes(x.product_name, qn)))
    r.sort((a, b) => {
      if (sort === "one_away") return b.one_away - a.one_away || b.completers - a.completers
      if (sort === "holders") return b.holders - a.holders || b.completers - a.completers
      if (sort === "size") return b.cards - a.cards || b.completers - a.completers
      return b.completers - a.completers || b.one_away - a.one_away || b.holders - a.holders
    })
    return r
  }, [data.rows, sort, sport, query])

  const setsWithACompleter = data.rows.filter((r) => r.completers > 0).length

  const chip = (active: boolean): CSSProperties => ({
    padding: "6px 12px", fontSize: 11, letterSpacing: "0.06em", textTransform: "uppercase", cursor: "pointer",
    borderRadius: 4, border: `1px solid ${active ? "var(--rpc-red)" : "var(--rpc-border)"}`,
    background: active ? "var(--rpc-red-bg)" : "transparent",
    color: active ? "var(--rpc-red-text)" : "var(--rpc-text-secondary)",
  })

  return (
    <div style={{ maxWidth: 1100, margin: "0 auto", padding: "24px 16px 60px" }}>
      <div className="rpc-mono" style={{ fontSize: 11, letterSpacing: "0.22em", color: "var(--rpc-red-text)", textTransform: "uppercase" }}>
        Rip Packs City · Insights · Panini
      </div>
      <h1 style={{ margin: "10px 0 0", fontFamily: "var(--font-display)", fontWeight: 900, fontSize: 40, letterSpacing: "0.03em", color: "var(--rpc-text-primary)", textTransform: "uppercase", lineHeight: 1.03 }}>
        Panini Set Completers
      </h1>
      <p style={{ margin: "10px 0 0", maxWidth: 760, fontSize: 15, lineHeight: 1.5, color: "var(--rpc-text-secondary)" }}>
        Who is closest to finishing each Panini Blockchain set — holding at least one card of{" "}
        <strong style={{ color: "var(--rpc-text-primary)" }}>every player</strong> in it — read from Panini&apos;s own
        serial pages, across soccer, NBA, NFL, WNBA, MLB, NASCAR and entertainment products.
      </p>

      <div className="rpc-mono" style={{ marginTop: 14, display: "flex", flexWrap: "wrap", gap: 16, fontSize: 11, color: "var(--rpc-text-muted)" }}>
        <span>
          {data.rows.length === 0
            ? (failed ? "Couldn’t load the board" : "No sets ranked yet")
            : `${fmtInt(setsWithACompleter)} of the ${fmtInt(data.rows.length)} sets shown have at least one completer`}
          {data.setsTotal != null && data.setsTotal > data.rows.length ? ` (top ${fmtInt(data.rows.length)} of ${fmtInt(data.setsTotal)} sets)` : ""}
        </span>
        <span>· Rebuilt <FreshnessStamp iso={failed ? null : data.computedAt} /></span>
      </div>

      <div style={{ marginTop: 18, display: "flex", gap: 8, flexWrap: "wrap" }}>
        {([["completers", "Most completers"], ["one_away", "One card away"], ["holders", "Most holders"], ["size", "Set size"]] as [SortKey, string][]).map(([k, label]) => (
          <button key={k} type="button" onClick={() => setSort(k)} className="rpc-mono" style={chip(sort === k)} aria-pressed={sort === k}>
            {label}
          </button>
        ))}
      </div>
      {sports.length > 1 && (
        <div style={{ marginTop: 10, display: "flex", gap: 8, flexWrap: "wrap" }} data-testid="panini-set-completers-sports">
          {["all", ...sports].map((s) => (
            <button key={s} type="button" onClick={() => setSport(s)} className="rpc-mono" style={chip(sport === s)} aria-pressed={sport === s}>
              {s === "all" ? "All sports" : s}
            </button>
          ))}
        </div>
      )}

      {data.rows.length > 0 && (
        <div style={{ marginTop: 10 }}>
          <label htmlFor="panini-set-completers-q" className="sr-only">Search sets or products</label>
          <input
            id="panini-set-completers-q"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search a set or product…"
            data-testid="panini-set-completers-search"
            style={{ width: "100%", maxWidth: 360, padding: "8px 10px", fontFamily: "var(--font-mono)", fontSize: 13, background: "var(--rpc-surface)", color: "var(--rpc-text-primary)", border: "1px solid var(--rpc-border)", borderRadius: 6 }}
          />
        </div>
      )}

      {rows.length === 0 && data.rows.length > 0 ? (
        <div className="rpc-card" style={{ marginTop: 18, padding: 24, textAlign: "center", color: "var(--rpc-text-muted)", fontFamily: "var(--font-mono)", fontSize: 13 }}>
          No set in the {data.rows.length.toLocaleString("en-US")} shown matches that search or sport.
        </div>
      ) : rows.length === 0 ? (
        <div className="rpc-card" style={{ marginTop: 18, padding: 24, textAlign: "center", color: "var(--rpc-text-muted)", fontFamily: "var(--font-mono)", fontSize: 13 }}>
          {!failed && data.computedAt == null && (data.setsTotal ?? 0) === 0
            ? "This board is being built for the first time — check back soon."
            : sectionEmptyCopy(!failed, "Panini set completers", "No Panini set has a ranked holder yet.")}
        </div>
      ) : (
        <div className="rpc-scroll-x" {...scrollRegion("Panini set completers")} style={{ marginTop: 14, overflowX: "auto" }}>
          <table style={{ width: "100%", minWidth: 760, borderCollapse: "collapse" }}>
            <thead>
              <tr>
                <th scope="col" style={thStyle("left")}>Set</th>
                <th scope="col" style={thStyle("right")}>Players</th>
                <th scope="col" style={thStyle("right")}>Completers</th>
                <th scope="col" style={thStyle("right")}>1 away</th>
                <th scope="col" style={thStyle("right")}>Holders</th>
                <th scope="col" style={thStyle("left")}>Leader</th>
              </tr>
            </thead>
            <ShowMoreRows initial={25} mobileOnly>
              {rows.map((r) => {
                const lead = r.leaders[0]
                const name = (
                  <span style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 15, color: "var(--rpc-text-primary)" }}>{r.set_name}</span>
                )
                return (
                  <tr key={`${r.product_set_id}:${r.set_name}`}>
                    <td style={tdStyle("left")}>
                      {r.set_slug ? (
                        <Link href={`/panini-blockchain/set/${encodeURIComponent(r.set_slug)}`} style={{ textDecoration: "none" }}>{name}</Link>
                      ) : name}
                      <div className="rpc-mono" style={{ marginTop: 2, fontSize: 10, color: "var(--rpc-text-muted)" }}>
                        {r.product_name ?? `Product ${r.product_set_id}`}{r.sport ? ` · ${r.sport}` : ""}
                      </div>
                    </td>
                    <td style={tdStyle("right")}><span className="rpc-mono" style={{ color: "var(--rpc-text-secondary)" }}>{fmtInt(r.cards)}</span></td>
                    <td style={tdStyle("right")}><span style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 17, color: r.completers > 0 ? "var(--rpc-red-text)" : "var(--rpc-text-muted)" }}>{fmtInt(r.completers)}</span></td>
                    <td style={tdStyle("right")}><span className="rpc-mono" style={{ color: "var(--rpc-text-primary)" }}>{fmtInt(r.one_away)}</span></td>
                    <td style={tdStyle("right")}><span className="rpc-mono" style={{ color: "var(--rpc-text-secondary)" }}>{fmtInt(r.holders)}</span></td>
                    <td style={tdStyle("left")}>
                      {lead ? (
                        <Link href={paniniCollectorHref(lead.owner)} className="rpc-mono" style={{ fontSize: 12, color: "var(--rpc-text-primary)", textDecoration: "none", whiteSpace: "nowrap" }}>
                          {lead.owner} <span style={{ color: "var(--rpc-text-muted)" }}>{fmtInt(lead.owned)}/{fmtInt(r.cards)}</span>
                        </Link>
                      ) : (
                        <span className="rpc-mono" style={{ color: "var(--rpc-text-muted)" }}>—</span>
                      )}
                    </td>
                  </tr>
                )
              })}
            </ShowMoreRows>
          </table>
        </div>
      )}

      <p className="rpc-mono" style={{ marginTop: 20, fontSize: 11, lineHeight: 1.55, color: "var(--rpc-text-muted)" }}>
        {PANINI_SET_COMPLETERS_METHOD}
      </p>
      <div style={{ marginTop: 16, display: "flex", gap: 16, flexWrap: "wrap" }}>
        <Link href="/insights" className="rpc-mono" style={{ fontSize: 12, color: "var(--rpc-red-text)", textDecoration: "none" }}>← All insights</Link>
        <Link href="/insights/set-completers" className="rpc-mono" style={{ fontSize: 12, color: "var(--rpc-text-secondary)", textDecoration: "none" }}>Top Shot set completers →</Link>
      </div>
    </div>
  )
}
