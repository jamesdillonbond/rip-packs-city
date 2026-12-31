// lib/flow-items/mfl-season.ts
//
// MFL's season: its calendar, and what a season turn does to an age RPC has stored (2026-12-24).
//
// Every MFL Player ages a year when a season turns (MFL's own Season 19 rollover notice, @playMFL,
// 2026-12-06). RPC's detector (get_mfl_last_age_turn, 12-11) needs 200+ Players re-read older on ONE
// Pacific day. The age log began on 12-11, days AFTER the Season 19 turn, so the changes trickled in at
// 4-73 a day, the detector stayed silent, and the 12-21 read concluded that each Player ages on its own
// date. The log itself says otherwise (read 2026-12-24):
//   * all 198 logged changes are exactly +1, and none has an OLD read after 2026-12-08 06:09Z;
//   * of 1,725 Players first seen listed after 12-08 23:47Z and re-read since 12-12, none changed age;
//   * of 160 seen only before then and re-read since 12-12, 126 changed.
// A trickle cannot do that. The turn is recorded here with the two reads that bound it, and an age read
// before it is a year old. The detector still runs: a turn it finds later is used beside this list.

import type { MflDailyRow } from "@/lib/flow-items/read"

export interface MflSeasonTurn {
  season: number
  /** The last read RPC knows was BEFORE the turn. */
  after: string
  /** The first read known to be AFTER it. An age read before this moment is a year old. */
  before: string
}

export const MFL_SEASON_TURNS: readonly MflSeasonTurn[] = [
  { season: 19, after: "2026-12-08T06:09:20Z", before: "2026-12-08T23:47:59Z" },
]

export interface MflSeasonDate {
  id: string
  /** What happens, as a short label. */
  label: string
  /** The same label once the day has come, where `label` would read as still ahead ("reopens"). */
  labelPast?: string
  /** MFL's date, YYYY-MM-DD (MFL gives a day, not a time). */
  date: string
}

/**
 * Season 19, from MFL's own competitions page (app.playmfl.com/competitions: registration Dec 8, transfer
 * window Dec 30, playoffs Jan 15, next season Jan 19) and @playMFL (Matchday 1 "this Wednesday", Dec 16;
 * the window "closes on Friday", Dec 18). Read 2026-12-24. `next` is the turn: past it, nothing here is
 * shown as current until a session adds Season 20.
 */
export const MFL_SEASON = {
  season: 19,
  source: "https://app.playmfl.com/competitions",
  dates: [
    { id: "matchday-1", label: "Matchday 1", date: "2026-12-16" },
    { id: "window-closed", label: "Transfer window closed", date: "2026-12-18" },
    { id: "window-opens", label: "Transfer window reopens", labelPast: "Transfer window reopened", date: "2026-12-30" },
    { id: "playoffs", label: "Playoffs start", labelPast: "Playoffs started", date: "2027-01-15" },
    { id: "next-season", label: "Season 20 starts", date: "2027-01-19" },
  ] as const satisfies readonly MflSeasonDate[],
} as const

/** Today's date in Pacific time, YYYY-MM-DD. */
export function pacificDate(now: number): string {
  return new Date(now).toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" })
}

/** "Dec 30" from a calendar date (no time zone involved: MFL gives a day). */
export function seasonDateLabel(date: string): string {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })
}

export interface MflSeasonNow {
  season: number
  source: string
  dates: Array<MflSeasonDate & { state: "past" | "next" | "later" }>
}

/** The season as of `now`, or null once the next season has started (the calendar is then out of date). */
export function mflSeasonNow(now: number = Date.now()): MflSeasonNow | null {
  const today = pacificDate(now)
  const last = MFL_SEASON.dates[MFL_SEASON.dates.length - 1]
  if (today >= last.date) return null
  const dates: readonly MflSeasonDate[] = MFL_SEASON.dates
  const nextIdx = dates.findIndex((d) => d.date > today)
  return {
    season: MFL_SEASON.season,
    source: MFL_SEASON.source,
    dates: dates.map(({ labelPast, ...d }, i) =>
      d.date <= today ? { ...d, label: labelPast ?? d.label, state: "past" } : { ...d, state: i === nextIdx ? "next" : "later" }),
  }
}

/** The day MFL opened Season 19's transfer window and registration (@playMFL, 2026-12-06). */
export const MFL_WINDOW_OPENED = "2026-12-08"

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

/** A turn the database detected is a new one only when it is well past the last recorded turn (seasons run about six weeks). */
const SAME_TURN_MS = 14 * 86_400_000

/** Every turn known: the recorded ones, plus `detected` (get_mfl_last_age_turn) when it is a later turn. */
export function knownTurnTimes(detected: string | null): number[] {
  const times = MFL_SEASON_TURNS.map((t) => Date.parse(t.before))
  const d = detected ? Date.parse(detected) : NaN
  if (Number.isFinite(d) && d - Math.max(...times) > SAME_TURN_MS) times.push(d)
  return times.sort((a, b) => a - b)
}

/** The latest season turn known, ISO. */
export function lastSeasonTurn(detected: string | null): string {
  return new Date(Math.max(...knownTurnTimes(detected))).toISOString()
}

export interface AgeNow {
  /** The Player's age now: the age read plus a year for every season turn since. Null when that cannot be said. */
  age: number | null
  readAge: number
  readAt: string
  turnsSince: number
  /** The turn the read came before, when there is one. */
  turnAt: string | null
}

/**
 * What an age read at `readAt` says about today. `age` is null when MFL's calendar says a season has
 * turned since the read but RPC has not seen that turn yet: the page then gives the age as read, with its date.
 */
export function ageNow(readAge: number, readAt: string, detected: string | null, now: number = Date.now()): AgeNow {
  const read = Date.parse(readAt)
  const passed = knownTurnTimes(detected).filter((t) => t > read && t <= now)
  const scheduled = MFL_SEASON.dates[MFL_SEASON.dates.length - 1].date
  const seen = knownTurnTimes(detected).some((t) => pacificDate(t) >= seasonDayBefore(scheduled))
  const unseen = !seen && pacificDate(now) >= scheduled && pacificDate(read) <= scheduled
  return {
    age: unseen ? null : readAge + passed.length,
    readAge,
    readAt,
    turnsSince: passed.length,
    turnAt: passed.length ? new Date(passed[passed.length - 1]).toISOString() : null,
  }
}

/** Two days before a calendar date: MFL's rollover ran before the season's published start (12-08 for a 12-16 Matchday 1). */
function seasonDayBefore(date: string): string {
  return new Date(Date.parse(`${date}T12:00:00Z`) - 2 * 86_400_000).toISOString().slice(0, 10)
}
