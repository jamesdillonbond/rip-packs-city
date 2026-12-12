// app/insights/candy-set-completers/CandySetCompletersClient.tsx
//
// Client layer for Candy Set Completers (2026-12-11). The whole board arrives server-rendered (crawlable); this
// layer only sorts in memory. RPC tokens only — no hardcoded hex. Counts are exact as of Candy's on-chain census.
"use client"

import ShowMoreRows from "@/components/ui/ShowMoreRows"
import { useMemo, useState, type CSSProperties } from "react"
import Link from "next/link"
import { FreshnessStamp } from "@/components/insights/FreshnessStamp"
import { sectionEmptyCopy } from "@/lib/entity/section-empty-copy"
import { scrollRegion } from "@/lib/a11y/scroll-region"
import { truncateAddressForDisplay } from "@/lib/address"
import { topFanHref } from "@/lib/entity/top-fans-format"
import {
  CANDY_SET_COMPLETERS_METHOD,
  candySetSlug,
  type CandySetCompletersPayload,
} from "@/lib/candy/set-completers"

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

export default function CandySetCompletersClient({
  data,
  failed,
}: {
  data: CandySetCompletersPayload
  /** The server read failed: the empty payload is a fallback, not a measurement. */
  failed: boolean
}) {
  const [sort, setSort] = useState<SortKey>("completers")

  const rows = useMemo(() => {
    const r = [...data.rows]
    r.sort((a, b) => {
      if (sort === "one_away") return b.one_away - a.one_away || b.completers - a.completers
      if (sort === "holders") return b.holders - a.holders || b.completers - a.completers
      if (sort === "size") return b.players - a.players || b.completers - a.completers
      return b.completers - a.completers || b.one_away - a.one_away || b.holders - a.holders
    })
    return r
  }, [data.rows, sort])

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
        Rip Packs City · Insights · Candy
      </div>
      <h1 style={{ margin: "10px 0 0", fontFamily: "var(--font-display)", fontWeight: 900, fontSize: 40, letterSpacing: "0.03em", color: "var(--rpc-text-primary)", textTransform: "uppercase", lineHeight: 1.03 }}>
        Candy Set Completers
      </h1>
      <p style={{ margin: "10px 0 0", maxWidth: 760, fontSize: 15, lineHeight: 1.5, color: "var(--rpc-text-secondary)" }}>
        Who has finished each Candy MLB set — holding a card of{" "}
        <strong style={{ color: "var(--rpc-text-primary)" }}>every player</strong> in it — and who is one player away,
        counted from Candy&apos;s on-chain census of every wallet on Solana.
      </p>

      <div className="rpc-mono" style={{ marginTop: 14, display: "flex", flexWrap: "wrap", gap: 16, fontSize: 11, color: "var(--rpc-text-muted)" }}>
        <span>
          {data.rows.length === 0
            ? (failed ? "Couldn’t load the board" : "No sets ranked yet")
            : `${fmtInt(setsWithACompleter)} of ${fmtInt(data.rows.length)} sets have at least one completer`}
        </span>
        <span>· Rebuilt <FreshnessStamp iso={failed ? null : data.computedAt} /></span>
      </div>

      <div style={{ marginTop: 18, display: "flex", gap: 8, flexWrap: "wrap" }}>
        {([["completers", "Most completers"], ["one_away", "One player away"], ["holders", "Most holders"], ["size", "Set size"]] as [SortKey, string][]).map(([k, label]) => (
          <button key={k} type="button" onClick={() => setSort(k)} className="rpc-mono" style={chip(sort === k)} aria-pressed={sort === k}>
            {label}
          </button>
        ))}
      </div>

      {rows.length === 0 ? (
        <div className="rpc-card" style={{ marginTop: 18, padding: 24, textAlign: "center", color: "var(--rpc-text-muted)", fontFamily: "var(--font-mono)", fontSize: 13 }}>
          {!failed && data.computedAt == null
            ? "This board is being built for the first time — check back soon."
            : sectionEmptyCopy(!failed, "Candy set completers", "No Candy set has a ranked holder yet.")}
        </div>
      ) : (
        <div className="rpc-scroll-x" {...scrollRegion("Candy set completers")} style={{ marginTop: 14, overflowX: "auto" }}>
          <table style={{ width: "100%", minWidth: 720, borderCollapse: "collapse" }}>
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
                return (
                  <tr key={r.set_id}>
                    <td style={tdStyle("left")}>
                      <Link prefetch={false} href={`/candy-mlb/set/${encodeURIComponent(candySetSlug(r.set_name))}`} style={{ textDecoration: "none" }}>
                        <span style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 15, color: "var(--rpc-text-primary)" }}>{r.set_name}</span>
                      </Link>
                    </td>
                    <td style={tdStyle("right")}><span className="rpc-mono" style={{ color: "var(--rpc-text-secondary)" }}>{fmtInt(r.players)}</span></td>
                    <td style={tdStyle("right")}><span style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 17, color: r.completers > 0 ? "var(--rpc-red-text)" : "var(--rpc-text-muted)" }}>{fmtInt(r.completers)}</span></td>
                    <td style={tdStyle("right")}><span className="rpc-mono" style={{ color: "var(--rpc-text-primary)" }}>{fmtInt(r.one_away)}</span></td>
                    <td style={tdStyle("right")}><span className="rpc-mono" style={{ color: "var(--rpc-text-secondary)" }}>{fmtInt(r.holders)}</span></td>
                    <td style={tdStyle("left")}>
                      {lead ? (
                        <Link prefetch={false} href={topFanHref("candy-mlb", lead.owner)} title={lead.owner} className="rpc-mono" style={{ fontSize: 12, color: "var(--rpc-text-primary)", textDecoration: "none", whiteSpace: "nowrap" }}>
                          {truncateAddressForDisplay(lead.owner)} <span style={{ color: "var(--rpc-text-muted)" }}>{fmtInt(lead.owned)}/{fmtInt(r.players)}</span>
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
        {CANDY_SET_COMPLETERS_METHOD}
      </p>
      <div style={{ marginTop: 16, display: "flex", gap: 16, flexWrap: "wrap" }}>
        <Link href="/insights" className="rpc-mono" style={{ fontSize: 12, color: "var(--rpc-red-text)", textDecoration: "none" }}>← All insights</Link>
        <Link href="/insights/candy-mlb" className="rpc-mono" style={{ fontSize: 12, color: "var(--rpc-text-secondary)", textDecoration: "none" }}>Candy board →</Link>
        <Link href="/insights/set-completers" className="rpc-mono" style={{ fontSize: 12, color: "var(--rpc-text-secondary)", textDecoration: "none" }}>Top Shot set completers →</Link>
      </div>
    </div>
  )
}
