// lib/insights/nfl-weeks-board.ts
//
// Shared read for the public /insights/allday-big-weeks board (page + /api/public route + concierge).
//
// Big Weeks: every NFL player's line from a game week (box score) beside his NFL All Day market — how many Moments
// (editions) he has, the cheapest live ask, and how many of his Moments sold in the 7 days before kickoff vs the 48
// hours after. The NFL twin of Top Shot's Big Nights (lib/insights/nba-nights-board.ts). Written hourly by
// public.refresh_allday_nfl_weeks (migration 20261224155259); players are matched by ESPN id, never by name.
//
// What is published: box-score facts, counts, asks. NOT published: projections, FMV, FMV confidence.
// Three states per row, never two: a player with no All Day Moment has `editions = 0` and NULL sale counts (not a
// measured zero); a player with Moments but no live ask has `floor_ask = null` ("—", never $0); the 48-hour window is
// open until `after_complete`, and every surface says "so far" until it closes. The ask is always TODAY's, whichever
// week is open: the view joins one current market row per player.

import { slugifyPlayerName } from "@/lib/entity-labels"
import { textIncludes } from "@/lib/filter-match"

export const WEEK_SORTS = ["offense", "defense", "lift", "floor"] as const
export type WeekSort = (typeof WEEK_SORTS)[number]
export function parseWeekSort(raw: string | null | undefined): WeekSort {
  const v = String(raw ?? "").trim().toLowerCase()
  return (WEEK_SORTS as readonly string[]).includes(v) ? (v as WeekSort) : "offense"
}

export type WeekRow = {
  week_start: string
  espn_id: string
  game_date: string | null
  kickoff_at: string | null
  /** The league's spelling (from the box score's player record). */
  player_name: string
  /** The name his All Day pages use; null when he has no Moment. */
  allday_name: string | null
  position: string | null
  team_abbr: string | null
  opp_abbr: string | null
  is_home: boolean | null
  pass_yds: number | null
  pass_td: number | null
  pass_int: number | null
  rush_yds: number | null
  rush_td: number | null
  receptions: number | null
  rec_yds: number | null
  rec_td: number | null
  return_td: number | null
  tackles: number | null
  sacks: number | null
  tfl: number | null
  pass_def: number | null
  def_int: number | null
  def_td: number | null
  fg_made: number | null
  fg_att: number | null
  /** Half-PPR fantasy points of the offensive line (a fact of the line, not a projection). */
  fp_half_ppr: number | null
  /** Sacks + interceptions + defensive touchdowns. */
  def_big_plays: number
  editions: number
  listed_editions: number
  floor_ask: number | null
  floor_external_id: string | null
  market_at: string | null
  sales_before_7d: number | null
  sales_after_48h: number | null
  after_complete: boolean
}

export type WeekDate = {
  week_start: string
  season: number | null
  season_type: number | null
  first_game: string | null
  last_game: string | null
  players: number
  games: number
  after_complete: boolean
}

function num(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}
function str(v: unknown): string | null {
  return typeof v === "string" && v !== "" ? v : null
}

const LINE_KEYS = [
  "pass_yds", "pass_td", "pass_int", "rush_yds", "rush_td", "receptions", "rec_yds", "rec_td", "return_td",
  "tackles", "sacks", "tfl", "pass_def", "def_int", "def_td", "fg_made", "fg_att",
] as const

/** A row missing its week, player id or name is unrenderable and dropped (never shown as a blank player). */
export function normalizeWeekRow(raw: Record<string, unknown>): WeekRow | null {
  const week = str(raw.week_start)
  const id = str(raw.espn_id)
  const name = str(raw.player_name)
  if (!week || !id || !name) return null
  const editions = num(raw.editions) ?? 0
  const floor = num(raw.floor_ask)
  const line = Object.fromEntries(LINE_KEYS.map((k) => [k, num(raw[k])])) as Record<(typeof LINE_KEYS)[number], number | null>
  return {
    week_start: week,
    espn_id: id,
    game_date: str(raw.game_date),
    kickoff_at: str(raw.kickoff_at),
    player_name: name,
    allday_name: editions > 0 ? str(raw.allday_name) : null,
    position: str(raw.position),
    team_abbr: str(raw.team_abbr),
    opp_abbr: str(raw.opp_abbr),
    is_home: typeof raw.is_home === "boolean" ? raw.is_home : null,
    ...line,
    fp_half_ppr: num(raw.fp_half_ppr),
    def_big_plays: num(raw.def_big_plays) ?? 0,
    editions,
    listed_editions: num(raw.listed_editions) ?? 0,
    floor_ask: floor != null && floor > 0 ? floor : null,
    floor_external_id: floor != null && floor > 0 ? str(raw.floor_external_id) : null,
    market_at: str(raw.market_at),
    // no Moment = nothing to count: null, never a measured 0
    sales_before_7d: editions > 0 ? num(raw.sales_before_7d) : null,
    sales_after_48h: editions > 0 ? num(raw.sales_after_48h) : null,
    after_complete: raw.after_complete === true,
  }
}

