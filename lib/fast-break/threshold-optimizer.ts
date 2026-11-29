// lib/fast-break/threshold-optimizer.ts
//
// Regular-season Fast Break (2026-27): a night is a set of COMBINED STAT TARGETS
// ("Combine for 18 3-Pointers Made + 40 3-Pointers Attempted"), five players, one
// and the collector who wins the most nights takes the run. There is NO Captain in the 2026-27
// regular season (Trevor 2026-11-28; the live page shows five plain slots and a bench) — the
// Captain math below stays for a run that has one, and runHasCaptain() says which do.
// So the right objective is the PROBABILITY that the lineup's combined stats clear
// every target — not the most projected fantasy points (lib/fast-break-optimizer.ts,
// which is the playoff "score the most points" format and stays for that objective).
//
// Model: each stat total is ~Normal(mean = Σ projected, var = k_stat × Σ projected),
// k_stat measured from this season's box scores (2026-11-27, 371 players with 8+
// games: pts 3.02, reb 1.39, ast 1.22, stl 1.09, blk 1.08, 3PM 1.15, 3PA 1.06,
// FGM 1.20, FGA 1.33), times PROJECTION_ERROR_INFLATION for the projection's own
// miss. The targets are treated as independent (product of per-stat probabilities)
// — conservative when two targets move together (3PM with 3PA, FGM with FGA).
//
// Pure: no I/O. The route (app/api/fast-break/optimize) does the reads.

export type StatKey =
  | "pts" | "reb" | "ast" | "stl" | "blk"
  | "fg3m" | "fg3a" | "fgm" | "fga" | "ftm" | "fta" | "tov"

export const STAT_LABELS: Record<StatKey, string> = {
  pts: "Points", reb: "Rebounds", ast: "Assists", stl: "Steals", blk: "Blocks",
  fg3m: "3-Pointers Made", fg3a: "3-Pointers Attempted",
  fgm: "Field Goals Made", fga: "Field Goals Attempted",
  ftm: "Free Throws Made", fta: "Free Throws Attempted", tov: "Turnovers",
}

/** Variance / mean of a single player's game total, by stat (box scores 2026-10-20..11-27). */
export const STAT_DISPERSION: Record<StatKey, number> = {
  pts: 3.02, reb: 1.39, ast: 1.22, stl: 1.09, blk: 1.08,
  fg3m: 1.15, fg3a: 1.06, fgm: 1.2, fga: 1.33, ftm: 1.5, fta: 1.6, tov: 1.2,
}

/** Extra variance for the projection's own error (a projection is not the player's true mean). */
export const PROJECTION_ERROR_INFLATION = 1.3

/**
 * Correlation between two stats' night-to-night swings for one player (each game minus that
 * player's own average; 4,747 player-games of 10+ minutes, 2026-10-20..11-27). A lineup's total is
 * a sum of independent players, so its correlation is the same. Targets are NOT independent:
 * 3PM rides with 3PA (0.67) and FGM with FGA (0.76), so multiplying their chances understated
 * nights like "10 3PM + 20 3PA". Pairs not listed are treated as independent (all measured < 0.1).
 */
export const STAT_CORRELATION: Record<string, number> = {
  "fg3a|fg3m": 0.67, "fga|fgm": 0.76, "fta|ftm": 0.94,
  "fg3a|fga": 0.66, "fg3a|fgm": 0.45, "fg3m|fga": 0.43, "fg3m|fgm": 0.58,
  "fg3a|pts": 0.52, "fg3m|pts": 0.67, "fga|pts": 0.72, "fgm|pts": 0.93, "fta|pts": 0.43, "ftm|pts": 0.45,
  "fga|reb": 0.3, "fgm|reb": 0.23, "pts|reb": 0.23, "ast|reb": 0.18, "ast|fga": 0.16, "ast|pts": 0.13,
  "ast|fgm": 0.12, "ast|fg3a": 0.11, "ast|stl": 0.1, "fga|stl": 0.14, "fgm|stl": 0.14, "pts|stl": 0.13,
  "fga|fta": 0.14, "fga|ftm": 0.14, "fgm|fta": 0.14, "fgm|ftm": 0.13, "fg3a|reb": 0.14, "fta|reb": 0.13,
  "reb|tov": 0.12, "ftm|reb": 0.11,
}

