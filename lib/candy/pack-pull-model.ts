// lib/candy/pack-pull-model.ts
//
// What a sealed Candy pack holds, for the packs whose contents Candy has published (2026-12-24). Pure and client-safe.
//
// THE MODEL IS A COUNT, NOT A GUESS. Candy says how many packs exist and how many ICONs a pack holds, and the chain
// says how many of every card were minted. For both products here the two agree to the card: the regular cards are
// exactly packs × 10, and what is left over is the bonus card. So an average pack holds supply ÷ packs of every card,
// and its average value is Σ(supply × price) ÷ packs. If that identity ever fails (a card RPC has not catalogued,
// a pack count Candy changed) the model answers "mismatch" and no number, never a number from a wrong pool.
//
// HONESTY
//   · A card with no price counts as $0 and is counted out loud, so the average can only be too low from that.
//   · No figure until at least 90 % of the cards in EVERY regular rarity a pack always draws from carry a price
//     ("waiting"): on drop day a handful of early sales would otherwise price the whole pack.
//   · The typical pack is the MEDIAN of simulated packs, beside the average: the average is lifted by cards most
//     packs never hold. Seeded, so the same prices always give the same answer.
//   · RPC's FMV confidence is internal (10-18): it is neither read nor carried here.

import { DC3_PACKS, DC3_SLOTS, DC3_SLUG_PREFIX, DC3_SOURCE } from "@/lib/candy/dc3-packs"

/** "mlb" gets a panel of its own on the Packs tab; the "dc" packs share one table. */
export type CandyPackLine = "mlb" | "dc"

export interface CandyPackSpec {
  line: CandyPackLine
  /** The set page the pack belongs to. */
  setSlug: string
  name: string
  /** candy_collections.address: joins the pack's sales and confirmed asks. */
  address: string
  /** sets.id of every set the pack draws from: its own, plus an insert set that ships only in this pack. */
  setIds: readonly string[]
  packs: number
  /** Candy's own price; null when RPC has no record of it. */
  priceUsd: number | null
  slots: number
  /** Regular cards Candy guarantees per pack, by tier; empty when Candy states none. */
  guaranteed: Readonly<Partial<Record<string, number>>>
  /** One slot is always drawn from these tiers together ("at least one Rare or better"). */
  oneOf?: readonly string[]
  /** Mint count of a card in the set that the packs do not hold. */
  notInPack?: number
  /** A set of five cards has no everyday majority to wait for: every card needs a price before the pack has one. */
  needsEveryPrice?: boolean
  /** Tiers that arrive only as the bonus card (inserts always do). */
  bonusTiers: readonly string[]
  sourceUrl: string
  /** The day the source was read. */
  readOn: string
}

/** Every fact is from Candy's own post, checked against the minted supply (test: the pool identity). */
/** The 2026 Base Series pack is modelled elsewhere (candy_pack_ev_model); this is its set page. */
export const CANDY_BASE_PACK_SLUG = "2026-mlb-base-series-icons"

export const CANDY_PACK_SPECS: readonly CandyPackSpec[] = [
  {
    line: "mlb",
    setSlug: "2026-mlb-postseason-icons",
    name: "2026 MLB Postseason ICONs",
    address: "3KQDEBqDnrnhXWHG4JMvX8XfNTHsqUB69pTs4x71Az94",
    setIds: ["ea84a458-2fe7-5b93-8ff7-64e1efd132b5", "fa912cce-f7e4-53e5-8150-4789fc7841d5"],
    packs: 1005,
    priceUsd: 20,
    slots: 10,
    guaranteed: { COMMON: 5, UNCOMMON: 2, RARE: 1 },
    bonusTiers: ["LEGENDARY"],
    sourceUrl: "https://blog.candy.io/october-lives-on-introducing-2026-mlb-postseason-icons/",
    readOn: "2026-12-24",
  },
  {
    line: "mlb",
    setSlug: "2026-mlb-all-star-game-icons",
    name: "2026 MLB All-Star Game ICONs",
    address: "YTAPbbkLY6cqskMCtBfQXtN1x1a8smiKiM99svzQAvX",
    setIds: ["8608ae96-10c5-4bf6-aedf-b0d4dc0bfe66"],
    packs: 2414,
    priceUsd: 40,
    slots: 10,
    guaranteed: {},
    bonusTiers: [],
    sourceUrl: "https://blog.candy.io/back-to-the-packs-introducing-2026-mlb-all-star-game-icons/",
    readOn: "2026-12-24",
  },
  ...DC3_PACKS.map((d): CandyPackSpec => ({
    line: "dc",
    setSlug: DC3_SLUG_PREFIX + d.slug,
    name: `DC3 Super Power Packs: ${d.title}`,
    address: d.address,
    setIds: [d.setId],
    packs: d.packs,
    priceUsd: null,
    slots: DC3_SLOTS,
    guaranteed: {},
    oneOf: ["RARE", "EPIC", "LEGENDARY"],
    notInPack: d.not,
    needsEveryPrice: true,
    bonusTiers: [],
    sourceUrl: DC3_SOURCE,
    readOn: "2026-12-24",
  })),
]

