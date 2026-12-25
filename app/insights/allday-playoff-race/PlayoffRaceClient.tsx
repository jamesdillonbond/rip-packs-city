"use client"

// app/insights/allday-playoff-race/PlayoffRaceClient.tsx
//
// The 32 teams, rendered on the server and sorted / filtered in the browser. FACTS only: records, sale counts, asks. No
// projection, no odds, no FMV, no confidence. A failed read is a banner line, never "no teams". `children` is the server's
// past-runs panel.

import { useMemo, useState, type CSSProperties, type ReactNode } from "react"
import Link from "next/link"
import { onTablistKeyDown } from "@/lib/a11y/tablist-keys"
import {
  MIN_PREV_SALES,
  RACE_SORTS,
  changeWords,
  isAlive,
  marketTotals,
  recordLine,
  salesChange,
  sortTeams,
  statusLine,
  teamHref,
  type RaceSort,
  type TeamRow,
} from "@/lib/insights/allday-playoff-race"

const SORT: Record<RaceSort, { label: string; blurb: string }> = {
  standings: { label: "Standings", blurb: "By conference and playoff seed. Seeds 1 to 7 in each conference make the playoffs." },
  momentum: { label: "Gaining most", blurb: "Moment sales in the last 14 days against the 14 before, biggest rise first." },
  sold: { label: "Most sold", blurb: "Most Moments sold in the last 14 days." },
}
const th: CSSProperties = { padding: "8px 6px", fontWeight: 600 }
const td: CSSProperties = { padding: "10px 6px", verticalAlign: "top" }
function chip(on: boolean): CSSProperties {
  return {
    padding: "6px 12px", borderRadius: 999, fontSize: 12, cursor: "pointer", fontFamily: "var(--font-mono)",
    border: `1px solid ${on ? "var(--rpc-red)" : "var(--rpc-border)"}`,
    background: on ? "var(--rpc-red-fill)" : "transparent", color: on ? "#fff" : "var(--rpc-text-secondary)",
  }
}
function usd(n: number): string {
  return n >= 100 ? `$${Math.round(n).toLocaleString("en-US")}` : `$${n.toFixed(2)}`
}
function pt(iso: string | null | undefined): string | null {
  if (!iso) return null
  return new Date(iso).toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) + " PT"
}

