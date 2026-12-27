// lib/fan-teams/tonight-games.ts
//
// "Today's NBA games", with the signed-in collector's NBA Top Shot Moments of players on the
// teams playing (2026-12-27; the "Game Night" idea on Top Shot's builder page). Pure shaping:
// the route is app/api/profile/tonight, the card components/dashboard/TonightCard.tsx.
//
// A player counts under his CURRENT team (nba_players, the hourly ESPN lane), never the team
// printed on the Moment.

import type { SlateGame } from "@/lib/fast-break/page-data"

export interface TonightPlayer { name: string; slug: string; moments: number }
export interface TonightGame {
  gameId: string
  home: string
  away: string
  tipoffAt: string | null
  state: "upcoming" | "started" | "final"
  /** Moments held of players on either team */
  moments: number
  /** most Moments first */
  players: TonightPlayer[]
}

/**
 * unavailable: the games could not be read (never "no games").
 * no_moments: games read, but no Top Shot Moment is on record for the saved wallets. A wallet
 * saved minutes ago reads the same way, so the card never says "you own none".
 */
export type TonightResponse =
  | { state: "unavailable" }
  | { state: "no_games" }
  | { state: "no_wallet"; games: number }
  | { state: "no_moments"; games: number }
  | { state: "ok"; games: TonightGame[]; moments: number }

/**
 * The NBA day `now` belongs to, as YYYY-MM-DD in Eastern Time. The day turns at 4 AM ET, not at
 * midnight: at 9:30 PM Pacific the late games are still being played.
 */
export function slateDateET(now: Date): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" })
      .formatToParts(new Date(now.getTime() - 4 * 3_600_000))
      .map((p) => [p.type, p.value]),
  )
  return `${parts.year}-${parts.month}-${parts.day}`
}

export function gameState(g: Pick<SlateGame, "status" | "tipoffAt">, nowMs: number): TonightGame["state"] {
  if (String(g.status).toLowerCase() === "final") return "final"
  const tip = g.tipoffAt ? Date.parse(g.tipoffAt) : NaN
  return Number.isFinite(tip) && tip <= nowMs ? "started" : "upcoming"
}

/** A saved address the Moments cache can be asked about: a Flow address, lower-cased. Others drop. */
export function flowWallets(rows: unknown): string[] {
  if (!Array.isArray(rows)) return []
  const out = new Set<string>()
  for (const r of rows) {
    const a = String((r as { wallet_addr?: unknown })?.wallet_addr ?? "").trim()
    if (/^0x[0-9a-fA-F]{16}$/.test(a)) out.add(a.toLowerCase())
  }
  return [...out]
}

interface HeldPlayer { name: string; team: string; moments: number; slug: string }

/** get_tonight_players_held's payload, or null when it is not the shape we expect. */
export function parseHeld(data: unknown): { heldTotal: number; players: HeldPlayer[] } | null {
  const d = data as { held_total?: unknown; players?: unknown } | null
  if (!d || typeof d !== "object" || typeof d.held_total !== "number" || !Array.isArray(d.players)) return null
  return {
    heldTotal: d.held_total,
    players: d.players.filter(
      (p): p is HeldPlayer =>
        !!p && typeof p.name === "string" && typeof p.team === "string" && typeof p.slug === "string" && typeof p.moments === "number",
    ),
  }
}

const STATE_ORDER = { started: 0, upcoming: 1, final: 2 } as const

/** Each game with the Moments held of its two teams: games still to finish first, then by tip-off. */
export function buildTonightGames(games: SlateGame[], held: HeldPlayer[], nowMs: number): TonightGame[] {
  const tip = (g: TonightGame) => (g.tipoffAt ? Date.parse(g.tipoffAt) : Number.MAX_SAFE_INTEGER)
  return games
    .map((g): TonightGame => {
      const players = held
        .filter((p) => p.team === g.homeTeam || p.team === g.awayTeam)
        .map(({ name, slug, moments }) => ({ name, slug, moments }))
        .sort((a, b) => b.moments - a.moments || a.name.localeCompare(b.name))
      return {
        gameId: g.gameId,
        home: g.homeTeam,
        away: g.awayTeam,
        tipoffAt: g.tipoffAt,
        state: gameState(g, nowMs),
        moments: players.reduce((n, p) => n + p.moments, 0),
        players,
      }
    })
    .sort((a, b) => STATE_ORDER[a.state] - STATE_ORDER[b.state] || tip(a) - tip(b) || a.gameId.localeCompare(b.gameId))
}
