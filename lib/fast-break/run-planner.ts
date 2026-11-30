// lib/fast-break/run-planner.ts
//
// Tonight's lineup chosen for the WHOLE run (Trevor, 2026-11-30: "Make sure we're planning this out
// right to ensure we're optimizing for the entire run with the amount of uses I have").
//
// A run is won on nights won, and each player has a fixed number of plays for the run. Playing the
// best five every night spends the scarce players on whichever night comes first, not on the night
// they matter most. planTwoNights looked one night ahead; this looks at every remaining night.
//
// Method (a Lagrangian relaxation, then a feasible plan):
//   1. Each plannable night: its candidate pool (top `poolSize` by coverage of that night's
//      targets) and every 5-player lineup's chance of clearing the targets (lineupOutlook).
//   2. Each limited-play player gets a PRICE. Per night, take the lineup maximising
//      chance − Σ price; where a player is used more often than his plays allow, raise his price
//      (subgradient steps). The price ends up ≈ what one of his plays is worth on his best night.
//   3. After each step, build a FEASIBLE plan night by night (hard caps on plays) using those prices,
//      and keep the plan with the most expected nights won.
// The baseline (prices all zero) is "best lineup each night, in date order". The plan replaces it
// only when it wins at least `minGain` more expected nights.
//
// Measured 2026-11-30 on Trevor's Classic run (11 plannable nights, 456 players): 8.23 expected
// nights vs 8.14 for best-each-night; the plan holds Jokić tonight (83% vs 84%) and spends his three
// plays on 12-02, 12-10 and 12-12, where he lifts 12-10 from 72% to 85%.

import {
  coverageScore,
  isAvailable,
  lineupOutlook,
  type Targets,
  type ThresholdLineup,
  type ThresholdPlayer,
} from "./threshold-optimizer"

export type RunPlanNight = {
  date: string
  targets: Targets
  /** Who can be fielded that night (slate, rule and injuries already applied). null = cannot be planned. */
  players: ThresholdPlayer[] | null
  /** Why a night is not planned (null players). */
  unplannedReason?: "slate_unknown" | "rule_unknown" | "no_targets" | "too_few_players"
}

export type PlannedNight = {
  date: string
  probability: number | null
  players: ThresholdPlayer[]
  unplannedReason?: RunPlanNight["unplannedReason"]
}

export type RunPlan = {
  tonight: ThresholdLineup
  nights: PlannedNight[]
  /** Expected nights won over the planned nights, for this plan… */
  expectedNights: number
  /** …and for playing the best lineup each night in date order. */
  greedyExpectedNights: number
  plannedNights: number
  /** Players in tonight's best lineup this plan saves, and the later nights it plays them. */
  held: Array<{ nbaPlayerId: string; fullName: string; nights: string[] }>
}

export type RunPlanOptions = {
  lineupSize?: number
  poolSize?: number
  iterations?: number
  minGain?: number
}

type Night = { date: string; targets: Targets; idx: number[]; combos: Int32Array; p: Float64Array; n: number }