export function normalizeWeekDate(raw: Record<string, unknown>): WeekDate | null {
  const d = str(raw.week_start)
  if (!d) return null
  return {
    week_start: d,
    season: num(raw.season),
    season_type: num(raw.season_type),
    first_game: str(raw.first_game),
    last_game: str(raw.last_game),
    players: num(raw.players) ?? 0,
    games: num(raw.games) ?? 0,
    after_complete: raw.after_complete === true,
  }
}

const DAY = 86_400_000
function utc(d: string): number {
  const [y, m, day] = d.split("-").map(Number)
  return Date.UTC(y, m - 1, day)
}

const PLAYOFF_ROUNDS: Record<number, string> = { 19: "Wild Card", 20: "Divisional", 21: "Conference Championships", 23: "Super Bowl" }

/**
 * "Week 15" / "Wild Card" from the week's Tuesday. The NFL opens the week after Labor Day (the first Monday of
 * September), so week 1 is the Tuesday right after it. Anything outside that calendar (an unknown season, a week
 * number past the schedule) is null and the caller shows the dates alone — never a guessed week.
 */
export function nflWeekName(w: Pick<WeekDate, "week_start" | "season" | "season_type">): string | null {
  if (w.season == null) return null
  const sep1 = new Date(Date.UTC(w.season, 8, 1))
  const laborDay = 1 + ((8 - sep1.getUTCDay()) % 7)
  const weekOne = Date.UTC(w.season, 8, laborDay + 1)
  const n = (utc(w.week_start) - weekOne) / (7 * DAY) + 1
  if (!Number.isInteger(n) || n < 1) return null
  if (w.season_type === 3) return PLAYOFF_ROUNDS[n] ?? null
  return w.season_type === 2 && n <= 18 ? `Week ${n}` : null
}

/** "Dec 17–21" / "Nov 30–Dec 2" from the week's first and last game days (calendar dates, no time-zone shift). */
export function weekSpan(w: Pick<WeekDate, "first_game" | "last_game" | "week_start">): string {
  const a = new Date(utc(w.first_game ?? w.week_start))
  const b = new Date(utc(w.last_game ?? w.first_game ?? w.week_start))
  const md = (d: Date) => d.toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric" })
  if (a.getTime() === b.getTime()) return md(a)
  return a.getUTCMonth() === b.getUTCMonth() ? `${md(a)}–${b.getUTCDate()}` : `${md(a)}–${md(b)}`
}

/**
 * How many games are in, while the week (Tuesday to Monday) is still being played; null once it is over. The Monday game
 * ends after midnight Eastern, so the week closes Tuesday morning. The Super Bowl is one game: never "so far".
 */
export function weekGamesSoFar(w: WeekDate, now: number): number | null {
  if (nflWeekName(w) === "Super Bowl") return null
  return now < utc(w.week_start) + 7 * DAY + DAY / 2 ? w.games : null
}

/**
 * The fewest sales in the week before that make a multiple worth printing. All Day is thin: on 12-24 the top line of the
 * board read "7×" for a player whose Moments went from one sale to two.
 */
export const MIN_BASELINE_SALES = 5

/**
 * Demand lift: sales in the 48 hours after kickoff ÷ two average days of the 7 before. null with no Moment, or with fewer
 * than MIN_BASELINE_SALES sales before — the counts are still shown, the multiple is not.
 */
export function weekDemandLift(r: Pick<WeekRow, "sales_before_7d" | "sales_after_48h">): number | null {
  if (r.sales_before_7d == null || r.sales_after_48h == null) return null
  if (r.sales_before_7d < MIN_BASELINE_SALES) return null
  return Math.round((r.sales_after_48h / ((r.sales_before_7d / 7) * 2)) * 10) / 10
}

/**
 * The whole week's market, so one player's multiple has something to be read against: sales after kickoff vs what two
 * average days before would have been, over every player who played and has Moments.
 */