export function statCorrelation(a: StatKey, b: StatKey): number {
  if (a === b) return 1
  return STAT_CORRELATION[a < b ? `${a}|${b}` : `${b}|${a}`] ?? 0
}

export const DEFAULT_CAPTAIN_MULTIPLIER = 1.5

export type Targets = Partial<Record<StatKey, number>>

export type ThresholdPlayer = {
  nbaPlayerId: string
  fullName: string
  teamAbbr: string
  proj: Partial<Record<StatKey, number>>
  injuryStatus: string | null
  /** null = unlimited (Hall of Fame / Ultimate). */
  remainingUses: number | null
  totalUses: number | null
  highestTier: string
  bestMomentId: string
  bestSerial: number
  gameId: string
  opponentTeamAbbr: string
  /** Already locked into the collector's lineup on Top Shot (his game has started). */
  locked?: boolean
  /** The locked bench, counted as a starter because this ruled-out saved starter sits (2026-11-28). */
  subFor?: string
}

export type TargetOutlook = {
  stat: StatKey
  label: string
  target: number
  projected: number
  probability: number
}

export type ThresholdLineup = {
  players: ThresholdPlayer[]
  captainNbaPlayerId: string | null
  bench: ThresholdPlayer | null
  winProbability: number
  targets: TargetOutlook[]
  serialSum: number
}

const UNAVAILABLE = new Set(["OUT", "DOUBTFUL", "SUSPENSION", "INJURY_RESERVE"])

export function isAvailable(p: ThresholdPlayer): boolean {
  const s = (p.injuryStatus ?? "").toUpperCase()
  return (p.remainingUses == null || p.remainingUses > 0) && !UNAVAILABLE.has(s)
}

/** Standard normal CDF (Abramowitz–Stegun 7.1.26 via erf), |error| < 1.5e-7. */
export function normCdf(z: number): number {
  const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2)
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t *
    Math.exp(-(z * z) / 2)
  return z >= 0 ? 0.5 * (1 + y) : 0.5 * (1 - y)
}

// Gauss–Legendre half-nodes and weights (Genz, "Numerical computation of rectangular bivariate
// and trivariate normal and t probabilities", 2004).
const GL: Array<{ w: number[]; x: number[] }> = [
  { w: [0.1713244923791705, 0.3607615730481384, 0.4679139345726904],
    x: [0.9324695142031522, 0.6612093864662647, 0.238619186083197] },
  { w: [0.04717533638651177, 0.1069393259953183, 0.1600783285433464, 0.2031674267230659, 0.2334925365383547, 0.2491470458134029],
    x: [0.9815606342467191, 0.904117256370475, 0.769902674194305, 0.5873179542866171, 0.3678314989981802, 0.1252334085114692] },
  { w: [0.01761400713915212, 0.04060142980038694, 0.06267204833410906, 0.08327674157670475, 0.1019301198172404,
        0.1181945319615184, 0.1316886384491766, 0.1420961093183821, 0.1491729864726037, 0.1527533871307259],
    x: [0.9931285991850949, 0.9639719272779138, 0.9122344282513259, 0.8391169718222188, 0.7463319064601508,
        0.636053680726515, 0.5108670019508271, 0.3737060887154196, 0.2277858511416451, 0.07652652113349733] },
]

