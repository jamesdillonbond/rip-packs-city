// lib/fast-break/track-record.ts
//
// Fast Break track record (2026-11-28): score the lineup the model would have played from the
// whole slate against what actually happened. The prediction is stored BEFORE first tipoff by
// /api/cron/fast-break-predictions (the projection blend folds every finished game into the
// season line, so a "prediction" written afterwards would already know the answer); this file
// is the pure scoring half, so it can be tested without a database.
//
// Rules applied, matching Top Shot's 2026-27 regular season as documented in
// docs/features/fast-break.md:
//   * the Captain's stats count DEFAULT_CAPTAIN_MULTIPLIER (1.5×);
//   * the bench player replaces a starter who does not play. Top Shot does not say whether a
//     benched-in player inherits the Captain bonus, so a sub always counts 1× (the cautious read);
//   * a target is cleared when the lineup's total is at or above it.
// Three states, never two: `pending` until every game a pick played in is final AND has box-score
// rows. A final game with box rows but no row for a pick means he did not play.

import { DEFAULT_CAPTAIN_MULTIPLIER, lineupOutlook, STAT_LABELS, type StatKey, type Targets } from "./threshold-optimizer"

/** Projection column for each target stat (nba_player_projections). */
export const PROJ_COLUMN: Record<StatKey, string> = {
  pts: "proj_points", reb: "proj_rebounds", ast: "proj_assists", stl: "proj_steals",
  blk: "proj_blocks", tov: "proj_turnovers", fg3m: "proj_threes", fg3a: "proj_three_attempts",
  fgm: "proj_fgm", fga: "proj_fga", ftm: "proj_ftm", fta: "proj_fta",
}

export type PredictedPick = {
  id: string
  name: string | null
  team: string | null
  gameId: string
  captain: boolean
  bench: boolean
}

export type BoxLine = { didPlay: boolean } & Partial<Record<StatKey, number | null>>

export type GameState = { final: boolean; hasBoxRows: boolean }

export type ScoreResult =
  | { state: "pending"; reason: "game_not_final" | "box_score_missing" }
  | {
      state: "scored"
      cleared: boolean
      totals: Partial<Record<StatKey, number>>
      used: string[]
      benchUsed: boolean
    }

export function scorePrediction(
  picks: PredictedPick[],
  targets: Targets,
  box: Map<string, BoxLine>,
  games: Map<string, GameState>,
  captainMultiplier = DEFAULT_CAPTAIN_MULTIPLIER,
): ScoreResult {
  for (const p of picks) {
    const g = games.get(p.gameId)
    if (!g || !g.final) return { state: "pending", reason: "game_not_final" }
    if (!g.hasBoxRows) return { state: "pending", reason: "box_score_missing" }
  }
  const played = (p: PredictedPick) => box.get(p.id)?.didPlay === true
  const starters = picks.filter(p => !p.bench)
  const bench = picks.find(p => p.bench) ?? null

  const lineup: Array<{ pick: PredictedPick; weight: number }> = []
  let benchUsed = false
  for (const s of starters) {
    if (played(s)) {
      lineup.push({ pick: s, weight: s.captain ? captainMultiplier : 1 })
    } else if (bench && !benchUsed && played(bench)) {
      lineup.push({ pick: bench, weight: 1 })
      benchUsed = true
    }
  }

  const totals: Partial<Record<StatKey, number>> = {}
  let cleared = true
  for (const stat of Object.keys(targets) as StatKey[]) {
    const target = Number(targets[stat])
    let sum = 0
    for (const { pick, weight } of lineup) sum += weight * Number(box.get(pick.id)?.[stat] ?? 0)
    totals[stat] = Math.round(sum * 10) / 10
    if (sum < target) cleared = false
  }
  return { state: "scored", cleared, totals, used: lineup.map(l => l.pick.id), benchUsed }
}

// A LIVE chip is a night already PLAYED that Top Shot has not scored yet — 12-07 Classic and Pro
// showed Dec 4, 5 and 6 as "LIVE" with every Standings score "—" three days on. Counting it as
// "to play" told the collector he still had nights to field that were already locked.
export type RunRecord = { won: number; lost: number; missed: number; toPlay: number; awaitingScore: number }

/**
 * The collector's own run so far, from the Top Shot date chips synced into fast_break_user_nights.
 * Top Shot ranks a run on nights WON (the top 50 qualify for the Finals). Null when nothing synced.
 */
