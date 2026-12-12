// CandySetCompletion — "Closest to completing" on a Candy set page (2026-12-11), from candy_set_completers
// (lib/candy/set-completers.ts). Server-rendered; no client JS.
//
// HONESTY: `res === null` is a failed read and says so ("does not mean nobody holds it"). A table never built yet
// says so. `[]` on a built table means the set is not ranked (fewer than 5 players, or its editions mostly carry
// no player), and says that — never "nobody is completing it".

import Link from "next/link"
import { StatCell, fmtCount } from "@/components/entity/_shared"
import { truncateAddressForDisplay } from "@/lib/address"
import { topFanHref } from "@/lib/entity/top-fans-format"
import type { CandySetCompletion } from "@/lib/candy/set-completers"

const LEADERS_SHOWN = 5

export default function CandySetCompletionSection({ res, urlSlug }: { res: CandySetCompletion | null; urlSlug: string }) {
  const muted: React.CSSProperties = { padding: "4px 0 8px", color: "var(--rpc-text-muted)", fontFamily: "var(--font-mono)", fontSize: 12 }
  if (res === null) {
    return <div role="alert" style={muted}>Couldn&rsquo;t load who is completing this set — refresh to try again. This does not mean nobody holds it.</div>
  }
  if (!res.built) {
    return <div style={muted}>Completion counts for Candy sets are still being built for the first time — check back soon.</div>
  }
  if (res.rows.length === 0) {
    return <div style={muted}>Not ranked: completion is counted for Candy sets of 5 or more players whose cards each name a player.</div>
  }
  const many = res.rows.length > 1
  return (
    <div data-testid="candy-set-completion" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {res.rows.map((r) => (
        <div key={r.set_id}>
          {many && (
            <div className="rpc-mono" style={{ fontSize: 11, color: "var(--rpc-text-secondary)", marginBottom: 6 }}>{r.set_name}</div>
          )}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <StatCell label="Players" value={fmtCount(r.players)} sub="one card of each completes it" />
            <StatCell label="Completed" value={fmtCount(r.completers)} sub="collectors" />
            <StatCell label="One card away" value={fmtCount(r.one_away)} sub="collectors" />
            <StatCell label="Holders" value={fmtCount(r.holders)} sub="hold 1+ player" />
          </div>
          {r.leaders.length > 0 && (
            <ol style={{ margin: "10px 0 0", padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 4 }}>
              {r.leaders.slice(0, LEADERS_SHOWN).map((l, i) => (
                <li key={l.owner} style={{ display: "flex", justifyContent: "space-between", gap: 12, fontSize: 13 }}>
                  <Link
                    href={topFanHref(urlSlug, l.owner)}
                    title={l.owner}
                    style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "var(--rpc-text-primary)", textDecoration: "none" }}
                  >
                    <span className="rpc-mono" style={{ color: "var(--rpc-text-muted)", marginRight: 8 }}>{i + 1}.</span>
                    <span className="rpc-mono">{truncateAddressForDisplay(l.owner)}</span>
                  </Link>
                  <span className="rpc-mono" style={{ flexShrink: 0, color: l.owned >= r.players ? "var(--rpc-red-text)" : "var(--rpc-text-secondary)" }}>
                    {fmtCount(l.owned)}/{fmtCount(r.players)}{l.owned >= r.players ? " · complete" : ""}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </div>
      ))}
      <div style={{ ...muted, padding: 0 }}>
        A slot is one player: any printing of that player fills it. Counted from Candy&rsquo;s on-chain census of every
        wallet; Candy&rsquo;s own wallets are left out and a listed card counts for its seller. Rebuilt daily.{" "}
        <Link href="/insights/candy-set-completers" style={{ color: "var(--rpc-red-text)" }}>Every Candy set →</Link>
      </div>
    </div>
  )
}
