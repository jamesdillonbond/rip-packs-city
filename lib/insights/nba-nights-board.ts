// lib/insights/nba-nights-board.ts
//
// Shared read for the public /insights/big-nights board (page + /api/public route + concierge).
//
// Big Nights: every NBA player's line from a game night (box score) beside his Top Shot market — how many Moments
// (editions) he has, the cheapest live ask, and how many of his Moments sold in the 7 days before tip-off vs the
// 24 hours after. Written hourly by public.refresh_topshot_nba_nights (migration 20261212154254) from the ESPN box
// scores RPC already ingests for Fast Break; the player join is the Fast Break one (normalized name or alias).
//
// What is published: box-score facts, counts, asks. NOT published: projections (licence) and FMV confidence (rule).
// Three states per row, never two: a player with no Top Shot Moment has `editions = 0` and NULL sales counts (not a
// measured zero); a player with Moments but no live ask has `floor_ask = null` ("—", never $0); the 24-hour window is
// still open until `after_complete`, and every surface says "so far" until it closes.

import { slugifyPlayerName } from "@/lib/entity-labels"

export const NIGHT_SORTS = ["fantasy", "pts", "lift", "floor"] as const
export type NightSort = (typeof NIGHT_SORTS)[number]
export function parseNightSort(raw: string | null | undefined): NightSort {
  const v = String(raw ?? "").trim().toLowerCase()
  return (NIGHT_SORTS as readonly string[]).includes(v) ? (v as NightSort) : "fantasy"
}

export type NightRow = {
  game_date: string
  nba_player_id: string
  player_name: string
  /** The player's name as Top Shot spells it (most common across his editions); null when he has no Moment. */
  topshot_name: string | null
  team_abbr: string | null
  opp_abbr: string | null
  is_home: boolean | null
  team_score: number | null
  opp_score: number | null
  game_final: boolean
  tipoff_at: string | null
  starter: boolean | null
  minutes: number | null
  pts: number | null
  reb: number | null
  ast: number | null
  stl: number | null
  blk: number | null
  fg3m: number | null
  /** DraftKings-scoring fantasy points computed from the box score (a fact of the line, not a projection). */
  fp_dk: number | null
  editions: number
  listed_editions: number
  floor_ask: number | null
  floor_external_id: string | null
  sales_before_7d: number | null
  sales_after_24h: number | null
  after_complete: boolean
  computed_at: string | null
}

export type NightDate = {
  game_date: string
  players: number
  games: number
  all_final: boolean
  after_complete: boolean
  computed_at: string | null
}

function num(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}
function str(v: unknown): string | null {
  return typeof v === "string" && v !== "" ? v : null
}

/** A row missing its date, player id or name is unrenderable and dropped (never shown as a blank player). */
export function normalizeNightRow(raw: Record<string, unknown>): NightRow | null {
  const date = str(raw.game_date)
  const id = str(raw.nba_player_id)
  const name = str(raw.player_name)
  if (!date || !id || !name) return null
  const editions = num(raw.editions) ?? 0
  const floor = num(raw.floor_ask)
  return {
    game_date: date,
    nba_player_id: id,
    player_name: name,
    topshot_name: str(raw.topshot_name),
    team_abbr: str(raw.team_abbr),
    opp_abbr: str(raw.opp_abbr),
    is_home: typeof raw.is_home === "boolean" ? raw.is_home : null,
    team_score: num(raw.team_score),
    opp_score: num(raw.opp_score),
    game_final: raw.game_final === true,
    tipoff_at: str(raw.tipoff_at),
    starter: typeof raw.starter === "boolean" ? raw.starter : null,
    minutes: num(raw.minutes),
    pts: num(raw.pts),
    reb: num(raw.reb),
    ast: num(raw.ast),
    stl: num(raw.stl),
    blk: num(raw.blk),
    fg3m: num(raw.fg3m),
    fp_dk: num(raw.fp_dk),
    editions,
    listed_editions: num(raw.listed_editions) ?? 0,
    floor_ask: floor != null && floor > 0 ? floor : null,
    floor_external_id: floor != null && floor > 0 ? str(raw.floor_external_id) : null,
    // no Moment = nothing to count: null, never a measured 0
    sales_before_7d: editions > 0 ? num(raw.sales_before_7d) : null,
    sales_after_24h: editions > 0 ? num(raw.sales_after_24h) : null,
    after_complete: raw.after_complete === true,
    computed_at: str(raw.computed_at),
  }
}

export function normalizeNightDate(raw: Record<string, unknown>): NightDate | null {
  const d = str(raw.game_date)
  if (!d) return null
  return {
    game_date: d,
    players: num(raw.players) ?? 0,
    games: num(raw.games) ?? 0,
    all_final: raw.all_final === true,
    after_complete: raw.after_complete === true,
    computed_at: str(raw.computed_at),
  }
}

/**
 * Demand lift: sales in the 24 hours after tip-off ÷ the average day in the 7 days before. null when there is no
 * baseline (no sale in the 7 days before) or no Moment — a lift from zero is not a number, and the board says "new
 * demand" instead of inventing one.
 */