export function weekMarketTotals(rows: WeekRow[]): { before7d: number; after48h: number; lift: number | null; open: boolean } {
  let before = 0
  let after = 0
  for (const r of rows) {
    before += r.sales_before_7d ?? 0
    after += r.sales_after_48h ?? 0
  }
  return {
    before7d: before,
    after48h: after,
    lift: weekDemandLift({ sales_before_7d: before, sales_after_48h: after }),
    open: rows.some((r) => !r.after_complete),
  }
}

/** The box-score line as text, only the parts he recorded. "" when he played without a counted stat. */
export function weekLine(r: WeekRow): string {
  const p: string[] = []
  const n = (v: number | null) => v ?? 0
  const pl = (v: number, one: string, many = `${one}s`) => `${v} ${v === 1 ? one : many}`
  if (r.pass_yds != null) p.push(`${r.pass_yds} pass yds${n(r.pass_td) ? `, ${r.pass_td} TD` : ""}${n(r.pass_int) ? `, ${r.pass_int} INT` : ""}`)
  if (n(r.rush_yds) !== 0 || n(r.rush_td) > 0) p.push(`${n(r.rush_yds)} rush yds${n(r.rush_td) ? `, ${r.rush_td} TD` : ""}`)
  if (n(r.receptions) > 0) p.push(`${r.receptions} rec, ${n(r.rec_yds)} yds${n(r.rec_td) ? `, ${r.rec_td} TD` : ""}`)
  if (n(r.return_td) > 0) p.push(`${r.return_td} return TD`)
  if (n(r.sacks) > 0) p.push(pl(n(r.sacks), "sack"))
  if (n(r.def_int) > 0) p.push(`${r.def_int} INT`)
  if (n(r.def_td) > 0) p.push(`${r.def_td} defensive TD`)
  if (n(r.tackles) > 0 && r.pass_yds == null) p.push(pl(n(r.tackles), "tackle"))
  if (n(r.pass_def) > 0 && n(r.def_int) === 0) p.push(pl(n(r.pass_def), "pass defended", "passes defended"))
  if (n(r.fg_att) > 0) p.push(`${n(r.fg_made)}/${r.fg_att} FG`)
  return p.join(" · ")
}

/** Client-side ordering of one week. Rows without the key go last; unique tiebreak on the player id. */
export function sortWeek(rows: WeekRow[], sort: WeekSort): WeekRow[] {
  const keys = (r: WeekRow): Array<number | null> => {
    switch (sort) {
      case "defense":
        return r.def_big_plays > 0 || (r.tackles ?? 0) > 0 ? [r.def_big_plays, r.tackles ?? 0, r.pass_def ?? 0] : [null]
      case "lift":
        // ties on the multiple (many players sell 1–3 copies) break on how many actually sold
        return [weekDemandLift(r), r.sales_after_48h]
      case "floor":
        return [r.floor_ask == null ? null : -r.floor_ask] // cheapest first
      default:
        return [r.fp_half_ppr]
    }
  }
  return [...rows].sort((a, b) => {
    const ka = keys(a)
    const kb = keys(b)
    for (let i = 0; i < Math.max(ka.length, kb.length); i++) {
      const x = ka[i] ?? null
      const y = kb[i] ?? null
      if (x == null && y == null) continue
      if (x == null) return 1
      if (y == null) return -1
      if (x !== y) return y - x
    }
    return a.espn_id.localeCompare(b.espn_id)
  })
}

/**
 * The search box: a player's name (either spelling, accent-blind) or an exact team abbreviation ("KC"). The box scores
 * spell Washington WSH; the rest of RPC and most people write WAS, so both find it.
 */
export function matchesWeekQuery(r: Pick<WeekRow, "player_name" | "allday_name" | "team_abbr">, q: string): boolean {
  const t = q.trim()
  if (!t) return true
  const abbr = t.toLowerCase() === "was" ? "wsh" : t.toLowerCase()
  if (r.team_abbr && t.length <= 3 && r.team_abbr.toLowerCase() === abbr) return true
  return textIncludes(r.player_name, t) || textIncludes(r.allday_name ?? "", t)
}

/** "YYYY-MM-DD" only; anything else is no date (the board then shows the latest week). */
export function parseWeekDate(raw: string | null | undefined): string | null {
  const v = String(raw ?? "").trim()
  return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null
}

