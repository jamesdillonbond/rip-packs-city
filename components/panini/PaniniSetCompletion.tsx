// PaniniSetCompletion — "Closest to completing" on a Panini set page (2026-12-11), from panini_set_completers
// (lib/insights/panini-set-completers.ts). Server-rendered; no client JS.
//
// HONESTY: `res === null` is a failed read and says so ("does not mean nobody holds it"). A table never built yet says
// so (an empty read then says nothing about this set). `[]` on a built table means the set has fewer than 5 players or
// no holder on Panini's serial pages, and says that. Every count is a floor.

import Link from "next/link"
import { StatCell, fmtCount } from "@/components/entity/_shared"
import { paniniCollectorHref } from "@/lib/insights/panini-collector-href"
import type { PaniniSetCompletion } from "@/lib/insights/panini-set-completers"

const LEADERS_SHOWN = 5

export default function PaniniSetCompletionSection({ res }: { res: PaniniSetCompletion | null }) {
  const muted: React.CSSProperties = { padding: "4px 0 8px", color: "var(--rpc-text-muted)", fontFamily: "var(--font-mono)", fontSize: 12 }
  if (res === null) {
    return <div role="alert" style={muted}>Couldn&rsquo;t load who is completing this set — refresh to try again. This does not mean nobody holds it.</div>
  }
  if (!res.built) {
    return <div style={muted}>Completion counts for Panini sets are still being built for the first time — check back soon.</div>
  }
  const rows = res.rows
  if (rows.length === 0) {
    return <div style={muted}>Not ranked: completion is counted for sets of 5 or more players with a holder on Panini&rsquo;s serial pages.</div>
  }
  const many = rows.length > 1
  return (
    <div data-testid="panini-set-completion" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {rows.map((r) => (
        <div key={`${r.product_set_id}:${r.set_name}`}>
          {many && (
            <div className="rpc-mono" style={{ fontSize: 11, color: "var(--rpc-text-secondary)", marginBottom: 6 }}>
              {r.product_name ?? `Product ${r.product_set_id}`}
            </div>
          )}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <StatCell label="Players" value={fmtCount(r.cards)} sub="one card of each completes it" />
            <StatCell label="Completed" value={fmtCount(r.completers)} sub="collectors, at least" />
            <StatCell label="One card away" value={fmtCount(r.one_away)} sub="collectors, at least" />
            <StatCell label="Holders" value={fmtCount(r.holders)} sub="hold 1+ player" />
          </div>
          {r.leaders.length > 0 && (
            <ol style={{ margin: "10px 0 0", padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 4 }}>
              {r.leaders.slice(0, LEADERS_SHOWN).map((l, i) => (
                <li key={l.owner} style={{ display: "flex", justifyContent: "space-between", gap: 12, fontSize: 13 }}>
                  <Link href={paniniCollectorHref(l.owner)} style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "var(--rpc-text-primary)", textDecoration: "none" }}>
                    <span className="rpc-mono" style={{ color: "var(--rpc-text-muted)", marginRight: 8 }}>{i + 1}.</span>{l.owner}
                  </Link>
                  <span className="rpc-mono" style={{ flexShrink: 0, color: l.owned >= r.cards ? "var(--rpc-red-text)" : "var(--rpc-text-secondary)" }}>
                    {fmtCount(l.owned)}/{fmtCount(r.cards)}{l.owned >= r.cards ? " · complete" : ""}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </div>
      ))}
      <div style={{ ...muted, padding: 0 }}>
        Held at least one card of each player, read from Panini&rsquo;s serial pages, so counts are at least what is shown. Rebuilt daily.{" "}
        <Link href="/insights/panini-set-completers" style={{ color: "var(--rpc-red-text)" }}>Every Panini set →</Link>
      </div>
    </div>
  )
}