export function planRun(input: RunPlanNight[], opts: RunPlanOptions = {}): RunPlan | null {
  const k = opts.lineupSize ?? 5
  const poolSize = Math.max(k, opts.poolSize ?? 16)
  const iterations = opts.iterations ?? 120
  const minGain = opts.minGain ?? 0.02
  if (!input.length || !input[0].players) return null

  // One index per player; plays left come from the FIRST night that lists him (tonight first).
  const players: ThresholdPlayer[] = []
  const indexOf = new Map<string, number>()
  for (const nt of input) for (const p of nt.players ?? []) {
    if (!indexOf.has(p.nbaPlayerId)) { indexOf.set(p.nbaPlayerId, players.length); players.push(p) }
  }
  const cap = new Float64Array(players.length)
  players.forEach((p, i) => { cap[i] = p.remainingUses == null ? Infinity : Math.max(0, p.remainingUses) })

  const nights: Night[] = []
  const unplanned = new Map<string, RunPlanNight["unplannedReason"]>()
  input.forEach((nt, ni) => {
    if (!nt.players) { unplanned.set(nt.date, nt.unplannedReason ?? "slate_unknown"); return }
    if (!Object.keys(nt.targets ?? {}).length) { unplanned.set(nt.date, "no_targets"); return }
    const pool = nt.players
      .filter(isAvailable)
      .sort((a, b) => coverageScore(b, nt.targets) - coverageScore(a, nt.targets) || a.fullName.localeCompare(b.fullName))
      .slice(0, poolSize)
    if (pool.length < k) {
      if (ni === 0) return
      unplanned.set(nt.date, "too_few_players"); return
    }
    const idx = pool.map(p => indexOf.get(p.nbaPlayerId)!)
    const combos: number[] = []
    const probs: number[] = []
    const pick: number[] = []
    const rec = (s: number) => {
      if (pick.length === k) {
        probs.push(lineupOutlook(pick.map(i => pool[i]), null, nt.targets).probability)
        for (const i of pick) combos.push(idx[i])
        return
      }
      for (let i = s; i <= pool.length - (k - pick.length); i++) { pick.push(i); rec(i + 1); pick.pop() }
    }
    rec(0)
    nights.push({ date: nt.date, targets: nt.targets, idx, combos: Int32Array.from(combos), p: Float64Array.from(probs), n: probs.length })
  })
  if (!nights.length || nights[0].date !== input[0].date) return null

  const plan = (price: Float64Array) => {
    const used = new Float64Array(players.length)
    const picks: Array<{ ids: number[]; p: number } | null> = []
    let total = 0
    for (const nt of nights) {
      let best = -1, bestScore = -Infinity
      for (let c = 0; c < nt.n; c++) {
        let ok = true, pen = 0
        for (let j = c * k; j < c * k + k; j++) {
          const id = nt.combos[j]
          if (used[id] >= cap[id]) { ok = false; break }
          pen += price[id]
        }
        if (!ok) continue
        const sc = nt.p[c] - pen
        if (sc > bestScore || (sc === bestScore && best >= 0 && nt.p[c] > nt.p[best])) { bestScore = sc; best = c }
      }
      if (best < 0) { picks.push(null); continue }
      const ids = Array.from(nt.combos.subarray(best * k, best * k + k))
      for (const id of ids) used[id]++
      picks.push({ ids, p: nt.p[best] }); total += nt.p[best]
    }
    return { picks, total, used }
  }

  const zero = new Float64Array(players.length)
  const greedy = plan(zero)
  let best = greedy
  const price = new Float64Array(players.length)
  const use = new Float64Array(players.length)
  for (let it = 1; it <= iterations; it++) {
    use.fill(0)
    for (const nt of nights) {
      let bc = -1, bs = -Infinity
      for (let c = 0; c < nt.n; c++) {
        let pen = 0
        for (let j = c * k; j < c * k + k; j++) pen += price[nt.combos[j]]
        const sc = nt.p[c] - pen
        if (sc > bs) { bs = sc; bc = c }
      }
      if (bc >= 0) for (let j = bc * k; j < bc * k + k; j++) use[nt.combos[j]]++
    }
    const step = 0.08 / Math.sqrt(it)
    let moved = false
    for (let i = 0; i < players.length; i++) {
      if (!Number.isFinite(cap[i])) continue
      const nv = Math.max(0, price[i] + step * (use[i] - cap[i]))
      if (nv !== price[i]) { price[i] = nv; moved = true }
    }
    const cand = plan(price)
    if (cand.total > best.total + 1e-9) best = cand
    if (!moved) break
  }
  const chosen = best.total >= greedy.total + minGain ? best : greedy
  if (!chosen.picks[0]) return null

  const tonightNight = input[0]
  const tonightIds = chosen.picks[0].ids
  const tonightPlayers = tonightIds.map(i => players[i])
  const outlook = lineupOutlook(tonightPlayers, null, tonightNight.targets)
  const inLineup = new Set(tonightPlayers.map(p => p.nbaPlayerId))
  // The bench only from players this plan still has plays to spare for, so leaving him unused or
  // subbing him in costs no later night.
  const bench = (tonightNight.players ?? [])
    .filter(p => !inLineup.has(p.nbaPlayerId) && isAvailable(p))
    .filter(p => { const i = indexOf.get(p.nbaPlayerId)!; return chosen.used[i] < cap[i] })
    .sort((a, b) => coverageScore(b, tonightNight.targets) - coverageScore(a, tonightNight.targets) || a.fullName.localeCompare(b.fullName))[0] ?? null
  const tonight: ThresholdLineup = {
    players: tonightPlayers,
    captainNbaPlayerId: null,
    bench,
    winProbability: outlook.probability,
    targets: outlook.targets,
    serialSum: tonightPlayers.reduce((a, x) => a + (x.bestSerial || 0), 0),
  }

  const pickByDate = new Map(nights.map((nt, i) => [nt.date, chosen.picks[i]]))
  const out: PlannedNight[] = input.map(nt => {
    const pk = pickByDate.get(nt.date)
    if (pk) return { date: nt.date, probability: pk.p, players: pk.ids.map(i => players[i]) }
    return { date: nt.date, probability: null, players: [], unplannedReason: unplanned.get(nt.date) ?? "too_few_players" }
  })
  const heldIds = (greedy.picks[0]?.ids ?? []).filter(i => !tonightIds.includes(i))
  const held = heldIds.map(i => ({
    nbaPlayerId: players[i].nbaPlayerId,
    fullName: players[i].fullName,
    nights: out.filter(n => n.players.some(p => p.nbaPlayerId === players[i].nbaPlayerId)).map(n => n.date),
  }))
  return {
    tonight,
    nights: out,
    expectedNights: chosen.total,
    greedyExpectedNights: greedy.total,
    plannedNights: nights.length,
    held,
  }
}