/** Any day of a game week names that week: its Tuesday (weeks run Tuesday–Monday). */
export function weekStartOf(date: string): string {
  const t = utc(date)
  const back = (new Date(t).getUTCDay() + 5) % 7
  return new Date(t - back * DAY).toISOString().slice(0, 10)
}

const COLS = [
  "week_start", "espn_id", "game_date", "kickoff_at", "player_name", "allday_name", "position",
  "team_abbr", "opp_abbr", "is_home", ...LINE_KEYS, "fp_half_ppr", "def_big_plays",
  "editions", "listed_editions", "floor_ask", "floor_external_id", "market_at",
  "sales_before_7d", "sales_after_48h", "after_complete",
].join(",")

type Res = PromiseLike<{ data: Array<Record<string, unknown>> | null; error: { message?: string } | null }>
type WeekQuery = {
  select: (cols: string) => WeekQuery
  eq: (col: string, value: string) => WeekQuery
  gt: (col: string, value: number) => WeekQuery
  order: (col: string, opts: { ascending: boolean; nullsFirst?: boolean }) => WeekQuery
  limit: (n: number) => Res
  range: (from: number, to: number) => Res
}
export type WeekBoardClient = { from: (t: string) => WeekQuery }

/** Every week held (newest first). A failed read is data null, never an empty list. */
export async function fetchWeekDates(
  db: WeekBoardClient,
): Promise<{ data: WeekDate[] | null; error: { message?: string } | null }> {
  const { data, error } = await db
    .from("v_insights_allday_nfl_week_dates")
    .select("week_start,season,season_type,first_game,last_game,players,games,after_complete")
    .order("week_start", { ascending: false })
    .limit(60)
  if (error || !data) return { data: null, error: error ?? { message: "no data" } }
  return { data: data.map(normalizeWeekDate).filter((d): d is WeekDate => d !== null), error: null }
}

const PAGE = 1000
const MAX_PAGES = 3

/**
 * One week's players. A full NFL week is ~1,050 lines, past PostgREST's 1,000-row clamp, so the read is paged on the
 * unique player id. A failed page fails the week — a partial week would read as "he did not play".
 */
export async function fetchWeek(
  db: WeekBoardClient,
  weekStart: string,
): Promise<{ data: WeekRow[] | null; error: { message?: string } | null }> {
  const out: WeekRow[] = []
  for (let page = 0; page < MAX_PAGES; page++) {
    const { data, error } = await db
      .from("v_insights_allday_nfl_weeks")
      .select(COLS)
      .eq("week_start", weekStart)
      .order("espn_id", { ascending: true })
      .range(page * PAGE, (page + 1) * PAGE - 1)
    if (error || !data) return { data: null, error: error ?? { message: "no data" } }
    for (const raw of data) {
      const r = normalizeWeekRow(raw)
      if (r) out.push(r)
    }
    if (data.length < PAGE) return { data: out, error: null }
  }
  return { data: null, error: { message: `week ${weekStart} is larger than ${MAX_PAGES * PAGE} rows` } }
}

export type BigWeeks = { week: string | null; weeks: WeekDate[]; rows: WeekRow[]; notHeld: boolean }

/**
 * The page/route read: the requested week (any day in it), or, with no date asked for, the latest held. `week` is null
 * only when the table holds no week at all (genuinely empty, distinct from a failed read). A week ASKED FOR but not
 * held answers `notHeld: true` with no rows — never another week's players under the asked-for date.
 */
export async function fetchBigWeeks(
  db: WeekBoardClient,
  requested: string | null,
): Promise<{ data: BigWeeks | null; error: { message?: string } | null }> {
  const d = await fetchWeekDates(db)
  if (!d.data) return { data: null, error: d.error }
  const asked = requested ? weekStartOf(requested) : null
  if (asked && !d.data.some((x) => x.week_start === asked)) {
    return { data: { week: asked, weeks: d.data, rows: [], notHeld: true }, error: null }
  }
  const week = asked ?? d.data[0]?.week_start ?? null
  if (!week) return { data: { week: null, weeks: [], rows: [], notHeld: false }, error: null }
  const n = await fetchWeek(db, week)
  if (!n.data) return { data: null, error: n.error }
  return { data: { week, weeks: d.data, rows: n.data, notHeld: false }, error: null }
}

/** How long after its last game a week is still "the last game week" on the overview (the Super Bowl bye is two weeks). */
export const TOP_LINES_MAX_AGE_DAYS = 16

