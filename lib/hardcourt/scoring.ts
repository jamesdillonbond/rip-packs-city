// lib/hardcourt/scoring.ts
//
// Hardcourt.io lineup scoring (Trevor, 2026-11-30: "look into how you can help me with my lineup
// optimization for hardcourt"). Hardcourt is daily fantasy with your own Top Shot Moments
// (docs/features/hardcourt.md). Every slot scores five layers (hardcourt.io/rules, read 11-30):
//
//   Base   PTS ×1, REB ×1.2, AST ×1.5, STL ×3, BLK ×3, TO ×−1 — the same for every Moment of a player.
//   Boost  the Moment's play type maps to a stat; the amount above the player's 10-game average in
//          that stat × PTS 0.75 / REB 1.5 / AST 2 / 3PM 2 / STL 4.5 / BLK 4.5.
//   Tier   multiplies the boost only: Common/Fandom 1, Rare 1.10, Legendary 1.25, Ultimate 1.5.
//   Serial #1 +5, serial = jersey number +3 (the +1 "perfect serial" is not modelled).
//   Depth  same player at the same tier: 100+ Common +1, 20+ Rare +2, 5+ Legendary +3, 2+ Ultimate +4.
//
// The play type → boost stat map is Hardcourt's own (its public client bundle, 11-30); a play type
// it does not list counts as Points. Hardcourt has NO limit on how often a Moment plays, so each
// night stands alone: pick each player's best Moment, then the five best expected slot scores.
//
// The boost is an expectation over tonight's stat: E[(X − avg10)+] with X ~ Normal(projection,
// k × projection × 1.3), the same dispersion RPC's Fast Break odds use.

import { STAT_DISPERSION, PROJECTION_ERROR_INFLATION, normCdf } from "@/lib/fast-break/threshold-optimizer"

export type BoostStat = "pts" | "reb" | "ast" | "fg3m" | "stl" | "blk"
export type HcTier = "COMMON" | "FANDOM" | "RARE" | "LEGENDARY" | "ULTIMATE"

export const BASE_WEIGHTS = { pts: 1, reb: 1.2, ast: 1.5, stl: 3, blk: 3, tov: -1 } as const
export const BOOST_RATE: Record<BoostStat, number> = { pts: 0.75, reb: 1.5, ast: 2, fg3m: 2, stl: 4.5, blk: 4.5 }
export const TIER_MULT: Record<HcTier, number> = { COMMON: 1, FANDOM: 1, RARE: 1.1, LEGENDARY: 1.25, ULTIMATE: 1.5 }

/** Hardcourt's play type → boost stat (anything not listed is Points). */
const PLAY_TYPE_STAT: Record<string, BoostStat> = {
  "3 Pointer": "fg3m", Assist: "ast", Handles: "ast", Steal: "stl", Block: "blk",
  Reel: "reb", Hustle: "reb", Putback: "reb", "Tip-In": "reb",
}
export function boostStatFor(playType: string | null | undefined): BoostStat {
  return (playType && PLAY_TYPE_STAT[playType]) || "pts"
}

export function depthBonus(tier: HcTier, countAtTier: number): number {
  if (tier === "COMMON") return countAtTier >= 100 ? 1 : 0
  if (tier === "RARE") return countAtTier >= 20 ? 2 : 0
  if (tier === "LEGENDARY") return countAtTier >= 5 ? 3 : 0
  if (tier === "ULTIMATE") return countAtTier >= 2 ? 4 : 0
  return 0
}

export function serialBonus(serial: number | null | undefined, jersey: number | null | undefined): number {
  if (serial === 1) return 5
  if (serial != null && jersey != null && serial === jersey) return 3
  return 0
}

/** E[(X − line)+] for X ~ Normal(mu, sigma). */
export function expectedExcess(mu: number, sigma: number, line: number): number {
  if (!(sigma > 0)) return Math.max(0, mu - line)
  const d = (mu - line) / sigma
  const pdf = Math.exp(-0.5 * d * d) / Math.sqrt(2 * Math.PI)
  return (mu - line) * normCdf(d) + sigma * pdf
}

const DISPERSION: Record<BoostStat, number> = {
  pts: STAT_DISPERSION.pts, reb: STAT_DISPERSION.reb, ast: STAT_DISPERSION.ast,
  stl: STAT_DISPERSION.stl, blk: STAT_DISPERSION.blk, fg3m: STAT_DISPERSION.fg3m,
}

export type HcProjection = { pts: number; reb: number; ast: number; stl: number; blk: number; tov: number; fg3m: number }
export type HcLast10 = Partial<Record<BoostStat, number>> & { games: number }