export function summarizeRunRecord(rows: Array<{ status: string }>, runNights?: number): RunRecord | null {
  if (rows.length === 0) return null
  // A record missing nights is not the record: 5 of 13 nights lost to a flaky read would publish
  // "won 5 of 6" for a collector who had won 9 of 11.
  if (runNights != null && rows.length < runNights) return null
  const n = (s: string[]) => rows.filter(r => s.includes(r.status)).length
  return { won: n(["won"]), lost: n(["lost"]), missed: n(["missed", "no_entry"]), toPlay: n(["open", "upcoming"]), awaitingScore: n(["live"]) }
}

export type TrackRecord = { scored: number; cleared: number; avgPredicted: number | null; pending: number }

/** Summarise prediction rows; avgPredicted is over the SCORED nights only, so the two compare. */
export function summarizeTrackRecord(rows: Array<{ predicted_p: number | string; cleared: boolean | null }>): TrackRecord {
  const scored = rows.filter(r => r.cleared !== null)
  return {
    scored: scored.length,
    cleared: scored.filter(r => r.cleared === true).length,
    avgPredicted: scored.length ? scored.reduce((a, r) => a + Number(r.predicted_p), 0) / scored.length : null,
    pending: rows.length - scored.length,
  }
}

// ── The collector's own finished nights (2026-11-29) ─────────────────────────────────────────
// Scored against RPC's PRE-TIP projection (fast_break_projection_snapshots) for the five who
// actually counted. Top Shot lists the counted five first (a sub carries "Came in for <starter>")
// and an unused bench player under BENCH, so `bench: false` = counted.


export type UserResultPlayer = {
  name: string
  bench: boolean
  sub_for: string | null
  not_needed: boolean
  nba_player_id: string | null
}

export type UserResult = {
  date: string
  status: "won" | "lost"
  rank: number | null
  totals: Record<string, number>
  players: UserResultPlayer[]
}

export type ScoredUserNight = {
  date: string
  status: "won" | "lost"
  rank: number | null
  targets: Array<{ stat: StatKey; label: string; target: number; actual: number | null; projected: number | null }>
  /** P(every target) RPC gave the five who counted, before tip-off; null when a projection is missing. */
  probability: number | null
  counted: string[]
  subIn: { name: string; for: string } | null
  /** Players who counted but had no pre-tip snapshot (projection left out rather than guessed). */
  missingProjection: string[]
  /** Fewer than five counted players were read: totals stand, RPC's number is left out. */
  incomplete: boolean
}

const LABEL_TO_STAT = new Map(Object.entries(STAT_LABELS).map(([k, v]) => [v, k as StatKey]))

export function scoreUserNight(
  r: UserResult,
  targets: Targets,
  snapshots: Map<string, Partial<Record<StatKey, number>>>,
): ScoredUserNight {
  const counted = r.players.filter(p => !p.bench)
  const missing = counted.filter(p => !p.nba_player_id || !snapshots.has(p.nba_player_id)).map(p => p.name)
  // A partial read (e.g. one player of five) must not be scored as the lineup.
  const incomplete = counted.length < 5
  const actualByStat = new Map<StatKey, number>()
  for (const [label, v] of Object.entries(r.totals)) {
    const k = LABEL_TO_STAT.get(label)
    if (k) actualByStat.set(k, Number(v))
  }
  const sub = counted.find(p => p.sub_for)
  const keys = (Object.keys(targets) as StatKey[]).filter(k => Number(targets[k]) > 0)
  let probability: number | null = null
  let projected = new Map<StatKey, number>()
  if (missing.length === 0 && !incomplete) {
    const players = counted.map(p => ({ nbaPlayerId: p.nba_player_id as string, proj: snapshots.get(p.nba_player_id as string) ?? {} })) as never
    const o = lineupOutlook(players, null, targets)
    probability = o.probability
    projected = new Map(o.targets.map(t => [t.stat, t.projected]))
  }
  return {
    date: r.date,
    status: r.status,
    rank: r.rank,
    targets: keys.map(k => ({
      stat: k, label: STAT_LABELS[k], target: Number(targets[k]),
      actual: actualByStat.get(k) ?? null, projected: projected.get(k) ?? null,
    })),
    probability,
    counted: counted.map(p => p.name),
    subIn: sub ? { name: sub.name, for: sub.sub_for as string } : null,
    missingProjection: missing,
    incomplete,
  }
}
