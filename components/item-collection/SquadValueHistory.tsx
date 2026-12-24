"use client"

// components/item-collection/SquadValueHistory.tsx
//
// "Squad value by day" in the MFL Binder (2026-12-24), the twin of the other collections' portfolio value by day.
// Three states: the read failed, nothing recorded yet, days. A day with no priced Player is not "$0".

import { formatCount, formatCurrency } from "@/lib/format"
import ShowMoreItems from "@/components/ui/ShowMoreItems"
import type { SquadValueDay } from "@/lib/flow-items/mfl-squad-value"

const muted: React.CSSProperties = { color: "var(--rpc-text-secondary)", fontFamily: "var(--font-mono)", fontSize: 13, lineHeight: 1.6 }
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

/** "2026-12-24" → "Dec 24", with the year when it is not `year`. */
export function dayText(day: string, year: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  return m ? `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}${m[1] === year ? "" : `, ${m[1]}`}` : day
}

/**
 * Pure: the line's points in a 0..100 by 0..40 box, oldest first, spaced by DATE so a missed day leaves its gap.
 * The box spans at least 10 % of the highest value, so a $1 move on a $500 squad is not drawn as a cliff.
 */
export function linePoints(days: SquadValueDay[]): Array<{ x: number; y: number; d: SquadValueDay }> {
  const rows = [...days].filter((d) => d.priced > 0).sort((a, b) => a.day.localeCompare(b.day))
  if (rows.length < 2) return []
  const t = rows.map((r) => Date.parse(`${r.day}T00:00:00Z`))
  const v = rows.map((r) => r.value_usd)
  const [t0, t1, min, max] = [t[0], t[t.length - 1], Math.min(...v), Math.max(...v)]
  const span = Math.max(max - min, max * 0.1)
  const lo = (min + max - span) / 2
  return rows.map((d, i) => ({ x: (100 * (t[i] - t0)) / (t1 - t0), y: span > 0 ? 38 - (36 * (v[i] - lo)) / span : 20, d }))
}

export default function SquadValueHistory({ days, since }: { days: SquadValueDay[] | null; since: string }) {
  const rows = days ? [...days].sort((a, b) => b.day.localeCompare(a.day)) : []
  const year = rows[0]?.day.slice(0, 4) ?? since.slice(0, 4)
  const pts = linePoints(rows)
  const priced = rows.filter((r) => r.priced > 0)
  const change = priced.length >= 2 ? { usd: priced[0].value_usd - priced[1].value_usd, from: priced[1].day, players: priced[0].players - priced[1].players } : null
  return (
    <div data-squad-value={days === null ? "failed" : rows.length === 0 ? "empty" : "days"} style={{ margin: "12px 0" }}>
      <h3 style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 15, letterSpacing: "0.04em", textTransform: "uppercase", margin: "0 0 4px" }}>Squad value by day</h3>
      {days === null ? <p style={muted} data-state="read-failed">{"Couldn't load this squad's value history right now. Try again in a minute."}</p>
        : rows.length === 0 ? <p style={muted}>{`Nothing recorded for this wallet yet. RPC records every squad it has found once each morning, since ${dayText(since, year)}.`}</p> : (
          <>
            {change ? <p style={muted}>{`${change.usd === 0 ? "No change" : `${change.usd > 0 ? "Up" : "Down"} ${formatCurrency(Math.abs(change.usd))}`} since ${dayText(change.from, year)}${change.players !== 0 ? `, with ${formatCount(Math.abs(change.players))} ${change.players > 0 ? "more" : "fewer"} ${Math.abs(change.players) === 1 ? "Player" : "Players"}` : ""}.`}</p> : null}
            {pts.length > 0 ? (
              <svg viewBox="0 0 100 40" preserveAspectRatio="none" role="img" aria-label={`Squad value from ${dayText(pts[0].d.day, year)} to ${dayText(pts[pts.length - 1].d.day, year)}: ${formatCurrency(pts[0].d.value_usd)} to ${formatCurrency(pts[pts.length - 1].d.value_usd)}`} style={{ width: "100%", height: 80, display: "block", margin: "8px 0" }}>
                <polyline points={pts.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(" ")} fill="none" stroke="var(--rpc-text-primary)" strokeWidth={2} vectorEffect="non-scaling-stroke" />
              </svg>
            ) : null}
            <div style={{ display: "grid" }}>
              <ShowMoreItems initial={5} noun="days">
                {rows.map((r) => (
                  <div key={r.day} style={{ ...muted, display: "flex", justifyContent: "space-between", gap: 12, borderTop: "1px solid var(--rpc-border)", padding: "6px 0" }}>
                    <span>{dayText(r.day, year)}</span>
                    <span style={{ textAlign: "right" }}><b style={{ color: "var(--rpc-text-primary)" }}>{r.priced > 0 ? formatCurrency(r.value_usd) : "Not priced"}</b>{` · ${formatCount(r.priced)} of ${formatCount(r.players)} Players priced`}</span>
                  </div>
                ))}
              </ShowMoreItems>
            </div>
            <p style={{ ...muted, fontSize: 12, marginTop: 4 }}>{`The squad estimate, recorded each morning since ${dayText(since, year)}. It moves when Players are bought or sold and when recent sales move. A Player's new rating can take up to a week to count here.`}</p>
          </>
        )}
    </div>
  )
}