/** One catalogued card (an edition) as get_candy_pack_pull_inputs returns it. */
export interface CandyPackCard {
  setId: string
  tier: string | null
  badges: string[]
  supply: number | null
  /** null = no price. */
  price: number | null
}

export interface CandyPackGroup {
  label: string
  bonus: boolean
  /** Copies minted. */
  supply: number
  /** Average number in a pack. */
  perPack: number
  cards: number
  priced: number
  /** Average price of a pulled copy, over the priced ones; null when none is priced. */
  avgPrice: number | null
  /** What this group adds to an average pack. */
  value: number
}

export type CandyPackPull =
  | { status: "mismatch"; regular: number; expected: number }
  | { status: "waiting"; priced: number; needed: number; groups: CandyPackGroup[] }
  | {
      status: "ok"
      averageUsd: number
      typicalUsd: number
      groups: CandyPackGroup[]
      /** Copies that carry no price, counted at $0. */
      unpricedCopies: number
      unpricedCards: number
      /** 101 points of the simulated pack value, 0 % to 100 %. */
      quantiles: number[]
    }

const MIN_PRICED_SHARE = 0.9
const SIMULATED_PACKS = 20_000
const TIER_LABEL: Record<string, string> = { COMMON: "Core", UNCOMMON: "Uncommon", RARE: "Rare", EPIC: "Epic", LEGENDARY: "Legendary" }
const ORDER = ["Core", "Uncommon", "Rare", "Epic"]

/** "Insert (Rainbow - Blue)" → "Rainbow insert"; "Insert (2026 MLB Award Winners)" → "Award Winner insert". */
export function insertLabel(badges: readonly string[]): string | null {
  for (const b of badges) {
    const m = b.match(/^Insert \((.+)\)$/)
    if (!m) continue
    const base = m[1].replace(/^(?:19|20)\d{2} (?:MLB )?/, "").replace(/\s+-\s+.*$/, "").replace(/s$/, "")
    return `${base} insert`
  }
  return null
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Draws one price from cards weighted by supply. */
function drawer(cards: readonly { w: number; price: number }[], rnd: () => number): () => number {
  const cum: number[] = []
  let total = 0
  for (const c of cards) cum.push((total += c.w))
  return () => {
    const x = rnd() * total
    let lo = 0
    let hi = cum.length - 1
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (cum[mid] > x) hi = mid
      else lo = mid + 1
    }
    return cards[lo].price
  }
}

const round2 = (n: number) => Math.round(n * 100) / 100

