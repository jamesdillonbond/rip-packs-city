// app/insights/allday-version-premiums/AllDayVersionPremiumsClient.tsx
//
// Client layer for NFL All Day Version Premiums (2026-12-11). The whole board arrives server-rendered (crawlable);
// this layer only sorts in memory. RPC tokens only — no hardcoded hex. Every price is a median of real sales.
"use client"

import ShowMoreRows from "@/components/ui/ShowMoreRows"
import { useMemo, useState, type CSSProperties } from "react"
import Link from "next/link"
import { FreshnessStamp } from "@/components/insights/FreshnessStamp"
import { sectionEmptyCopy } from "@/lib/entity/section-empty-copy"
import { scrollRegion } from "@/lib/a11y/scroll-region"
import { fmtUsd } from "@/lib/market-format"
import { fmtMult } from "@/lib/entity-parallel-tier-format"
import { editionRouteHref } from "@/lib/entity-href"
import {
  ALLDAY_VERSION_PREMIUMS_METHOD,
  comparisonLabel,
  type AllDayVersionPremiumsPayload,
} from "@/lib/insights/allday-version-premiums"

type SortKey = "premium" | "price" | "scarcity"

function fmtInt(n: number): string {
  return Number.isFinite(n) ? Math.round(n).toLocaleString("en-US") : "—"
}
function thStyle(align: "left" | "right"): CSSProperties {
  return { textAlign: align, padding: "10px 12px", fontFamily: "var(--font-mono)", fontSize: 10, letterSpacing: "0.1em", textTransform: "uppercase", color: "var(--rpc-text-muted)", borderBottom: "1px solid var(--rpc-border)", whiteSpace: "nowrap" }
}
function tdStyle(align: "left" | "right"): CSSProperties {
  return { textAlign: align, padding: "12px", borderBottom: "1px solid var(--rpc-border-subtle)", verticalAlign: "middle" }
}

