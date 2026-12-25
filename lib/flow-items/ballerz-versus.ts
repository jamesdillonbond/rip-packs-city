// lib/flow-items/ballerz-versus.ts
//
// Two Ballerz head to head (2026-12-24), from the Streetball contracts' own rules. Pure, no imports
// beyond the shared skill type. The chances are computed, not simulated, so the same pair always
// reads the same.
//
// StreetballHorse.simulate, read from 0xaf49000bf75fe955 on 2026-12-24:
//   * a coin toss decides who shoots first; the shooter calls a shot
//   * chance of a make: dunk = dunks − 15 %, midrange = shooting − 30 %, three = shooting − 42 %,
//     trick = playmaking − 50 %, never below 0 (the daily Shootout's table)
//   * a make keeps the ball, and the other side must make the same shot or take a letter; a miss
//     hands the ball over
//   * five letters lose; after 120 shots the side with fewer letters wins, and a tie is a coin toss
// StreetballRumble: power (the four skills added up) plus a roll of 0–399; the higher score wins.

import { rumblePower, type Skills } from "@/lib/flow-items/streetball-gear"

export const HORSE_SHOTS = ["dunk", "midrange", "three", "trick shot"] as const
const LETTERS = 5
const MAX_ROUNDS = 120
export const RUMBLE_ROLL = 400

const chanceOf = (v: number, less: number) => Math.max(0, Math.min(99, v) - less) / 100

/** A Baller's chance of making each H-O-R-S-E shot, in `HORSE_SHOTS` order; null when a rating is unknown. */
export function horseChances(s: Skills): number[] | null {
  if (s.dunks == null || s.shooting == null || s.playmaking == null) return null
  return [chanceOf(s.dunks, 15), chanceOf(s.shooting, 30), chanceOf(s.shooting, 42), chanceOf(s.playmaking, 50)]
}

/** The chance side A wins when A always calls shot `callA` and B always calls `callB`. */
export function horseWinChance(a: number[], b: number[], callA: number, callB: number): number {
  const make = [[a[callA], b[callA]], [b[callB], a[callB]]] // [shooter's make, the other side's match]
  const at = (la: number, lb: number, shooter: number) => (la * LETTERS + lb) * 2 + shooter
  let p = new Float64Array(LETTERS * LETTERS * 2)
  p[at(0, 0, 0)] = 0.5
  p[at(0, 0, 1)] = 0.5
  let won = 0
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const next = new Float64Array(p.length)
    for (let la = 0; la < LETTERS; la++) for (let lb = 0; lb < LETTERS; lb++) for (let s = 0; s < 2; s++) {
      const q = p[at(la, lb, s)]
      if (q === 0) continue
      const [hit, match] = make[s]
      next[at(la, lb, 1 - s)] += q * (1 - hit)
      next[at(la, lb, s)] += q * hit * match
      const letter = q * hit * (1 - match)
      const na = la + (s === 1 ? 1 : 0), nb = lb + (s === 0 ? 1 : 0)
      if (nb === LETTERS) won += letter
      else if (na < LETTERS) next[at(na, nb, s)] += letter
    }
    p = next
  }
  for (let la = 0; la < LETTERS; la++) for (let lb = 0; lb < LETTERS; lb++) {
    const q = p[at(la, lb, 0)] + p[at(la, lb, 1)]
    won += la < lb ? q : la === lb ? q / 2 : 0
  }
  return won
}

export interface HorseOdds { chanceA: number; callA: string; callB: string }

/**
 * H-O-R-S-E when each side keeps calling the one shot that serves it best whatever the other calls.
 * The real game lets a side rotate up to three shots; this is the plain version of it.
 */
export function horseOdds(sa: Skills, sb: Skills): HorseOdds | null {
  const a = horseChances(sa), b = horseChances(sb)
  if (!a || !b) return null
  const m = HORSE_SHOTS.map((_, i) => HORSE_SHOTS.map((__, j) => horseWinChance(a, b, i, j)))
  const best = (score: (k: number) => number) => HORSE_SHOTS.reduce((k, _, i) => (score(i) > score(k) + 1e-9 ? i : k), 0)
  const callA = best((i) => Math.min(...m[i]))
  const callB = best((j) => -Math.max(...m.map((row) => row[j])))
  return { chanceA: m[callA][callB], callA: HORSE_SHOTS[callA], callB: HORSE_SHOTS[callB] }
}

/** The chance A outscores B in a Rumble between the two (an equal score counts as half). */
export function rumbleOdds(sa: Skills, sb: Skills): number | null {
  const a = rumblePower(sa), b = rumblePower(sb)
  if (a === null || b === null) return null
  const edge = Math.min(Math.abs(a - b), RUMBLE_ROLL)
  // Pairs of rolls where the stronger side loses outright, or ties, out of 400 × 400.
  const over = RUMBLE_ROLL - edge
  const lose = (over * (over - 1)) / 2
  const strong = 1 - (lose + over / 2) / (RUMBLE_ROLL * RUMBLE_ROLL)
  return a >= b ? strong : 1 - strong
}

/** "57%"; a chance that rounds to 0 or 100 but is neither says so. */
export function pctLabel(p: number): string {
  const r = Math.round(p * 100)
  if (r === 0 && p > 0) return "under 1%"
  if (r === 100 && p < 1) return "over 99%"
  return `${r}%`
}

/** A Baller named in an address: "t518" = template 518, "1769" = the number on its page. */
export function parseBallerRef(raw: string | null | undefined): { template: number } | { number: number } | null {
  const v = (raw ?? "").trim().replace(/^#/, "")
  if (/^t\d{1,9}$/i.test(v)) return { template: Number(v.slice(1)) }
  if (/^\d{1,6}$/.test(v)) return { number: Number(v) }
  return null
}

/** The head-to-head address of two Ballerz (template ids); a side, or its Sneaker, may still be open. */
export function versusHref(a: number | null, b: number | null = null, sa: number | null = null, sb: number | null = null): string {
  const u = new URLSearchParams({ kind: "versus" })
  for (const [k, v] of [["a", a], ["sa", sa], ["b", b], ["sb", sb]] as const) if (v !== null) u.set(k, `t${v}`)
  return `/ballerz/market?${u.toString()}`
}

export interface SquadRef { baller: number; sneaker: number | null }

/** The 3-on-3 address of a squad, or none yet, against whoever waits on the Pickup court. */
export const courtHref = (a: SquadRef[] = []): string => `${pickupHref(a)}&b=court`

/** The 3-on-3 address of one or two squads (template ids), each Baller with the Sneaker it laces. */
export function pickupHref(a: SquadRef[], b: SquadRef[] = []): string {
  const u = new URLSearchParams({ kind: "pickup" })
  for (const [side, squad] of [["a", a], ["b", b]] as const) squad.slice(0, 3).forEach((x, i) => {
    u.set(`${side}${i + 1}`, `t${x.baller}`)
    if (x.sneaker !== null) u.set(`s${side}${i + 1}`, `t${x.sneaker}`)
  })
  return `/ballerz/market?${u.toString()}`
}
