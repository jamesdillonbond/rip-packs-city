// TopShotSetCompletion — "Closest to completing" on a Top Shot set page (2026-12-11), from topshot_set_completers
// (lib/topshot/set-completers.ts). Server-rendered; no client JS.
//
// HONESTY: `res === null` is a failed read and says so ("does not mean nobody holds it"). A table never built yet
// says so. `[]` on a built table means RPC has not indexed enough of the set to rank it, and says that — never
// "nobody is completing it". Every count is a floor ("at least").

import Link from "next/link"
import { StatCell, fmtCount } from "@/components/entity/_shared"
import { truncateAddressForDisplay } from "@/lib/address"
import { topFanHref } from "@/lib/entity/top-fans-format"
import { shortSeriesLabel } from "@/lib/series-label"
import type { TopShotSetCompletion } from "@/lib/topshot/set-completers"

const LEADERS_SHOWN = 5

export default function TopShotSetCompletionSection({ res }: { res: TopShotSetCompletion | null }) {
  const muted: React.CSSProperties = { padding: "4px 0 8px", color: "var(--rpc-text-muted)", fontFamily: "var(--font-mono)", fontSize: 12 }
  if (res === null) {
    return <div role="alert" style={muted}>Couldn&rsquo;t load who is completing this set — refresh to try again. This does not mean nobody holds it.</div>
  }
  if (!res.built) {
    return <div style={muted}>Completion counts for Top Shot sets are still being built for the first time — check back soon.</div>
  }
  if (res.rows.length === 0) {
    return (
      <div style={muted}>
        Not ranked yet: RPC ranks a set once its ownership index covers every base play and at least 90% of the copies.
        {" "}<Link href="/insights/set-completers" style={{ color: "var(--rpc-red-text)" }}>Set completers →</Link>
      </div>
    )
  }
  const many = res.rows.length > 1
  return (
    <div data-testid="topshot-set-completion" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {res.rows.map((r) => (
        <div key={r.set_id_onchain}>
          {many && (
            <div className="rpc-mono" style={{ fontSize: 11, color: "var(--rpc-text-secondary)", marginBottom: 6 }}>
              {r.set_name}
              {r.series != null ? ` · ${shortSeriesLabel(r.series, "nba-top-shot")}` : ""}
            </div>
          )}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <StatCell label="Base plays" value={fmtCount(r.plays)} sub="one Moment of each completes it" />
            <StatCell label="Completed" value={`${fmtCount(r.completers)}+`} sub="collectors, at least" />
            <StatCell label="One play away" value={`${fmtCount(r.one_away)}+`} sub="collectors, at least" />
            <StatCell label="Holders" value={`${fmtCount(r.holders)}+`} sub="hold 1+ play" />
          </div>
          {r.leaders.length > 0 && (
            <ol style={{ margin: "10px 0 0", padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 4 }}>
              {r.leaders.slice(0, LEADERS_SHOWN).map((l, i) => (
                <li key={l.owner} style={{ display: "flex", justifyContent: "space-between", gap: 12, fontSize: 13 }}>
                  <Link
                    href={topFanHref("nba-top-shot", l.owner)}
                    title={l.username ?? l.owner}
                    style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "var(--rpc-text-primary)", textDecoration: "none" }}
                  >
                    <span className="rpc-mono" style={{ color: "var(--rpc-text-muted)", marginRight: 8 }}>{i + 1}.</span>
                    <span className="rpc-mono">{l.username ?? truncateAddressForDisplay(l.owner)}</span>
                  </Link>
                  <span className="rpc-mono" style={{ flexShrink: 0, color: l.owned >= r.plays ? "var(--rpc-red-text)" : "var(--rpc-text-secondary)" }}>
                    {fmtCount(l.owned)}/{fmtCount(r.plays)}{l.owned >= r.plays ? " · complete" : ""}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </div>
      ))}
      <div style={{ ...muted, padding: 0 }}>
        A slot is one base play: any serial of that play fills it; parallels don&rsquo;t count, as in Top Shot&rsquo;s own set
        completion. Counted from RPC&rsquo;s on-chain ownership index; linked Dapper accounts count as one collector and
        Dapper&rsquo;s own accounts are left out. Copies the index has not read can&rsquo;t add to a count, so these are
        floors. Rebuilt daily.
      </div>
    </div>
  )
}
