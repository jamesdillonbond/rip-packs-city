// lib/insights/allday-playoff-race.ts
//
// The "Road to the Super Bowl" board (/insights/allday-playoff-race, 2026-12-24): all 32 NFL teams, who is still alive, and
// what their NFL All Day Moments are doing; plus what past playoff runs did to prices. Shared by the page, the public API
// and the concierge, so the three cannot disagree. Pure helpers + one reader per panel, no server imports.
//
// ── HONESTY ────────────────────────────────────────────────────────────────
//   · The two panels fail separately: a failed history read never blanks the teams, and neither renders as empty facts.
//   · No market row = null, never 0 sales. No listing = null, never $0.
//   · The history is what already happened to Moments that had ALREADY traded. It names no team to buy: the champion is
//     only known afterwards, and the samples are small. Every surface says so.
//   · Every "N of M seasons" sentence is counted from the rows, never written by hand.

import { isExhibitionTeamSlug } from "@/lib/team-denylist"

export type RaceStatus = "champion" | "in" | "hunt" | "out"
const STATUSES: RaceStatus[] = ["champion", "in", "hunt", "out"]

export type TeamRow = {
  season: number
  team_abbr: string
  team_name: string
  team_slug: string
  conference: "AFC" | "NFC"
  wins: number
  losses: number
  ties: number
  seed: number | null
  status: RaceStatus
  lost_round: number | null
  won_round: number | null
  next_at: string | null
  next_opp: string | null
  next_round: number | null
  editions: number | null
  listed_editions: number | null
  floor_ask: number | null
  floor_external_id: string | null
  sales_14d: number | null
  sales_prev_14d: number | null
  volume_14d: number | null
  standings_at: string | null
  market_at: string | null
}

export type RunGroup = "champion" | "runner_up" | "playoff" | "missed"
export const RUN_GROUPS: RunGroup[] = ["champion", "runner_up", "playoff", "missed"]
export type RunRow = {
  season: number
  grp: RunGroup
  teams: string[]
  super_bowl: string
  editions: number
  sales_before: number
  sales_after: number
  priced_editions: number
  price_ratio: number | null
}

function num(v: unknown): number | null {
  if (v == null || v === "") return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null)

/** null = a row that cannot be shown (no team, or a status this code does not know), never a guessed one. */
export function normalizeTeam(raw: Record<string, unknown>): TeamRow | null {
  const abbr = str(raw.team_abbr)
  const name = str(raw.team_name)
  const slug = str(raw.team_slug)
  const status = STATUSES.find((s) => s === raw.status)
  const season = num(raw.season)
  if (!abbr || !name || !slug || !status || season == null || (raw.conference !== "AFC" && raw.conference !== "NFC")) return null
  return {
    season, team_abbr: abbr, team_name: name, team_slug: slug, conference: raw.conference,
    wins: num(raw.wins) ?? 0, losses: num(raw.losses) ?? 0, ties: num(raw.ties) ?? 0, seed: num(raw.seed), status,
    lost_round: num(raw.lost_round), won_round: num(raw.won_round),
    next_at: str(raw.next_at), next_opp: str(raw.next_opp), next_round: num(raw.next_round),
    editions: num(raw.editions), listed_editions: num(raw.listed_editions),
    floor_ask: num(raw.floor_ask), floor_external_id: str(raw.floor_external_id),
    sales_14d: num(raw.sales_14d), sales_prev_14d: num(raw.sales_prev_14d), volume_14d: num(raw.volume_14d),
    standings_at: str(raw.standings_at), market_at: str(raw.market_at),
  }
}

export function normalizeRun(raw: Record<string, unknown>): RunRow | null {
  const grp = RUN_GROUPS.find((g) => g === raw.grp)
  const season = num(raw.season)
  const before = num(raw.sales_before)
  const after = num(raw.sales_after)
  const sb = str(raw.super_bowl)
  if (!grp || season == null || before == null || after == null || !sb) return null
  return {
    season, grp, teams: Array.isArray(raw.teams) ? raw.teams.map(String) : [], super_bowl: sb, editions: num(raw.editions) ?? 0,
    sales_before: before, sales_after: after, priced_editions: num(raw.priced_editions) ?? 0, price_ratio: num(raw.price_ratio),
  }
}

const ROUNDS: Record<number, string> = { 1: "Wild Card round", 2: "Divisional round", 3: "Conference Championship", 4: "Super Bowl" }
export const roundName = (n: number | null): string | null => (n == null ? null : (ROUNDS[n] ?? null))

/** "12-2", "8-5-1". */
export const recordLine = (t: Pick<TeamRow, "wins" | "losses" | "ties">): string => `${t.wins}-${t.losses}${t.ties > 0 ? `-${t.ties}` : ""}`
export const isAlive = (t: Pick<TeamRow, "status">): boolean => t.status !== "out"
/** null for a slug whose team page 404s by design (an exhibition roster); the 32 franchises always have one. */
export const teamHref = (t: Pick<TeamRow, "team_slug">): string | null => (isExhibitionTeamSlug(t.team_slug) ? null : `/nfl-all-day/team/${t.team_slug}`)

/** Where the team stands, in words a fan would use. */
export function statusLine(t: TeamRow): string {
  if (t.status === "champion") return "Won the Super Bowl"
  if (t.status === "out") return t.lost_round != null ? `Lost in the ${roundName(t.lost_round)}` : "Out of the race"
  if (t.status === "hunt") return "In the hunt"
  if (t.next_opp && t.next_round != null) {
    const day = t.next_at ? new Date(t.next_at).toLocaleDateString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" }) : null
    return `${roundName(t.next_round)} against ${t.next_opp}${day ? `, ${day}` : ""}`
  }
  if (t.won_round != null) return `Through to the ${roundName(t.won_round + 1)}`
  return "Playoff place clinched"
}