export function demandLift(r: Pick<NightRow, "sales_before_7d" | "sales_after_24h">): number | null {
  if (r.sales_before_7d == null || r.sales_after_24h == null) return null
  if (r.sales_before_7d <= 0) return null
  return Math.round((r.sales_after_24h / (r.sales_before_7d / 7)) * 10) / 10
}

/** Client-side ordering of one night (≤ a few hundred rows). Unique tiebreak on the player id. */
export function sortNight(rows: NightRow[], sort: NightSort): NightRow[] {
  const key = (r: NightRow): number | null => {
    switch (sort) {
      case "pts":
        return r.pts
      case "lift":
        return demandLift(r)
      case "floor":
        return r.floor_ask == null ? null : -r.floor_ask // cheapest first
      default:
        return r.fp_dk
    }
  }
  return [...rows].sort((a, b) => {
    const ka = key(a)
    const kb = key(b)
    if (ka == null && kb == null) return a.nba_player_id.localeCompare(b.nba_player_id)
    if (ka == null) return 1
    if (kb == null) return -1
    if (kb !== ka) return kb - ka
    return a.nba_player_id.localeCompare(b.nba_player_id)
  })
}

/** "YYYY-MM-DD" only; anything else is no date (the board then shows the latest night). */
export function parseNightDate(raw: string | null | undefined): string | null {
  const v = String(raw ?? "").trim()
  return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null
}

const COLS = [
  "game_date", "nba_player_id", "player_name", "topshot_name", "team_abbr", "opp_abbr", "is_home",
  "team_score", "opp_score", "game_final", "tipoff_at", "starter", "minutes",
  "pts", "reb", "ast", "stl", "blk", "fg3m", "fp_dk",
  "editions", "listed_editions", "floor_ask", "floor_external_id",
  "sales_before_7d", "sales_after_24h", "after_complete", "computed_at",
].join(",")

type Res = PromiseLike<{ data: Array<Record<string, unknown>> | null; error: { message?: string } | null }>
type NightQuery = {
  select: (cols: string) => NightQuery
  eq: (col: string, value: string) => NightQuery
  order: (col: string, opts: { ascending: boolean; nullsFirst?: boolean }) => NightQuery
  limit: (n: number) => Res
}
export type NightBoardClient = { from: (t: string) => NightQuery }

/** Every night held (newest first). A failed read is data null, never an empty list. */
export async function fetchNightDates(
  db: NightBoardClient,
): Promise<{ data: NightDate[] | null; error: { message?: string } | null }> {
  const { data, error } = await db
    .from("v_insights_topshot_nba_night_dates")
    .select("game_date,players,games,all_final,after_complete,computed_at")
    .order("game_date", { ascending: false })
    .limit(60)
  if (error || !data) return { data: null, error: error ?? { message: "no data" } }
  return { data: data.map(normalizeNightDate).filter((d): d is NightDate => d !== null), error: null }
}

/** One night's players, best fantasy line first. A failed read is data null, never an empty night. */
export async function fetchNight(
  db: NightBoardClient,
  date: string,
): Promise<{ data: NightRow[] | null; error: { message?: string } | null }> {
  const { data, error } = await db
    .from("v_insights_topshot_nba_nights")
    .select(COLS)
    .eq("game_date", date)
    .order("fp_dk", { ascending: false, nullsFirst: false })
    .order("nba_player_id", { ascending: true })
    .limit(1000)
  if (error || !data) return { data: null, error: error ?? { message: "no data" } }
  return { data: data.map(normalizeNightRow).filter((r): r is NightRow => r !== null), error: null }
}

export type BigNights = { date: string | null; dates: NightDate[]; rows: NightRow[]; notHeld: boolean }

/**
 * The page/route read: the requested night (or, with no date asked for, the latest held), with the date list.
 * `date` is null only when the table holds no night at all (a genuinely empty board, distinct from a failed read).
 * A date that was ASKED FOR but is not held answers `notHeld: true` with no rows — never another night's players
 * under the asked-for date (CLAUDE.md: a fallback must not swap the SUBJECT).
 */
export async function fetchBigNights(
  db: NightBoardClient,
  requested: string | null,
): Promise<{ data: BigNights | null; error: { message?: string } | null }> {
  const d = await fetchNightDates(db)
  if (!d.data) return { data: null, error: d.error }
  if (requested && !d.data.some((x) => x.game_date === requested)) {
    return { data: { date: requested, dates: d.data, rows: [], notHeld: true }, error: null }
  }
  const date = requested ?? d.data[0]?.game_date ?? null
  if (!date) return { data: { date: null, dates: [], rows: [], notHeld: false }, error: null }
  const n = await fetchNight(db, date)
  if (!n.data) return { data: null, error: n.error }
  return { data: { date, dates: d.data, rows: n.data, notHeld: false }, error: null }
}

/** The player's Top Shot page, by the name Top Shot uses; null when he has no Moment (no page to link). */
export function nightPlayerHref(r: Pick<NightRow, "topshot_name">): string | null {
  return r.topshot_name ? `/nba-top-shot/player/${encodeURIComponent(slugifyPlayerName(r.topshot_name))}` : null
}

export function nightEditionHref(externalId: string): string {
  return `/nba-top-shot/edition/${encodeURIComponent(externalId)}`
}