export default function AllDayVersionPremiumsClient({
  data,
  failed,
}: {
  data: AllDayVersionPremiumsPayload
  /** The server read failed: the empty payload is a fallback, not a measurement. */
  failed: boolean
}) {
  const [sort, setSort] = useState<SortKey>("premium")

  const rows = useMemo(() => {
    const r = [...data.rows]
    r.sort((a, b) => {
      if (sort === "price") return b.version_median_usd - a.version_median_usd || b.premium_mult - a.premium_mult
      if (sort === "scarcity") return a.circulation - b.circulation || b.premium_mult - a.premium_mult
      return b.premium_mult - a.premium_mult || a.external_id.localeCompare(b.external_id)
    })
    return r
  }, [data.rows, sort])

  const chip = (active: boolean): CSSProperties => ({
    padding: "6px 12px", fontSize: 11, letterSpacing: "0.06em", textTransform: "uppercase", cursor: "pointer",
    borderRadius: 4, border: `1px solid ${active ? "var(--rpc-red)" : "var(--rpc-border)"}`,
    background: active ? "var(--rpc-red-bg)" : "transparent",
    color: active ? "var(--rpc-red-text)" : "var(--rpc-text-secondary)",
  })

  return (
    <div style={{ maxWidth: 1100, margin: "0 auto", padding: "24px 16px 60px" }}>
      <div className="rpc-mono" style={{ fontSize: 11, letterSpacing: "0.22em", color: "var(--rpc-red-text)", textTransform: "uppercase" }}>
        Rip Packs City · Insights · NFL All Day
      </div>
      <h1 style={{ margin: "10px 0 0", fontFamily: "var(--font-display)", fontWeight: 900, fontSize: 40, letterSpacing: "0.03em", color: "var(--rpc-text-primary)", textTransform: "uppercase", lineHeight: 1.03 }}>
        All Day Version Premiums
      </h1>
      <p style={{ margin: "10px 0 0", maxWidth: 760, fontSize: 15, lineHeight: 1.5, color: "var(--rpc-text-secondary)" }}>
        Many NFL All Day plays come in more than one version — a <strong style={{ color: "var(--rpc-text-primary)" }}>/25 parallel</strong> beside
        its /299, a Legendary /30 beside its Rare /300. This is what the scarcer version actually sells for against the
        widest one, from real sales.
      </p>

      <div className="rpc-mono" style={{ marginTop: 14, display: "flex", flexWrap: "wrap", gap: 16, fontSize: 11, color: "var(--rpc-text-muted)" }}>
        <span>
          {data.rows.length === 0
            ? (failed ? "Couldn’t load the board" : "No version qualifies yet")
            : `${fmtInt(data.rows.length)} versions with 3+ sales on both sides in 180 days`}
        </span>
        <span>· Read <FreshnessStamp iso={failed ? null : data.fetchedAt} /></span>
      </div>

      {data.summary.length > 0 && (
        <div style={{ marginTop: 16, display: "flex", gap: 10, flexWrap: "wrap" }}>
          {data.summary.map((s) => (
            <div key={s.label} className="rpc-card" style={{ padding: "10px 14px", minWidth: 160 }}>
              <div className="rpc-mono" style={{ fontSize: 10, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--rpc-text-muted)" }}>{s.label}</div>
              <div style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 22, color: "var(--rpc-red-text)" }}>{fmtMult(s.median_mult)}</div>
              <div className="rpc-mono" style={{ fontSize: 10, color: "var(--rpc-text-secondary)" }}>median of {fmtInt(s.rows)} plays</div>
            </div>
          ))}
        </div>
      )}

      <div style={{ marginTop: 18, display: "flex", gap: 8, flexWrap: "wrap" }}>
        {([["premium", "Biggest premium"], ["price", "Highest price"], ["scarcity", "Scarcest"]] as [SortKey, string][]).map(([k, label]) => (
          <button key={k} type="button" onClick={() => setSort(k)} className="rpc-mono" style={chip(sort === k)} aria-pressed={sort === k}>
            {label}
          </button>
        ))}
      </div>

      {rows.length === 0 ? (
        <div className="rpc-card" style={{ marginTop: 18, padding: 24, textAlign: "center", color: "var(--rpc-text-muted)", fontFamily: "var(--font-mono)", fontSize: 13 }}>
          {sectionEmptyCopy(!failed, "All Day version premiums", "No All Day version has 3 sales on both sides in the last 180 days.")}
        </div>
      ) : (
        <div className="rpc-scroll-x" {...scrollRegion("All Day version premiums")} style={{ marginTop: 14, overflowX: "auto" }}>
          <table style={{ width: "100%", minWidth: 760, borderCollapse: "collapse" }}>
            <thead>
              <tr>
                <th scope="col" style={thStyle("left")}>Play</th>
                <th scope="col" style={thStyle("left")}>Versions</th>
                <th scope="col" style={thStyle("right")}>Scarcer sells</th>
                <th scope="col" style={thStyle("right")}>Widest sells</th>
                <th scope="col" style={thStyle("right")}>Premium</th>
              </tr>
            </thead>
            <ShowMoreRows initial={25} mobileOnly>
              {rows.map((r) => (
                <tr key={r.edition_id}>
                  <td style={tdStyle("left")}>
                    <Link prefetch={false} href={editionRouteHref("nfl-all-day", r.external_id)} style={{ textDecoration: "none" }}>
                      <span style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 15, color: "var(--rpc-text-primary)" }}>{r.player_name ?? "—"}</span>
                    </Link>
                    <div className="rpc-mono" style={{ fontSize: 11, color: "var(--rpc-text-muted)" }}>{r.set_name ?? ""}</div>
                  </td>
                  <td style={tdStyle("left")}>
                    <span className="rpc-mono" style={{ fontSize: 12, color: "var(--rpc-text-secondary)", whiteSpace: "nowrap" }}>{comparisonLabel(r)}</span>
                  </td>
                  <td style={tdStyle("right")}>
                    <Link prefetch={false} href={editionRouteHref("nfl-all-day", r.external_id)} className="rpc-mono" style={{ color: "var(--rpc-text-primary)", textDecoration: "none" }}>{fmtUsd(r.version_median_usd)}</Link>
                    <div className="rpc-mono" style={{ fontSize: 10, color: "var(--rpc-text-muted)" }}>{fmtInt(r.version_sales)} sales</div>
                  </td>
                  <td style={tdStyle("right")}>
                    <Link prefetch={false} href={editionRouteHref("nfl-all-day", r.widest_external_id)} className="rpc-mono" style={{ color: "var(--rpc-text-secondary)", textDecoration: "none" }}>{fmtUsd(r.widest_median_usd)}</Link>
                    <div className="rpc-mono" style={{ fontSize: 10, color: "var(--rpc-text-muted)" }}>{fmtInt(r.widest_sales)} sales</div>
                  </td>
                  <td style={tdStyle("right")}>
                    <span style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 17, color: r.premium_mult >= 1 ? "var(--rpc-red-text)" : "var(--rpc-text-muted)" }}>{fmtMult(r.premium_mult)}</span>
                  </td>
                </tr>
              ))}
            </ShowMoreRows>
          </table>
        </div>
      )}

      <p className="rpc-mono" style={{ marginTop: 20, fontSize: 11, lineHeight: 1.55, color: "var(--rpc-text-muted)" }}>
        {ALLDAY_VERSION_PREMIUMS_METHOD}
      </p>
      <div style={{ marginTop: 16, display: "flex", gap: 16, flexWrap: "wrap" }}>
        <Link href="/insights" className="rpc-mono" style={{ fontSize: 12, color: "var(--rpc-red-text)", textDecoration: "none" }}>← All insights</Link>
        <Link href="/insights/allday-serial-premiums" className="rpc-mono" style={{ fontSize: 12, color: "var(--rpc-text-secondary)", textDecoration: "none" }}>All Day serial premiums →</Link>
        <Link href="/insights/parallel-premiums" className="rpc-mono" style={{ fontSize: 12, color: "var(--rpc-text-secondary)", textDecoration: "none" }}>Top Shot parallel premiums →</Link>
      </div>
    </div>
  )
}