/** P(X > h, Y > k) for a standard bivariate normal with correlation r (Genz's BVNU). */
function bvnUpper(h: number, k: number, r: number): number {
  if (r === 0) return normCdf(-h) * normCdf(-k)
  const tp = 2 * Math.PI
  const g = Math.abs(r) < 0.3 ? GL[0] : Math.abs(r) < 0.75 ? GL[1] : GL[2]
  const xs = [...g.x.map(x => 1 - x), ...g.x.map(x => 1 + x)]
  const ws = [...g.w, ...g.w]
  let hk = h * k
  let bvn = 0
  if (Math.abs(r) < 0.925) {
    const hs = (h * h + k * k) / 2
    const asr = Math.asin(r) / 2
    for (let i = 0; i < xs.length; i++) {
      const sn = Math.sin(asr * xs[i])
      bvn += ws[i] * Math.exp((sn * hk - hs) / (1 - sn * sn))
    }
    bvn = (bvn * asr) / tp + normCdf(-h) * normCdf(-k)
  } else {
    if (r < 0) { k = -k; hk = -hk }
    if (Math.abs(r) < 1) {
      const as = 1 - r * r
      let a = Math.sqrt(as)
      const bs = (h - k) * (h - k)
      const c = (4 - hk) / 8
      const d = (12 - hk) / 80
      let asr = -(bs / as + hk) / 2
      if (asr > -100) bvn = a * Math.exp(asr) * (1 - (c * (bs - as) * (1 - d * bs)) / 3 + c * d * as * as)
      if (hk > -100) {
        const b = Math.sqrt(bs)
        const sp = Math.sqrt(tp) * normCdf(-b / a)
        bvn -= Math.exp(-hk / 2) * sp * b * (1 - (c * bs * (1 - d * bs)) / 3)
      }
      a /= 2
      let sum = 0
      for (let i = 0; i < xs.length; i++) {
        const x2 = (a * xs[i]) ** 2
        asr = -(bs / x2 + hk) / 2
        if (asr <= -100) continue
        const sp2 = 1 + c * x2 * (1 + 5 * d * x2)
        const rs = Math.sqrt(1 - x2)
        const ep = Math.exp((-(hk / 2) * x2) / ((1 + rs) * (1 + rs))) / rs
        sum += ws[i] * Math.exp(asr) * (sp2 - ep)
      }
      bvn = (a * sum - bvn) / tp
    }
    if (r > 0) bvn += normCdf(-Math.max(h, k))
    else if (h >= k) bvn = -bvn
    else bvn = (h < 0 ? normCdf(k) - normCdf(h) : normCdf(-h) - normCdf(-k)) - bvn
  }
  return Math.max(0, Math.min(1, bvn))
}

/** Standard bivariate normal CDF: P(X <= x, Y <= y) with correlation r. */
export function bvnCdf(x: number, y: number, r: number): number {
  return bvnUpper(-x, -y, r)
}

function statKeys(targets: Targets): StatKey[] {
  return (Object.keys(targets) as StatKey[]).filter(k => Number(targets[k]) > 0)
}

/** P(a lineup with this captain clears every target), plus the per-target outlook. */
export function lineupOutlook(
  players: ThresholdPlayer[],
  captainId: string | null,
  targets: Targets,
  captainMultiplier = DEFAULT_CAPTAIN_MULTIPLIER,
): { probability: number; targets: TargetOutlook[] } {
  const out: TargetOutlook[] = []
  const zs: Array<{ stat: StatKey; z: number }> = []
  for (const stat of statKeys(targets)) {
    const target = Number(targets[stat])
    let mean = 0
    let variance = 0
    for (const p of players) {
      const m = Math.max(0, Number(p.proj[stat] ?? 0))
      const w = p.nbaPlayerId === captainId ? captainMultiplier : 1
      mean += w * m
      variance += w * w * STAT_DISPERSION[stat] * m
    }
    variance *= PROJECTION_ERROR_INFLATION
    // Clearing a target of T means a total >= T; the continuity correction is -0.5.
    const z = variance > 0 ? (mean - (target - 0.5)) / Math.sqrt(variance) : mean >= target ? 40 : -40
    const pr = normCdf(z)
    zs.push({ stat, z })
    out.push({ stat, label: STAT_LABELS[stat], target, projected: Math.round(mean * 10) / 10, probability: pr })
  }
  return { probability: jointProbability(zs), targets: out }
}

/**
 * P(every target cleared) from each target's z-score. Two targets: the exact bivariate normal with
 * their measured correlation. More: the most correlated pair jointly, the rest independent (no
 * 2026-27 night has had more than two targets).
 */
