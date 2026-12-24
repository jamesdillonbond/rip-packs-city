// supabase/functions/_shared/pinnacle-pack-facts.ts (2026-12-24): the odds and the opened count a Pinnacle pack page states.
import { describe, expect, it } from "vitest"
import { OBSERVED_OPENS_FROM_DIST, officialOddsWeights, pinnaclePackCounts, type OddsRow } from "../supabase/functions/_shared/pinnacle-pack-facts"
import { weightedMeanEv } from "../supabase/functions/_shared/pack-ev-supply-weighted"

// The Holiday 2026 Daily Chance Pack, section 4d of the official rules: 700 packs, one reveal each.
const DAILY: OddsRow[] = [
  { edition_type: "Limited Edition", variant: "Standard", packs: 21 },
  { edition_type: "Limited Release", variant: "Standard", packs: 397 },
  { edition_type: "Limited Release", variant: "Silver Sparkle", packs: 160 },
  { edition_type: "Limited Release", variant: "Golden", packs: 99 },
  { edition_type: "Limited Release", variant: "Digital Display", packs: 23 },
]
const group = (edition_type: string, variant: string, n: number, minted: number, fmv: number | null) =>
  Array.from({ length: n }, () => ({ edition_type, variant, minted, fmv }))
// The Pixar pool as read 12-24: 29 pins, the Limited Edition ones not priced yet.
const PIXAR = [
  ...group("Limited Edition", "Standard", 5, 98, null),
  ...group("Limited Release", "Standard", 6, 253, 2.5),
  ...group("Limited Release", "Silver Sparkle", 6, 129, 5.33),
  ...group("Limited Release", "Golden", 6, 68, 5.17),
  ...group("Limited Release", "Digital Display", 6, 25, 160.9),
]

describe("officialOddsWeights", () => {
  it("gives each group its published share, split evenly over its pins", () => {
    const w = officialOddsWeights(PIXAR, DAILY)!
    const total = w.reduce((a, b) => a + b, 0)
    const share = (v: string, t = "Limited Release") => PIXAR.reduce((a, p, i) => a + (p.variant === v && p.edition_type === t ? w[i] : 0), 0) / total
    expect(share("Digital Display")).toBeCloseTo(23 / 700, 6)
    expect(share("Standard")).toBeCloseTo(397 / 700, 6)
    expect(share("Standard", "Limited Edition")).toBeCloseTo(0.03, 6)
    expect(Math.min(...w)).toBeGreaterThan(1) // clear of weightedMeanEv's floor of 1
  })
  it("is why it exists: mint counts overstate this pack by about a fifth", () => {
    const w = officialOddsWeights(PIXAR, DAILY)!
    const byOdds = weightedMeanEv(PIXAR.map((p, i) => ({ circ: w[i], fmv: p.fmv })), 1, 5).grossEv
    const byMint = weightedMeanEv(PIXAR.map((p) => ({ circ: p.minted, fmv: p.fmv })), 1, 5).grossEv
    expect(byOdds).toBeCloseTo((397 * 2.5 + 160 * 5.33 + 99 * 5.17 + 23 * 160.9) / 679, 2)
    expect(byMint).toBeGreaterThan(byOdds * 1.15)
  })
  it("a pool and odds that do not describe each other give null, never a guess", () => {
    expect(officialOddsWeights([...PIXAR, { edition_type: "Limited Release", variant: "Radiant Glass" }], DAILY)).toBeNull()
    expect(officialOddsWeights(PIXAR.filter((p) => p.variant !== "Golden"), DAILY)).toBeNull()
    expect(officialOddsWeights(PIXAR, DAILY.map((o) => (o.variant === "Golden" ? { ...o, packs: 0 } : o)))).toBeNull()
    expect(officialOddsWeights([], DAILY)).toBeNull()
    expect(officialOddsWeights(PIXAR, [])).toBeNull()
  })
})

describe("pinnaclePackCounts", () => {
  const base = { distId: "9065", total: 700, available: 0, observedOpens: 0, isContainer: false }
  it("a pack whose sale has not started is 0 opened, not 100 %", () => {
    expect(pinnaclePackCounts(base)).toEqual({ minted: 700, opened: 0 })
  })
  it("a recent pack's opened count is the opens seen, never more than were made", () => {
    expect(pinnaclePackCounts({ ...base, distId: "9029", total: 550, observedOpens: 221 })).toEqual({ minted: 550, opened: 221 })
    expect(pinnaclePackCounts({ ...base, total: 5, observedOpens: 9 })).toEqual({ minted: 5, opened: 5 })
  })
  it("a product that only holds packs states nothing", () => {
    expect(pinnaclePackCounts({ ...base, distId: "9019", total: 184, isContainer: true })).toEqual({ minted: 0, opened: 0 })
  })
  it("an older pack keeps the sold-out figure: some never had opens to count", () => {
    expect(pinnaclePackCounts({ ...base, distId: "6598", total: 10000 })).toEqual({ minted: 10000, opened: 10000 })
    expect(pinnaclePackCounts({ ...base, distId: String(OBSERVED_OPENS_FROM_DIST - 1), total: 10, available: 4 })).toEqual({ minted: 10, opened: 6 })
  })
})
