// PaniniProductSetCompletion — "Set Completion" on a Panini product page (2026-12-11 evening), from panini_set_completers
// (lib/insights/panini-set-completers.ts fetchPaniniSetCompletionForProduct). Server-rendered; no client JS.
//
// HONESTY: `res === null` is a failed read and says so. A table never built says so. A built table with no ranked set for
// this product says why (fewer than 5 players, or no holder on Panini's serial pages). Every count is a floor.

import Link from "next/link"
import { StatCell, fmtCount } from "@/components/entity/_shared"
import { scrollRegion } from "@/lib/a11y/scroll-region"
import type { PaniniProductSetCompletion } from "@/lib/insights/panini-set-completers"

export default function PaniniProductSetCompletionSection({ res, collection }: { res: PaniniProductSetCompletion | null; collection: string }) {
  const muted: React.CSSProperties = { padding: "4px 0 8px", color: "var(--rpc-text-muted)", fontFamily: "var(--font-mono)", fontSize: 12 }
  if (res === null) {
    return <div role="alert" style={muted}>Couldn&rsquo;t load set completion for this product — refresh to try again. This does not mean nobody has completed a set.</div>
  }
  if (!res.built) {
    return <div style={muted}>Completion counts for Panini sets are still being built for the first time — check back soon.</div>
  }
  if (res.setsRanked === 0) {
    return <div style={muted}>No set of this product is ranked yet: completion is counted for sets of 5 or more players with a holder on Panini&rsquo;s serial pages.</div>
  }
  return (
    <div data-testid="panini-product-set-completion" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        <StatCell label="Sets ranked" value={fmtCount(res.setsRanked)} sub="5+ players" />
        <StatCell label="Completed by someone" value={fmtCount(res.setsWithCompleter)} sub="sets with 1+ completer" />
      </div>
      <div className="rpc-scroll-x" {...scrollRegion("Most-completed sets in this product")}>
        <table style={{ borderCollapse: "collapse", width: "100%", minWidth: 420 }}>
          <thead>
            <tr>
              {["Most-completed sets", "Players", "Completed", "1 away", "Holders"].map((h, i) => (
                <th key={h} scope="col" style={{ textAlign: i === 0 ? "left" : "right", padding: "6px 8px", fontFamily: "var(--font-mono)", fontSize: 10, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--rpc-text-muted)", borderBottom: "1px solid var(--rpc-border)" }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {res.rows.map((r) => {
              const cell: React.CSSProperties = { textAlign: "right", padding: "6px 8px", fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--rpc-text-secondary)", borderBottom: "1px solid var(--rpc-border-subtle, var(--rpc-border))" }
              return (
                <tr key={`${r.product_set_id}:${r.set_name}`}>
                  <td style={{ ...cell, textAlign: "left", color: "var(--rpc-text-primary)" }}>
                    {r.set_slug ? <Link href={`/${collection}/set/${encodeURIComponent(r.set_slug)}`} prefetch={false} style={{ color: "inherit" }}>{r.set_name}</Link> : r.set_name}
                  </td>
                  <td style={cell}>{fmtCount(r.cards)}</td>
                  <td style={{ ...cell, color: r.completers > 0 ? "var(--rpc-red-text)" : "var(--rpc-text-muted)" }}>{fmtCount(r.completers)}</td>
                  <td style={cell}>{fmtCount(r.one_away)}</td>
                  <td style={cell}>{fmtCount(r.holders)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <div style={{ ...muted, padding: 0 }}>
        A set is completed by holding one card of every player in it, read from Panini&rsquo;s serial pages, so counts are at least what is shown.{" "}
        <Link href="/insights/panini-set-completers" style={{ color: "var(--rpc-red-text)" }}>Every Panini set →</Link>
      </div>
    </div>
  )
}
