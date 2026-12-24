// Pure rules for two facts compute-pinnacle-pack-ev used to get wrong (2026-12-24). No I/O, so vitest pins them.
//
// 1. ODDS. Dapper Atlas publishes no odds for a Pinnacle pack, so its EV weighted each pin by how many exist. Some
//    products DO have published odds (the Holiday 2026 Daily Chance Packs: 23 Digital Displays in 700 packs), and there
//    the mint count is the wrong weight: the same pins are also sold in capsules, in other proportions. Measured 12-24:
//    Pixar $10.80 by mint count, $8.06 by the official odds; Princess $7.31 against $5.72.
// 2. OPENED. Atlas's availableSupply is what is on sale NOW. It reads 0 when a pack has sold out AND when its sale has
//    not started, so three packs that go on sale 12-29 read "100 % depleted" on 12-24. RPC reads every Pinnacle pack
//    open from the chain, so a recent pack's opened count is the opens it has seen.

export interface OddsRow { edition_type: string; variant: string; packs: number }
export interface OddsPin { edition_type: string | null; variant: string | null }

/** weightedMeanEv floors a weight below 1 to 1; a per-pin share can be below 1, so shares are scaled well clear of it. */
const SCALE = 1000

/**
 * Each pin's weight from published odds: the packs its (edition type, finish) group fills, split evenly over the group's
 * pins, which is how the issuer states it. Null when the odds and the pool do not describe each other (a pin in no
 * group, or a group with no pin): the caller must then publish no EV, never fall back to mint counts.
 */
export function officialOddsWeights(pins: OddsPin[], odds: OddsRow[]): number[] | null {
  if (pins.length === 0 || odds.length === 0) return null
  const key = (t: string | null, v: string | null) => `${t ?? ""}|${v ?? ""}`
  const size = new Map<string, number>()
  for (const p of pins) size.set(key(p.edition_type, p.variant), (size.get(key(p.edition_type, p.variant)) ?? 0) + 1)
  const packs = new Map(odds.map((o) => [key(o.edition_type, o.variant), o.packs]))
  for (const k of size.keys()) if (!((packs.get(k) ?? 0) > 0)) return null
  for (const k of packs.keys()) if (!size.has(k)) return null
  return pins.map((p) => {
    const k = key(p.edition_type, p.variant)
    return ((packs.get(k) as number) * SCALE) / (size.get(k) as number)
  })
}

/** Every drop from Summer Sunset (dist 8871) on: its pack opens are read from the chain in full (checked 12-24). */
export const OBSERVED_OPENS_FROM_DIST = 8871

/**
 * The minted and opened counts to store when Atlas reported a supply.
 *   container  a calendar, Collector Pack or Box: opening one writes no pin event, so its opened count is unknown. Stored
 *              as 0 / 0, which every reader takes as "not known".
 *   recent     the opens seen, never more than were made.
 *   older      Atlas's sold-out figure, as before: some old giveaways were never pack NFTs and have no opens to count.
 */
export function pinnaclePackCounts(a: {
  distId: string; total: number; available: number; observedOpens: number; isContainer: boolean
}): { minted: number; opened: number } {
  if (a.isContainer) return { minted: 0, opened: 0 }
  if (Number(a.distId) >= OBSERVED_OPENS_FROM_DIST) return { minted: a.total, opened: Math.min(a.observedOpens, a.total) }
  return { minted: a.total, opened: Math.max(a.total - a.available, 0) }
}
