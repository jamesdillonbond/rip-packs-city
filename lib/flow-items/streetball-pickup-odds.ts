// lib/flow-items/streetball-pickup-odds.ts
//
// Who wins a 3-on-3 Pickup game (2026-12-24). Pure. StreetballPickup.simulate, read from
// 0xaf49000bf75fe955 on 2026-12-24, solved exactly instead of rolled: every possession of a side has
// the same few outcomes with fixed chances, so a game is a walk over (score, score, who has the ball).
//
//   * a coin toss decides who starts; first to 11, at most 120 possessions, a tie then is a coin toss
//   * the ball goes to a player by his share of the squad's playmaking; one of the three defenders
//     guards him at random
//   * steal: 10 + (defense − playmaking) ÷ 3, held to 3–25 %, hands the ball over
//   * the shot: dunk (1 point), midrange (1) or long (2), picked by dunks and shooting; its chance is
//     52 / 46 / 32 + (skill − defense) ÷ 2 + the help of the teammates' playmaking, held to 15–85 %
//   * a make hands the ball over; a miss keeps it with 28 + (rebounding edge) ÷ 2 %, held to 12–45 %
// Every ÷ drops the fraction toward zero, as Cadence does. Skills are the game's: gear and squad lifts in.

import type { FullSkills } from "@/lib/flow-items/streetball-squad"

const TARGET = 11
const MAX_POSSESSIONS = 120
const idiv = (a: number, b: number) => Math.trunc(a / b)
const clamp = (v: number, low: number, high: number) => Math.max(low, Math.min(high, v))

/** One possession of `offense` against `defense`: the chance it scores 1, scores 2, or keeps the ball after a miss. */
function possession(offense: FullSkills[], defense: FullSkills[]): { one: number; two: number; keep: number } {
  const boards = (s: FullSkills[]) => idiv(s.reduce((a, x) => a + x.dunks + x.defense, 0), s.length * 2)
  const second = clamp(28 + idiv(boards(offense) - boards(defense), 2), 12, 45) / 100
  const touches = offense.reduce((a, x) => a + x.playmaking, 0)
  let one = 0, two = 0, missed = 0
  for (const h of offense) for (const d of defense) {
    const p = (h.playmaking / touches) / defense.length
    const steal = clamp(10 + idiv(d.defense - h.playmaking, 3), 3, 25) / 100
    const help = idiv(idiv(touches - h.playmaking, offense.length - 1) - 75, 5)
    const looks = h.dunks + h.shooting
    const mid = idiv(h.shooting * 3, 5)
    const shot = (base: number, skill: number) => clamp(base + idiv(skill - d.defense, 2) + help, 15, 85) / 100
    const q = p * (1 - steal)
    const dunk = q * (h.dunks / looks), midrange = q * (mid / looks), long = q * ((h.shooting - mid) / looks)
    const hit1 = dunk * shot(52, h.dunks) + midrange * shot(46, h.shooting)
    const hit2 = long * shot(32, h.shooting)
    one += hit1
    two += hit2
    missed += q - hit1 - hit2
  }
  return { one, two, keep: missed * second }
}

export interface PickupOdds {
  /** The chance side A wins. */
  chanceA: number
  /** Average final score of each side. */
  scoreA: number
  scoreB: number
}

/** The odds of a game between two squads of game skills (withLifts), or null unless both are full squads that can hold the ball. */
export function pickupOdds(a: FullSkills[], b: FullSkills[]): PickupOdds | null {
  const usable = (s: FullSkills[]) => s.length === 3 && s.every((x) => x.dunks + x.shooting > 0) && s.some((x) => x.playmaking > 0)
  if (!usable(a) || !usable(b)) return null
  const turn = [possession(a, b), possession(b, a)]
  const at = (x: number, y: number, ball: number) => (x * TARGET + y) * 2 + ball
  let p = new Float64Array(TARGET * TARGET * 2)
  p[at(0, 0, 0)] = 0.5
  p[at(0, 0, 1)] = 0.5
  let won = 0, scoreA = 0, scoreB = 0
  const end = (x: number, y: number, q: number) => { won += x > y ? q : x === y ? q / 2 : 0; scoreA += q * x; scoreB += q * y }
  for (let n = 0; n < MAX_POSSESSIONS; n++) {
    const next = new Float64Array(p.length)
    for (let x = 0; x < TARGET; x++) for (let y = 0; y < TARGET; y++) for (let ball = 0; ball < 2; ball++) {
      const q = p[at(x, y, ball)]
      if (q === 0) continue
      const t = turn[ball]
      for (const [worth, chance] of [[1, t.one], [2, t.two]] as const) {
        const nx = x + (ball === 0 ? worth : 0), ny = y + (ball === 1 ? worth : 0)
        if (nx >= TARGET || ny >= TARGET) end(nx, ny, q * chance)
        else next[at(nx, ny, 1 - ball)] += q * chance
      }
      next[at(x, y, ball)] += q * t.keep
      next[at(x, y, 1 - ball)] += q * (1 - t.one - t.two - t.keep)
    }
    p = next
  }
  for (let x = 0; x < TARGET; x++) for (let y = 0; y < TARGET; y++) end(x, y, p[at(x, y, 0)] + p[at(x, y, 1)])
  return { chanceA: won, scoreA, scoreB }
}
