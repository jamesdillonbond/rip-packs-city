// components/item-collection/MflNav.tsx
//
// MFL's sections and their addresses (2026-12-24), and the season strip on the overview. The row that moves
// between the sections is MflNavBar.tsx, mounted once in the collection layout.

import { muted } from "@/components/item-collection/ItemParts"
import { mflSeasonNow, seasonDateLabel, type MflSeasonNow } from "@/lib/flow-items/mfl-season"
import type { MflDailyRow } from "@/lib/flow-items/read"
import { formatCount } from "@/lib/format"

export const MFL_VIEWS = ["players", "clubs", "packs", "sales"] as const
export type MflView = (typeof MFL_VIEWS)[number]

export const MFL_VIEW_LABEL: Record<MflView, string> = { players: "Players", clubs: "Clubs", packs: "Packs", sales: "Sales" }

/** A section's address. Players is the Market tab itself. */
export function mflViewHref(view: MflView): string {
  return view === "players" ? "/mfl/market" : `/mfl/market?view=${view}`
}

/**
 * Pure: which section a Market address opens. Links made before 2026-12-24 filtered sales with no `view`
 * (?kind=club, ?min=85, ?page=2), so any sales filter still opens the sales list.
 */
export function mflViewFrom(sp: Record<string, string | string[] | undefined>): MflView {
  const raw = Array.isArray(sp.view) ? sp.view[0] : sp.view
  const known = MFL_VIEWS.find((v) => v === raw)
  if (known) return known
  return ["kind", "min", "max", "sort", "page"].some((k) => sp[k] !== undefined && sp[k] !== "") ? "sales" : "players"
}

/** Pure: sales a day with the transfer window open and since it closed, whole days only. Null unless both spans are in `rows`. */
export function windowPace(rows: MflDailyRow[], season: MflSeasonNow, opened: string): { open: number; openFrom: string; openTo: string; closed: number; closedFrom: string; closedTo: string } | null {
  const closedOn = season.dates.find((d) => d.id === "window-closed")?.date
  const reopens = season.dates.find((d) => d.id === "window-opens")?.date
  if (!closedOn || !reopens || rows.length < 2) return null
  // The last row is today, still going; the day the window opened and the day it closed are part days.
  const whole = rows.slice(0, -1)
  if (whole[0].day > opened) return null
  const open = whole.filter((r) => r.day > opened && r.day < closedOn)
  const closed = whole.filter((r) => r.day > closedOn && r.day < reopens)
  if (open.length === 0 || closed.length < 3) return null
  const mean = (x: MflDailyRow[]) => Math.round(x.reduce((a, r) => a + r.sales, 0) / x.length)
  return { open: mean(open), openFrom: open[0].day, openTo: open[open.length - 1].day, closed: mean(closed), closedFrom: closed[0].day, closedTo: closed[closed.length - 1].day }
}

/** Pure: the section an MFL address belongs to; null on the overview; undefined where the row is not shown (the binder has its own Players / Clubs / Packs filter). */
export function mflSectionOf(pathname: string, sp: Record<string, string>): MflView | null | undefined {
  if (/^\/mfl\/collection\/?$/.test(pathname)) return undefined
  if (/^\/mfl\/market\/?$/.test(pathname)) return mflViewFrom(sp)
  const kind = /^\/mfl\/item\/([a-z-]+)\//.exec(pathname)?.[1]
  return kind === "player" ? "players" : kind === "club" ? "clubs" : kind === "pack" || kind === "pack-type" ? "packs" : null
}

/** The day MFL opened Season 19's transfer window and registration (@playMFL, 2026-12-06). */
export const MFL_WINDOW_OPENED = "2026-12-08"

/** Where MFL's season is, and what is next. Renders nothing once the calendar it was given has run out. */
export function MflSeasonStrip({ accent, daily, now }: { accent: string; daily: MflDailyRow[] | null; now?: number }) {
  const season = mflSeasonNow(now)
  if (!season) return null
  // The last thing that happened, then everything still to come.
  const past = season.dates.filter((d) => d.state === "past")
  const shown = [...past.slice(-1), ...season.dates.filter((d) => d.state !== "past")]
  const pace = daily ? windowPace(daily, season, MFL_WINDOW_OPENED) : null
  return (
    <section className="rpc-card" style={{ padding: 16, marginBottom: 16 }} aria-label={`Season ${season.season}`} data-panel="mfl-season">
      <h2 style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 18, letterSpacing: "0.04em", textTransform: "uppercase", color: "var(--rpc-text-primary)", margin: "0 0 12px" }}>{`Season ${season.season}`}</h2>
      <ol style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 12 }}>
        {shown.map((d) => (
          <li key={d.id} data-state={d.state} style={{ borderTop: `2px solid ${d.state === "next" ? accent : "var(--rpc-border)"}`, paddingTop: 8 }}>
            <div style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 18, color: d.state === "past" ? "var(--rpc-text-secondary)" : "var(--rpc-text-primary)" }}>{seasonDateLabel(d.date)}</div>
            <div style={{ ...muted, fontSize: 12 }}>{d.label}{d.id === "next-season" ? "; every Player turns a year older" : ""}</div>
          </li>
        ))}
      </ol>
      {pace ? (
        <p style={{ ...muted, marginTop: 12 }} data-fact="window-pace">
          {`Sales a day: ${formatCount(pace.open)} from ${seasonDateLabel(pace.openFrom)} to ${seasonDateLabel(pace.openTo)}, with the transfer window open; ${formatCount(pace.closed)} from ${seasonDateLabel(pace.closedFrom)} to ${seasonDateLabel(pace.closedTo)}, with it closed.`}
        </p>
      ) : null}
      <p style={{ ...muted, fontSize: 12, marginTop: 8 }}>{"Dates from "}<a href={season.source} target="_blank" rel="noopener noreferrer">{"MFL's competitions page"}</a>{"."}</p>
    </section>
  )
}