/** `gamesSoFar` is set while the week is still being played: one Thursday game must not read as the week's best. */
export type WeekTopLines = { week: WeekDate; offense: WeekRow[]; defense: WeekRow[]; gamesSoFar: number | null }

/**
 * The best lines of the latest game week among players who HAVE All Day Moments, for the overview strip. data null with no
 * error = there is no recent week (the offseason, or no week held), so the strip shows nothing; a failed read is an error.
 */
export async function fetchWeekTopLines(
  db: WeekBoardClient,
  now: number = Date.now(),
  n = 3,
): Promise<{ data: WeekTopLines | null; error: { message?: string } | null }> {
  const d = await fetchWeekDates(db)
  if (!d.data) return { data: null, error: d.error }
  const week = d.data[0] ?? null
  if (!week || now - utc(week.last_game ?? week.week_start) > TOP_LINES_MAX_AGE_DAYS * DAY) return { data: null, error: null }
  const base = () => db.from("v_insights_allday_nfl_weeks").select(COLS).eq("week_start", week.week_start).gt("editions", 0)
  const [off, def] = await Promise.all([
    base().order("fp_half_ppr", { ascending: false, nullsFirst: false }).order("espn_id", { ascending: true }).limit(n),
    base()
      .order("def_big_plays", { ascending: false, nullsFirst: false })
      .order("tackles", { ascending: false, nullsFirst: false })
      .order("espn_id", { ascending: true })
      .limit(n),
  ])
  if (off.error || !off.data) return { data: null, error: off.error ?? { message: "no data" } }
  if (def.error || !def.data) return { data: null, error: def.error ?? { message: "no data" } }
  const rows = (x: Array<Record<string, unknown>>) => x.map(normalizeWeekRow).filter((r): r is WeekRow => r !== null)
  const offense = rows(off.data).filter((r) => (r.fp_half_ppr ?? 0) > 0)
  const defense = rows(def.data).filter((r) => r.def_big_plays > 0)
  return { data: offense.length + defense.length > 0 ? { week, offense, defense, gamesSoFar: weekGamesSoFar(week, now) } : null, error: null }
}

/** The player's All Day page, by the name All Day uses; null when he has no Moment (no page to link). */
export function weekPlayerHref(r: Pick<WeekRow, "allday_name">): string | null {
  return r.allday_name ? `/nfl-all-day/player/${encodeURIComponent(slugifyPlayerName(r.allday_name))}` : null
}

export function weekEditionHref(externalId: string): string {
  return `/nfl-all-day/edition/${encodeURIComponent(externalId)}`
}

/** What a wallet holds of the players on the board, keyed by ESPN id (get_allday_wallet_nfl_roster, 20261224). */
export type WeekRoster = {
  wallet: string
  /** Every All Day Moment RPC has indexed for the wallet. */
  moments: number
  /** Those whose player is known to the league feed; the rest (team Moments, unmatched players) cannot be placed. */
  player_moments: number
  players: Array<{ espn_id: string; moments: number; editions: number; fmv_usd: number | null }>
}

/** null for anything that is not the function's answer: a malformed body is a failed read, never an empty roster. */
export function parseWeekRoster(raw: unknown): WeekRoster | null {
  if (!raw || typeof raw !== "object") return null
  const o = raw as Record<string, unknown>
  const moments = num(o.moments)
  if (typeof o.wallet !== "string" || moments == null || !Array.isArray(o.players)) return null
  const players: WeekRoster["players"] = []
  for (const p of o.players as Array<Record<string, unknown>>) {
    const id = str(p?.espn_id)
    const n = num(p?.moments)
    if (!id || n == null) return null
    players.push({ espn_id: id, moments: n, editions: num(p.editions) ?? 0, fmv_usd: num(p.fmv_usd) })
  }
  return { wallet: o.wallet, moments, player_moments: num(o.player_moments) ?? 0, players }
}

/** The roster read against one week: who of his players played, and what they scored together. */
export function rosterWeek(roster: WeekRoster, rows: WeekRow[]): { players: number; played: number; fantasy: number; bigPlays: number } {
  const held = new Set(roster.players.map((p) => p.espn_id))
  let played = 0
  let fantasy = 0
  let bigPlays = 0
  for (const r of rows) {
    if (!held.has(r.espn_id)) continue
    played++
    fantasy += r.fp_half_ppr ?? 0
    bigPlays += r.def_big_plays
  }
  return { players: roster.players.length, played, fantasy: Math.round(fantasy * 10) / 10, bigPlays }
}