function jointProbability(zs: Array<{ stat: StatKey; z: number }>): number {
  if (zs.length === 0) return 1
  if (zs.length === 1) return normCdf(zs[0].z)
  let bi = 0, bj = 1, best = -1
  for (let i = 0; i < zs.length; i++)
    for (let j = i + 1; j < zs.length; j++) {
      const c = Math.abs(statCorrelation(zs[i].stat, zs[j].stat))
      if (c > best) { best = c; bi = i; bj = j }
    }
  let p = bvnCdf(zs[bi].z, zs[bj].z, statCorrelation(zs[bi].stat, zs[bj].stat))
  zs.forEach((t, i) => { if (i !== bi && i !== bj) p *= normCdf(t.z) })
  return p
}

function combinations<T>(arr: T[], k: number): T[][] {
  const out: T[][] = []
  const pick: T[] = []
  const rec = (start: number) => {
    if (pick.length === k) { out.push(pick.slice()); return }
    for (let i = start; i <= arr.length - (k - pick.length); i++) {
      pick.push(arr[i]); rec(i + 1); pick.pop()
    }
  }
  if (k > 0 && k <= arr.length) rec(0)
  return out
}

/** How much of tonight's targets one player covers on his own — the pool ranking. */
export function coverageScore(p: ThresholdPlayer, targets: Targets): number {
  let s = 0
  for (const stat of statKeys(targets)) s += Number(p.proj[stat] ?? 0) / Number(targets[stat])
  return s
}

/**
 * Cost of spending a play on this player tonight: 0 for an unlimited Moment, 1/remaining
 * otherwise. Among lineups with (near-)equal odds, the one that spends the fewest scarce
 * plays is preferred — a Legendary saved tonight is a Legendary for a harder night.
 */
function usageCost(p: ThresholdPlayer): number {
  return p.remainingUses == null ? 0 : 1 / Math.max(1, p.remainingUses)
}

/**
 * Whether a run scores a Captain. The 2026-27 regular season ('thresholds') has none, whatever the
 * row's has_captain flag says — that flag was seeded true from last spring's playoff format.
 */
export function runHasCaptain(run: { objective?: string | null; has_captain?: boolean | null }): boolean {
  if (run.objective === "thresholds") return false
  return !!run.has_captain
}

export type BuildOptions = {
  lineupSize?: number
  hasCaptain?: boolean
  captainMultiplier?: number
  poolSize?: number
  /** Lineups within this many probability points of the best compete on usage cost. */
  tolerance?: number
  /**
   * Starters already LOCKED into the collector's lineup on Top Shot (their game has started): they
   * stay, count toward the targets, and only the remaining slots are chosen (2026-11-28).
   */
  fixed?: ThresholdPlayer[]
  /** The bench, when Top Shot has locked it (the slate has tipped). */
  fixedBench?: ThresholdPlayer | null
  /** The bench is already subbing in for a ruled-out starter (it is in `fixed`): show no bench. */
  benchSpent?: boolean
}

type Candidate = { combo: ThresholdPlayer[]; captain: string | null; p: number; cost: number; key: string }

function rankCandidates(
  players: ThresholdPlayer[],
  targets: Targets,
  opts: BuildOptions,
): { pool: ThresholdPlayer[]; cands: Candidate[]; best: number; fixedBench: ThresholdPlayer | null | "spent" } | null {
  const lineupSize = opts.lineupSize ?? 5
  const hasCaptain = opts.hasCaptain ?? false
  const mult = opts.captainMultiplier ?? DEFAULT_CAPTAIN_MULTIPLIER
  const poolSize = opts.poolSize ?? 20
  if (statKeys(targets).length === 0) return null

  const fixed = (opts.fixed ?? []).slice(0, lineupSize)
  const taken = new Set([...fixed, ...(opts.fixedBench ? [opts.fixedBench] : [])].map(p => p.nbaPlayerId))
  const open = lineupSize - fixed.length
  const available = players.filter(p => isAvailable(p) && !taken.has(p.nbaPlayerId))
  if (available.length < open) return null
  const pool = available
    .slice()
    .sort((a, b) => coverageScore(b, targets) - coverageScore(a, targets) || a.fullName.localeCompare(b.fullName))
    .slice(0, Math.max(poolSize, open))

  const cands: Candidate[] = []
  let best = 0
  const combos = open === 0 ? [[] as ThresholdPlayer[]] : combinations(pool, open)
  for (const free of combos) {
    const combo = [...fixed, ...free]
    const captains: (string | null)[] = hasCaptain ? combo.map(c => c.nbaPlayerId) : [null]
    let top: { captain: string | null; p: number } | null = null
    for (const cap of captains) {
      const { probability } = lineupOutlook(combo, cap, targets, mult)
      if (!top || probability > top.p) top = { captain: cap, p: probability }
    }
    if (!top) continue
    if (top.p > best) best = top.p
    cands.push({
      combo,
      captain: top.captain,
      p: top.p,
      // A locked starter's play is already spent: only the open slots carry a usage cost.
      cost: free.reduce((a, c) => a + usageCost(c), 0),
      key: combo.map(c => c.fullName).sort().join("|"),
    })
  }
  if (!cands.length) return null
  return { pool, cands, best, fixedBench: opts.benchSpent ? "spent" : opts.fixedBench ?? null }
}