/** Fewer sales than this in the earlier fortnight make a percentage meaningless. */
export const MIN_PREV_SALES = 20

/** This fortnight's sales against the one before, as a fraction (-0.31 = 31 % fewer); null when the base is too thin. */
export function salesChange(t: Pick<TeamRow, "sales_14d" | "sales_prev_14d">): number | null {
  if (t.sales_14d == null || t.sales_prev_14d == null || t.sales_prev_14d < MIN_PREV_SALES) return null
  return t.sales_14d / t.sales_prev_14d - 1
}

/** All teams together, so one team's change can be read against the market's. */
export function marketTotals(teams: TeamRow[]): { sold: number; prev: number; change: number | null } | null {
  const known = teams.filter((t) => t.sales_14d != null && t.sales_prev_14d != null)
  if (known.length === 0) return null
  const sold = known.reduce((a, t) => a + (t.sales_14d as number), 0)
  const prev = known.reduce((a, t) => a + (t.sales_prev_14d as number), 0)
  return { sold, prev, change: salesChange({ sales_14d: sold, sales_prev_14d: prev }) }
}

/** "31% fewer" / "12% more" / "level". */
export function changeWords(c: number): string {
  const p = Math.round(Math.abs(c) * 100)
  return p === 0 ? "level" : `${p}% ${c > 0 ? "more" : "fewer"}`
}

export const RACE_SORTS = ["standings", "momentum", "sold"] as const
export type RaceSort = (typeof RACE_SORTS)[number]
export const parseRaceSort = (raw: unknown): RaceSort => RACE_SORTS.find((s) => s === raw) ?? "standings"

export function sortTeams(teams: TeamRow[], sort: RaceSort): TeamRow[] {
  const base = (a: TeamRow, b: TeamRow) =>
    a.conference.localeCompare(b.conference) || (a.seed ?? 99) - (b.seed ?? 99) || a.team_name.localeCompare(b.team_name)
  const desc = (x: number | null, y: number | null) => (x == null ? (y == null ? 0 : 1) : y == null ? -1 : y - x)
  return [...teams].sort((a, b) =>
    sort === "momentum" ? desc(salesChange(a), salesChange(b)) || base(a, b)
    : sort === "sold" ? desc(a.sales_14d, b.sales_14d) || base(a, b)
    : base(a, b),
  )
}

export type RunSeason = { season: number; super_bowl: string; groups: Partial<Record<RunGroup, RunRow>> }

/** Newest season first. A season missing a group stays, with that group absent. */
export function runSeasons(rows: RunRow[]): RunSeason[] {
  const by = new Map<number, RunSeason>()
  for (const r of rows) {
    const s = by.get(r.season) ?? { season: r.season, super_bowl: r.super_bowl, groups: {} }
    s.groups[r.grp] = r
    by.set(r.season, s)
  }
  return [...by.values()].sort((a, b) => b.season - a.season)
}

export type RunTally = { seasons: number; better: number; level: number; worse: number }

/** In how many seasons one group's median price held up better than another's; differences under 1 point are level. */
export function priceTally(seasons: RunSeason[], a: RunGroup, b: RunGroup): RunTally {
  const t: RunTally = { seasons: 0, better: 0, level: 0, worse: 0 }
  for (const s of seasons) {
    const x = s.groups[a]?.price_ratio
    const y = s.groups[b]?.price_ratio
    if (x == null || y == null) continue
    t.seasons++
    const d = Math.round(x * 100) - Math.round(y * 100)
    if (d >= 1) t.better++
    else if (d <= -1) t.worse++
    else t.level++
  }
  return t
}

/** "+14%" / "-21%" / "0%" from a ratio. */
export function ratioPct(r: number | null): string | null {
  if (r == null) return null
  const p = Math.round((r - 1) * 100)
  return `${p > 0 ? "+" : p < 0 ? "−" : ""}${Math.abs(p)}%`
}

type Res = PromiseLike<{ data: Array<Record<string, unknown>> | null; error: { message?: string } | null }>
type Q = { select: (c: string) => Q; order: (c: string, o: { ascending: boolean }) => Q; limit: (n: number) => Res }
export type RaceClient = { from: (t: string) => Q }
type Out<T> = { data: T | null; error: { message?: string } | null }

const TEAM_COLS =
  "season,team_abbr,team_name,team_slug,conference,wins,losses,ties,seed,status,lost_round,won_round,next_at,next_opp,next_round," +
  "editions,listed_editions,floor_ask,floor_external_id,sales_14d,sales_prev_14d,volume_14d,standings_at,market_at"

/** All 32 teams or an error: a short list would read as "that team is not in the league". */
export async function fetchRaceTeams(db: RaceClient): Promise<Out<TeamRow[]>> {
  const { data, error } = await db.from("v_insights_allday_playoff_race").select(TEAM_COLS).order("team_abbr", { ascending: true }).limit(40)
  if (error || !data) return { data: null, error: error ?? { message: "no data" } }
  const rows = data.map(normalizeTeam).filter((r): r is TeamRow => r !== null)
  if (rows.length !== 32) return { data: null, error: { message: `playoff race held ${rows.length} teams, not 32` } }
  return { data: rows, error: null }
}

export async function fetchPlayoffRuns(db: RaceClient): Promise<Out<RunRow[]>> {
  const { data, error } = await db
    .from("allday_playoff_runs")
    .select("season,grp,teams,super_bowl,editions,sales_before,sales_after,priced_editions,price_ratio")
    .order("season", { ascending: false })
    .limit(80)
  if (error || !data) return { data: null, error: error ?? { message: "no data" } }
  return { data: data.map(normalizeRun).filter((r): r is RunRow => r !== null), error: null }
}
