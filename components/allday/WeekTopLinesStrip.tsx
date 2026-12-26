// components/allday/WeekTopLinesStrip.tsx
//
// The NFL All Day overview's "last game week" strip (2026-12-24): the three best offensive and three best defensive lines
// among players who have All Day Moments, each with his cheapest live ask, and the way into /insights/allday-big-weeks.
// Shown only while the latest week is recent, so it leaves by itself in the offseason. A failed read renders nothing: the
// overview makes no claim about the week it could not read.

import Link from "next/link"
import { fmtUsd } from "@/components/entity/_shared"
import { fetchBoardForPage } from "@/lib/insights/board-page-fetch"
import { fetchWeekTopLines, nflWeekName, weekLine, weekPlayerHref, weekSpan, type WeekRow, type WeekTopLines } from "@/lib/insights/nfl-weeks-board"
import { errorKeepingCode } from "@/lib/error-keeping-code"

function Lines({ title, rows }: { title: string; rows: WeekRow[] }) {
  if (rows.length === 0) return null
  return (
    <div style={{ minWidth: 0 }}>
      <h3 className="rpc-mono" style={{ margin: "0 0 4px", fontSize: 11, fontWeight: 700, letterSpacing: "0.08em", color: "var(--rpc-text-muted)" }}>
        {title}
      </h3>
      <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {rows.map((r) => {
          const href = weekPlayerHref(r)
          const name = r.allday_name ?? r.player_name
          return (
            <li key={r.espn_id} style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "8px 0", borderTop: "1px solid var(--rpc-border)" }}>
              <span style={{ minWidth: 0 }}>
                {href ? (
                  <Link prefetch={false} href={href} style={{ fontWeight: 700, fontSize: 14, color: "var(--rpc-text-primary)" }}>
                    {name}
                  </Link>
                ) : (
                  <span style={{ fontWeight: 700, fontSize: 14, color: "var(--rpc-text-primary)" }}>{name}</span>
                )}
                {r.team_abbr ? <span className="rpc-mono" style={{ fontSize: 11, color: "var(--rpc-text-muted)" }}> {r.team_abbr}</span> : null}
                <span className="rpc-mono" style={{ display: "block", fontSize: 11, color: "var(--rpc-text-secondary)", overflowWrap: "anywhere" }}>{weekLine(r)}</span>
              </span>
              <span className="rpc-mono" style={{ flex: "0 0 auto", textAlign: "right", fontSize: 12, color: "var(--rpc-text-primary)" }}>
                {r.floor_ask != null ? `From ${fmtUsd(r.floor_ask)}` : "None listed"}
                <span style={{ display: "block", fontSize: 11, color: "var(--rpc-text-muted)" }}>
                  {r.editions} {r.editions === 1 ? "Moment" : "Moments"}
                </span>
              </span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

export function WeekTopLinesView({ data }: { data: WeekTopLines | null }) {
  if (!data) return null
  const name = nflWeekName(data.week)
  return (
    <section className="rpc-card" data-testid="allday-week-top-lines" style={{ padding: "16px 20px" }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, flexWrap: "wrap", marginBottom: 10 }}>
        <h2 style={{ margin: 0, fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 18, color: "var(--rpc-text-primary)" }}>
          {name ? `NFL ${name}` : "Last game week"}: top lines{data.gamesSoFar != null ? " so far" : ""}
          <span className="rpc-mono" style={{ marginLeft: 8, fontSize: 11, fontWeight: 400, color: "var(--rpc-text-muted)" }}>
            {weekSpan(data.week)}
            {data.gamesSoFar != null ? ` · ${data.gamesSoFar} ${data.gamesSoFar === 1 ? "game" : "games"}` : ""}
          </span>
        </h2>
        <span style={{ display: "flex", flexWrap: "wrap", gap: "4px 16px" }}>
          <Link prefetch={false} href="/insights/allday-big-weeks" className="rpc-mono" style={{ fontSize: 12, color: "var(--rpc-red-text)" }}>
            Every player, and yours →
          </Link>
          <Link prefetch={false} href="/insights/allday-playoff-race" className="rpc-mono" style={{ fontSize: 12, color: "var(--rpc-red-text)" }}>
            Road to the Super Bowl →
          </Link>
        </span>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 280px), 1fr))", gap: "14px 28px" }}>
        <Lines title="OFFENSE" rows={data.offense} />
        <Lines title="DEFENSE" rows={data.defense} />
      </div>
    </section>
  )
}

export default async function WeekTopLinesStrip() {
  const { data } = await fetchBoardForPage<WeekTopLines | null>("All Day week top lines", null, async (db) => {
    const r = await fetchWeekTopLines(db)
    if (r.error) throw errorKeepingCode(r.error, "week top lines read failed")
    return r.data
  })
  return <WeekTopLinesView data={data} />
}