export function expectedBase(p: HcProjection): number {
  return p.pts * BASE_WEIGHTS.pts + p.reb * BASE_WEIGHTS.reb + p.ast * BASE_WEIGHTS.ast
    + p.stl * BASE_WEIGHTS.stl + p.blk * BASE_WEIGHTS.blk + p.tov * BASE_WEIGHTS.tov
}

/** The boost line Hardcourt shows ("Beat X.X for boost"): the 10-game average, else tonight's projection. */
export function boostLine(stat: BoostStat, proj: HcProjection, last10: HcLast10 | null): number {
  const v = last10 && last10.games > 0 ? last10[stat] : undefined
  return v != null && Number.isFinite(v) ? v : proj[stat]
}

export function expectedBoost(stat: BoostStat, proj: HcProjection, last10: HcLast10 | null): number {
  const mu = Math.max(0, proj[stat])
  const sigma = Math.sqrt(DISPERSION[stat] * mu * PROJECTION_ERROR_INFLATION)
  return BOOST_RATE[stat] * expectedExcess(mu, sigma, boostLine(stat, proj, last10))
}

/** One player's Moments, grouped per tier × boost stat (what RPC reads for a wallet). */
export type HcMomentGroup = {
  tier: HcTier
  boostStat: BoostStat
  moments: number
  /** Best serial bonus among the group's Moments (#1 → 5, jersey match → 3). */
  bestSerialBonus: number
  /** The player's Moments at this tier, across every play type (Hardcourt's depth count). */
  tierCount: number
}

export type HcPick = {
  group: HcMomentGroup
  boost: number
  tierBoost: number
  serial: number
  depth: number
  /** tierBoost + serial + depth — what the chosen Moment adds on top of base. */
  bonus: number
}

/** The Moment (group) that adds the most on top of base — Hardcourt's "choose the one with the best bonuses". */
export function bestMoment(groups: HcMomentGroup[], proj: HcProjection, last10: HcLast10 | null): HcPick | null {
  let best: HcPick | null = null
  for (const g of groups) {
    const boost = expectedBoost(g.boostStat, proj, last10)
    const tierBoost = boost * (TIER_MULT[g.tier] ?? 1)
    const depth = depthBonus(g.tier, g.tierCount)
    const bonus = tierBoost + g.bestSerialBonus + depth
    if (!best || bonus > best.bonus + 1e-9) best = { group: g, boost, tierBoost, serial: g.bestSerialBonus, depth, bonus }
  }
  return best
}

export type HcPlayer = {
  nbaPlayerId: string
  fullName: string
  teamAbbr: string
  injuryStatus: string | null
  tipoffAt: string | null
  proj: HcProjection
  last10: HcLast10 | null
  groups: HcMomentGroup[]
}

export type HcScoredPlayer = HcPlayer & { base: number; pick: HcPick; expected: number }

const OUT = new Set(["OUT", "DOUBTFUL", "SUSPENSION", "INJURY_RESERVE"])

export function scorePlayers(players: HcPlayer[]): HcScoredPlayer[] {
  const out: HcScoredPlayer[] = []
  for (const p of players) {
    if (!p.groups.length) continue
    const pick = bestMoment(p.groups, p.proj, p.last10)
    if (!pick) continue
    const base = expectedBase(p.proj)
    out.push({ ...p, base, pick, expected: base + pick.bonus })
  }
  return out.sort((a, b) => b.expected - a.expected || a.fullName.localeCompare(b.fullName))
}

export type HcLineup = {
  starters: HcScoredPlayer[]
  bench: HcScoredPlayer | null
  expectedTotal: number
  /** Ranked alternatives beyond the six, for swapping by hand. */
  next: HcScoredPlayer[]
}

/**
 * The five best expected slot scores among players who are not ruled out, plus a bench. The bench
 * only counts if a starter is ruled OUT, so it is the best remaining player — preferring one whose
 * game tips at or after the latest day-to-day starter's, so he can still come in.
 */
export function buildHardcourtLineup(players: HcPlayer[]): HcLineup | null {
  const scored = scorePlayers(players).filter(p => !OUT.has((p.injuryStatus ?? "").toUpperCase()))
  if (scored.length < 5) return null
  const starters = scored.slice(0, 5)
  const rest = scored.slice(5)
  const questionable = starters.filter(p => (p.injuryStatus ?? "").toUpperCase() === "DAY_TO_DAY")
  const latestRisk = questionable.reduce<string | null>((m, p) => (p.tipoffAt && (!m || p.tipoffAt > m) ? p.tipoffAt : m), null)
  const bench = (latestRisk ? rest.find(p => !p.tipoffAt || p.tipoffAt >= latestRisk) : undefined) ?? rest[0] ?? null
  return {
    starters,
    bench,
    expectedTotal: starters.reduce((a, p) => a + p.expected, 0),
    next: rest.filter(p => p !== bench).slice(0, 10),
  }
}