export default function PlayoffRaceClient({ teams, failed, children }: { teams: TeamRow[]; failed: boolean; children?: ReactNode }) {
  const alive = useMemo(() => teams.filter(isAlive), [teams])
  // From the Super Bowl on, one team is left: then the whole league is the useful default.
  const [all, setAll] = useState(alive.length <= 1)
  const [sort, setSort] = useState<RaceSort>("standings")
  const market = useMemo(() => marketTotals(teams), [teams])
  const rows = useMemo(() => sortTeams(all ? teams : alive, sort), [teams, alive, all, sort])
  const clinched = alive.filter((t) => t.status === "in").length

  return (
    <main style={{ maxWidth: 1080, margin: "0 auto", padding: "32px 16px 80px" }}>
      <header style={{ marginBottom: 20 }}>
        <div className="rpc-label" style={{ color: "var(--rpc-red-text)", letterSpacing: "0.12em", fontSize: 11 }}>SURFACE · LIVE</div>
        <h1 style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: "clamp(28px, 5vw, 44px)", letterSpacing: "0.5px", textTransform: "uppercase", margin: "6px 0 10px", lineHeight: 1.02 }}>
          Road to the Super Bowl
        </h1>
        <p style={{ color: "var(--rpc-text-secondary)", maxWidth: 760, fontSize: 15, lineHeight: 1.5 }}>
          Which NFL teams are still alive, whether collectors are buying their NFL All Day Moments, and what past playoff runs did to prices.
        </p>
      </header>

      {failed ? (
        <div style={{ padding: 32, textAlign: "center", color: "var(--rpc-text-muted)" }}>
          Couldn&apos;t load the teams just now. This says nothing about the standings or the market.
        </div>
      ) : (
        <>
          {alive.length > 1 ? (
            <p data-testid="race-count" style={{ fontSize: 14, color: "var(--rpc-text-primary)", margin: "0 0 12px" }}>
              <strong>{alive.length} teams still alive</strong>
              {clinched > 0 && clinched < alive.length ? `, ${clinched} with a playoff place clinched` : ""}.
            </p>
          ) : null}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 8 }}>
            <div role="tablist" onKeyDown={onTablistKeyDown} tabIndex={-1} aria-label="Sort" style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              {RACE_SORTS.map((k) => (
                <button key={k} role="tab" type="button" aria-selected={sort === k} tabIndex={sort === k ? 0 : -1} onClick={() => setSort(k)} className="rpc-mono" style={chip(sort === k)}>
                  {SORT[k].label}
                </button>
              ))}
            </div>
            {alive.length > 1 ? (
              <button type="button" aria-pressed={all} onClick={() => setAll((v) => !v)} className="rpc-mono" style={chip(all)}>
                {all ? "Showing all 32" : "Show all 32"}
              </button>
            ) : null}
          </div>
          <p style={{ fontSize: 12, color: "var(--rpc-text-muted)", margin: "0 0 6px" }}>{SORT[sort].blurb}</p>
          {market && market.change != null ? (
            <p data-testid="race-market" style={{ fontSize: 12, color: "var(--rpc-text-secondary)", margin: "0 0 14px" }}>
              All 32 teams together: {market.sold.toLocaleString("en-US")} Moments sold in the last 14 days,{" "}
              <strong style={{ color: "var(--rpc-text-primary)" }}>{changeWords(market.change)}</strong>
              {changeWords(market.change) === "level" ? " with" : " than"} the 14 before. Read one team&apos;s change against that.
            </p>
          ) : null}
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontFamily: "var(--font-mono)", fontSize: 12 }}>
              <thead>
                <tr style={{ textAlign: "left", color: "var(--rpc-text-muted)", fontSize: 10, textTransform: "uppercase", letterSpacing: "0.06em" }}>
                  <th scope="col" style={{ ...th, paddingLeft: 0 }}>Team</th>
                  <th scope="col" style={{ ...th, textAlign: "right" }}>Sold, 14 days</th>
                  <th scope="col" style={{ ...th, textAlign: "right" }}>Spent</th>
                  <th scope="col" style={{ ...th, textAlign: "right" }}>Cheapest</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((t) => {
                  const c = salesChange(t)
                  const href = teamHref(t)
                  return (
                    <tr key={t.team_abbr} data-team={t.team_abbr} style={{ borderTop: "1px solid var(--rpc-border)" }}>
                      <td style={{ ...td, paddingLeft: 0 }}>
                        {href ? (
                          <Link href={href} prefetch={false} style={{ color: "var(--rpc-text-primary)", fontWeight: 700, textDecoration: "none" }}>{t.team_name}</Link>
                        ) : (
                          <span style={{ color: "var(--rpc-text-primary)", fontWeight: 700 }}>{t.team_name}</span>
                        )}
                        <div style={{ fontSize: 11, color: "var(--rpc-text-secondary)" }}>
                          {recordLine(t)} · {t.conference}{t.seed != null && t.status !== "out" ? ` seed ${t.seed}` : ""}
                        </div>
                        <div style={{ fontSize: 11, color: t.status === "out" ? "var(--rpc-text-muted)" : "var(--rpc-text-secondary)" }}>{statusLine(t)}</div>
                      </td>
                      <td style={{ ...td, textAlign: "right", whiteSpace: "nowrap" }}>
                        <span style={{ color: "var(--rpc-text-primary)", fontWeight: 700 }}>{t.sales_14d != null ? t.sales_14d.toLocaleString("en-US") : "—"}</span>
                        {c != null ? <div style={{ fontSize: 11, color: "var(--rpc-text-secondary)" }}>{changeWords(c)}</div> : null}
                        {t.sales_prev_14d != null ? <div style={{ fontSize: 10, color: "var(--rpc-text-muted)" }}>{t.sales_prev_14d.toLocaleString("en-US")} before</div> : null}
                      </td>
                      <td style={{ ...td, textAlign: "right", color: "var(--rpc-text-secondary)" }}>{t.volume_14d != null ? usd(t.volume_14d) : "—"}</td>
                      <td style={{ ...td, textAlign: "right" }}>
                        {t.floor_ask != null && t.floor_external_id ? (
                          <Link href={`/nfl-all-day/edition/${encodeURIComponent(t.floor_external_id)}`} prefetch={false} style={{ color: "var(--rpc-text-primary)", textDecoration: "none" }}>{usd(t.floor_ask)}</Link>
                        ) : (
                          <span style={{ color: "var(--rpc-text-muted)" }}>{t.editions != null ? "None listed" : "—"}</span>
                        )}
                        {t.editions != null ? <div style={{ fontSize: 10, color: "var(--rpc-text-muted)" }}>{t.listed_editions}/{t.editions} listed</div> : null}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <p style={{ marginTop: 14, fontSize: 11, color: "var(--rpc-text-muted)", lineHeight: 1.5 }}>
            Records and seeds are the league&apos;s. A team&apos;s Moments are the ones showing that team, older names included (St. Louis Rams), not
            the players on its roster today. Sold = marketplace sales, sell-backs left out; no percentage under {MIN_PREV_SALES} sales. Cheapest = the
            lowest live listing now.{" "}
            {pt(teams[0]?.standings_at) ? `Standings read ${pt(teams[0]?.standings_at)}. ` : ""}
            {pt(teams[0]?.market_at) ? `Sales read ${pt(teams[0]?.market_at)}.` : ""}{" "}
            <Link href="/insights/allday-big-weeks" prefetch={false} style={{ color: "var(--rpc-red-text)" }}>This week&apos;s best games →</Link>
          </p>
        </>
      )}
      {children}
    </main>
  )
}