function toLineup(
  c: Candidate, pool: ThresholdPlayer[], targets: Targets, mult: number, fixedBench: ThresholdPlayer | null | "spent" = null,
): ThresholdLineup {
  const inLineup = new Set(c.combo.map(x => x.nbaPlayerId))
  const bench = fixedBench === "spent" ? null : fixedBench ?? pool.find(p => !inLineup.has(p.nbaPlayerId)) ?? null
  const outlook = lineupOutlook(c.combo, c.captain, targets, mult)
  return {
    players: c.combo,
    captainNbaPlayerId: c.captain,
    bench,
    winProbability: outlook.probability,
    targets: outlook.targets,
    serialSum: c.combo.reduce((a, x) => a + (x.bestSerial || 0), 0),
  }
}

export function buildThresholdLineup(
  players: ThresholdPlayer[],
  targets: Targets,
  opts: BuildOptions = {},
): ThresholdLineup | null {
  const ranked = rankCandidates(players, targets, opts)
  if (!ranked) return null
  const tolerance = opts.tolerance ?? 0.01
  // Deterministic: within `tolerance` of the best odds, fewest scarce plays, then higher
  // odds, then name order — the same inputs always give the same lineup.
  const chosen = ranked.cands
    .filter(c => c.p >= ranked.best - tolerance)
    .sort((a, b) => a.cost - b.cost || b.p - a.p || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))[0]
  return toLineup(chosen, ranked.pool, targets, opts.captainMultiplier ?? DEFAULT_CAPTAIN_MULTIPLIER, ranked.fixedBench)
}

export type TwoNightPlan = {
  tonight: ThresholdLineup
  /** Best chance tomorrow with the plays this plan leaves. */
  tomorrowProbability: number
  /** Expected nights won over the two (tonight + tomorrow) for this plan… */
  expectedNights: number
  /** …and for simply playing tonight's best lineup. */
  greedyExpectedNights: number
  /** Tonight's-best players this plan holds back for tomorrow (empty when it is the same lineup). */
  heldForTomorrow: ThresholdPlayer[]
}

/**
 * Tonight's lineup chosen for the two nights together. A run is won on nights won, and a play
 * spent tonight is gone tomorrow, so the best tonight can cost more tomorrow than it gains. Among
 * tonight's `candidates` most likely lineups, pick the one maximising P(tonight) + P(best tomorrow
 * with what it leaves). `tomorrowPlayers` carry the same remainingUses as tonight (one Moment's
 * plays are shared across the run); playing someone tonight takes one off.
 * Keeps tonight's best unless the plan gains at least `minGain` expected nights.
 */