export function candyPackPull(spec: CandyPackSpec, cards: readonly CandyPackCard[]): CandyPackPull {
  // A row with no mint count is the pack's own catalogue row in the DC sets ("Sealed Item"), not a card in it.
  const pool = spec.line === "dc" ? cards.filter((c) => c.supply !== null && c.supply !== spec.notInPack) : cards
  const rows = pool.map((c) => {
    const insert = insertLabel(c.badges)
    const bonus = insert !== null || c.setId !== spec.setIds[0] || spec.bonusTiers.includes(c.tier ?? "")
    return { ...c, supply: c.supply ?? 0, bonus, label: insert ?? TIER_LABEL[c.tier ?? ""] ?? "Other" }
  })
  const expected = spec.packs * spec.slots
  const regular = rows.filter((r) => !r.bonus).reduce((s, r) => s + r.supply, 0)
  if (regular !== expected || rows.some((r) => r.supply <= 0)) return { status: "mismatch", regular, expected }

  const by = new Map<string, typeof rows>()
  for (const r of rows) by.set(r.label, [...(by.get(r.label) ?? []), r])
  const rank = (l: string) => (ORDER.includes(l) ? ORDER.indexOf(l) : ORDER.length)
  const groups: CandyPackGroup[] = [...by.entries()]
    .map(([label, rs]) => {
      const supply = rs.reduce((s, r) => s + r.supply, 0)
      const priced = rs.filter((r) => r.price !== null)
      const pricedSupply = priced.reduce((s, r) => s + r.supply, 0)
      const worth = priced.reduce((s, r) => s + r.supply * (r.price as number), 0)
      return { label, bonus: rs[0].bonus, supply, perPack: supply / spec.packs, cards: rs.length, priced: priced.length, avgPrice: pricedSupply > 0 ? worth / pricedSupply : null, value: worth / spec.packs }
    })
    .sort((a, b) => Number(a.bonus) - Number(b.bonus) || rank(a.label) - rank(b.label) || b.supply - a.supply)

  // The rarities every pack draws from (more than one copy a pack on average); a rarer one is a chase, and may lag.
  const staple = rows.filter((r) => !r.bonus && (groups.find((g) => g.label === r.label)?.perPack ?? 0) >= 1)
  const enough = [...new Set(staple.map((r) => r.label))].every((l) => {
    const g = staple.filter((r) => r.label === l)
    const s = g.reduce((n, r) => n + r.supply, 0)
    return g.filter((r) => r.price !== null).reduce((n, r) => n + r.supply, 0) >= MIN_PRICED_SHARE * s
  })
  const waitFor = spec.needsEveryPrice ? rows : staple
  if (waitFor.length === 0 || (spec.needsEveryPrice ? rows.some((r) => r.price === null) : !enough)) return { status: "waiting", priced: waitFor.filter((r) => r.price !== null).length, needed: waitFor.length, groups }

  const rnd = mulberry32(20261224)
  const w = (r: (typeof rows)[number], share = 1) => ({ w: r.supply * share, price: r.price ?? 0 })
  const guaranteed: (() => number)[] = []
  const leftover: { w: number; price: number }[] = []
  for (const tier of new Set(rows.filter((r) => !r.bonus).map((r) => r.tier ?? ""))) {
    const rs = rows.filter((r) => !r.bonus && (r.tier ?? "") === tier)
    const supply = rs.reduce((s, r) => s + r.supply, 0)
    const n = spec.guaranteed[tier] ?? 0
    const left = (supply - n * spec.packs) / supply
    if (left < 0) return { status: "mismatch", regular, expected }
    const draw = drawer(rs.map((r) => w(r)), rnd)
    for (let i = 0; i < n; i++) guaranteed.push(draw)
    if (left > 0) leftover.push(...rs.map((r) => w(r, left)))
  }
  if (spec.oneOf) {
    // One slot comes from these tiers together; what is left of them joins the free slots.
    const rs = rows.filter((r) => !r.bonus && spec.oneOf?.includes(r.tier ?? ""))
    const supply = rs.reduce((s, r) => s + r.supply, 0)
    const left = (supply - spec.packs) / supply
    if (!(left >= 0)) return { status: "mismatch", regular, expected }
    guaranteed.push(drawer(rs.map((r) => w(r)), rnd))
    leftover.length = 0
    leftover.push(...rows.filter((r) => !r.bonus).map((r) => w(r, spec.oneOf?.includes(r.tier ?? "") ? left : 1)))
  }
  const free = spec.slots - guaranteed.length
  const drawFree = leftover.length > 0 ? drawer(leftover, rnd) : () => 0
  const bonusRows = rows.filter((r) => r.bonus)
  const bonusChance = bonusRows.reduce((s, r) => s + r.supply, 0) / spec.packs
  const drawBonus = bonusRows.length > 0 ? drawer(bonusRows.map((r) => w(r)), rnd) : () => 0
  const packs = new Float64Array(SIMULATED_PACKS)
  for (let p = 0; p < SIMULATED_PACKS; p++) {
    let v = 0
    for (const d of guaranteed) v += d()
    for (let i = 0; i < free; i++) v += drawFree()
    if (rnd() < bonusChance) v += drawBonus()
    packs[p] = v
  }
  packs.sort()
  const quantiles = Array.from({ length: 101 }, (_, i) => round2(packs[Math.min(SIMULATED_PACKS - 1, Math.round((i / 100) * (SIMULATED_PACKS - 1)))]))
  const unpriced = rows.filter((r) => r.price === null)
  return {
    status: "ok",
    averageUsd: round2(groups.reduce((s, g) => s + g.value, 0)),
    typicalUsd: quantiles[50],
    groups,
    unpricedCopies: unpriced.reduce((s, r) => s + r.supply, 0),
    unpricedCards: unpriced.length,
    quantiles,
  }
}

/** Share of simulated packs worth at least `cost`, in whole percent; null without a cost. */
export function shareWorthAtLeast(quantiles: readonly number[], cost: number | null | undefined): number | null {
  if (cost == null || !(cost > 0) || quantiles.length !== 101) return null
  const below = quantiles.findIndex((q) => q >= cost)
  return below === -1 ? 0 : 100 - below
}

/** "1 in 5.4 packs" for a chase, "5.6 a pack" for a staple. */
export function perPackLabel(perPack: number): string {
  if (!(perPack > 0)) return "—"
  if (perPack >= 1) return `${perPack.toFixed(1)} a pack`
  const n = 1 / perPack
  return `1 in ${n >= 9.95 ? Math.round(n).toLocaleString("en-US") : n.toFixed(1)} packs`
}

/** One pack's pull value with its market, as the Packs tab, the set page and the concierge read it. */
export interface CandyPackPullView {
  line: CandyPackLine
  setSlug: string
  name: string
  address: string
  packs: number
  priceUsd: number | null
  slots: number
  sourceUrl: string
  pull: CandyPackPull
  /** Confirmed asks: null = not judged yet, or the read failed (asksFailed). */
  asks: number | null
  lowestAskUsd: number | null
  asksFailed: boolean
  /** Where the lowest ask is, and that pack\'s page there. */
  askVenue?: string | null
  askUrl?: string | null
}