export function planTwoNights(
  tonightPlayers: ThresholdPlayer[],
  tonightTargets: Targets,
  tomorrowPlayers: ThresholdPlayer[],
  tomorrowTargets: Targets,
  opts: BuildOptions & { candidates?: number; minGain?: number } = {},
): TwoNightPlan | null {
  const greedy = buildThresholdLineup(tonightPlayers, tonightTargets, opts)
  if (!greedy) return null
  const ranked = rankCandidates(tonightPlayers, tonightTargets, opts)
  if (!ranked) return null
  const mult = opts.captainMultiplier ?? DEFAULT_CAPTAIN_MULTIPLIER
  const k = opts.candidates ?? 12
  const minGain = opts.minGain ?? 0.02

  const tomorrowAfter = (spent: ThresholdPlayer[]) => {
    const used = new Set(spent.map(p => p.nbaPlayerId))
    const left = tomorrowPlayers.map(p =>
      used.has(p.nbaPlayerId) && p.remainingUses != null ? { ...p, remainingUses: Math.max(0, p.remainingUses - 1) } : p,
    )
    // Tonight's locked lineup says nothing about tomorrow's: never carry it over.
    return buildThresholdLineup(left, tomorrowTargets, { ...opts, tolerance: 0, fixed: undefined, fixedBench: undefined, benchSpent: undefined })?.winProbability ?? 0
  }

  const greedyTomorrow = tomorrowAfter(greedy.players)
  const greedyTotal = greedy.winProbability + greedyTomorrow
  let bestPlan = { lineup: greedy, tomorrow: greedyTomorrow, total: greedyTotal }
  // Candidates: tonight's most likely lineups, plus the best lineup WITHOUT each limited-play
  // player of tonight's best (and each pair of them). The top-k alone is not enough: a dominant
  // player fills every one of tonight's top lineups, so "hold him" would never be considered.
  const candidates: ThresholdLineup[] = ranked.cands
    .slice()
    .sort((a, b) => b.p - a.p || (a.key < b.key ? -1 : 1))
    .slice(0, k)
    .map(c => toLineup(c, ranked.pool, tonightTargets, mult, ranked.fixedBench))
  // A locked starter cannot be held back for tomorrow — he is already playing tonight.
  const scarce = greedy.players.filter(p => p.remainingUses != null && !p.locked)
  const holds: string[][] = []
  scarce.forEach((x, i) => {
    holds.push([x.nbaPlayerId])
    scarce.slice(i + 1).forEach(y => holds.push([x.nbaPlayerId, y.nbaPlayerId]))
  })
  for (const hold of holds) {
    const without = tonightPlayers.filter(p => !hold.includes(p.nbaPlayerId))
    const alt = buildThresholdLineup(without, tonightTargets, { ...opts, tolerance: 0 })
    if (alt) candidates.push(alt)
  }
  for (const lineup of candidates) {
    const tomorrow = tomorrowAfter(lineup.players)
    const total = lineup.winProbability + tomorrow
    if (total > bestPlan.total + 1e-9) bestPlan = { lineup, tomorrow, total }
  }
  if (bestPlan.total < greedyTotal + minGain) bestPlan = { lineup: greedy, tomorrow: greedyTomorrow, total: greedyTotal }
  const chosenIds = new Set(bestPlan.lineup.players.map(p => p.nbaPlayerId))
  return {
    tonight: bestPlan.lineup,
    tomorrowProbability: bestPlan.tomorrow,
    expectedNights: bestPlan.total,
    greedyExpectedNights: greedyTotal,
    heldForTomorrow: greedy.players.filter(p => !chosenIds.has(p.nbaPlayerId)),
  }
}

/**
 * Uses per run for one Moment (2026-27): the higher of its Top Shot average-sale-price band and
 * its tier floor. Verified 2026-11-28 against every "N of M plays left" card for one wallet's
 * 116 players on nbatopshot.com/fastbreak (116/116). A Moment with no established ASP ($0 / none)
 * is "Hall of Fame" — unlimited — per the help center. null = unlimited.
 * The SQL twin is get_fb_eligible_players_v3.
 */
export function usesForMoment(aspUsd: number | null, tier: string | null): number | null {
  const p = aspUsd == null ? 0 : Number(aspUsd)
  const byPrice: number | null =
    p <= 0 || p > 1000 ? null : p > 300 ? 4 : p > 50 ? 3 : p > 10 ? 2 : 1
  const t = (tier ?? "").toUpperCase()
  const byTier: number | null = t === "ULTIMATE" ? null : t === "LEGENDARY" ? 4 : t === "RARE" ? 2 : 1
  if (byPrice == null || byTier == null) return null
  return Math.max(byPrice, byTier)
}
