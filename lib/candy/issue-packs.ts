// lib/candy/issue-packs.ts
//
// Sealed DC comic packs that hold ONE comic (2026-12-24): what is in them and what that is worth. Pure, client-safe.
//
// WHY one comic: a pack's token says how many were made ("/2000"), and the comics of the same issue, by cover, add up to
// exactly that number: 122 of 128 DC products on 12-24. In 70 of them one comic (69 times the Common cover) has to be left
// out for the sum to land, and then it lands to the copy. Candy's own drop page for Summer of Superman Special #1
// (ISSUE_ODDS_SOURCE) says the same: 1,938 packs, Uncommon 40 %, Rare 30 %, Epic 20 %, Legendary 10 %, no Common.
// The six that do not add up get nothing.

export const ISSUE_ODDS_SOURCE = "https://candy.io/dc/drops/3e60d85d-a874-4a0a-b987-5004d019c99e"

export interface IssueComic {
  key: string
  tier: string
  supply: number
  price: number | null
}

export interface IssuePack {
  setSlug: string
  name: string
  address: string
  packs: number
  /** The comics a pack can hold; their copies add up to `packs`. */
  comics: IssueComic[]
  /** The one comic of the issue that was not in the packs. */
  left: IssueComic | null
}

export interface IssuePackValue {
  /** Half of packs hold this or more. Given only when no price RPC is missing could change it. */
  typicalUsd: number | null
  /** Needs every comic priced. */
  averageUsd: number | null
  unpriced: number
}

const TIER_ORDER = ["COMMON", "UNCOMMON", "RARE", "EPIC", "LEGENDARY"]
const TIER_LABEL: Record<string, string> = { COMMON: "Core", UNCOMMON: "Uncommon", RARE: "Rare", EPIC: "Epic", LEGENDARY: "Legendary" }
export const issueTierLabel = (tier: string) => TIER_LABEL[tier] ?? tier

/** Which comics the packs hold: all of them, or all but exactly one. null = the counts do not settle it. */
export function issuePool(packs: number, comics: readonly IssueComic[]): { comics: IssueComic[]; left: IssueComic | null } | null {
  if (!(packs > 0) || comics.length === 0) return null
  const total = comics.reduce((s, c) => s + c.supply, 0)
  if (total === packs) return { comics: [...comics], left: null }
  const out = comics.filter((c) => total - c.supply === packs)
  if (out.length !== 1) return null
  return { comics: comics.filter((c) => c !== out[0]), left: out[0] }
}

function median(comics: readonly IssueComic[], missing: number): number {
  const rows = comics.map((c) => ({ v: c.price ?? missing, n: c.supply })).sort((a, b) => b.v - a.v)
  const half = rows.reduce((s, r) => s + r.n, 0) / 2
  let seen = 0
  for (const r of rows) {
    seen += r.n
    if (seen >= half) return r.v
  }
  return rows[rows.length - 1].v
}

export function issuePackValue(p: IssuePack): IssuePackValue {
  const unpriced = p.comics.filter((c) => c.price === null).length
  // The same answer whether an unpriced comic is worth nothing or a fortune = the missing price cannot change it.
  const low = median(p.comics, 0)
  const high = median(p.comics, Infinity)
  return {
    typicalUsd: low === high && low > 0 ? low : null,
    averageUsd: unpriced === 0 ? Math.round((p.comics.reduce((s, c) => s + c.supply * (c.price ?? 0), 0) / p.packs) * 100) / 100 : null,
    unpriced,
  }
}

/** Percent of packs whose comic is priced at `cost` or more; unpriced comics count as not, so read it as "at least". */
export function issueShareWorthAtLeast(p: IssuePack, cost: number | null): number | null {
  if (cost === null || !(cost > 0)) return null
  return Math.floor((100 * p.comics.filter((c) => c.price !== null && c.price >= cost).reduce((s, c) => s + c.supply, 0)) / p.packs)
}

/** get_candy_issue_packs() → the packs whose counts add up; null = not the expected shape. */
export function toIssuePacks(data: unknown): IssuePack[] | null {
  if (!Array.isArray(data)) return null
  const out: IssuePack[] = []
  for (const raw of data as Array<Record<string, unknown> | null>) {
    if (!raw || typeof raw.set_slug !== "string" || typeof raw.name !== "string" || typeof raw.address !== "string" || !Array.isArray(raw.cards)) return null
    const comics: IssueComic[] = []
    for (const c of raw.cards as Array<Record<string, unknown> | null>) {
      const supply = Number(c?.supply)
      if (!c || typeof c.key !== "string" || !(supply > 0)) return null
      const price = c.price_usd === null || c.price_usd === undefined ? null : Number(c.price_usd)
      comics.push({ key: c.key, tier: String(c.tier ?? ""), supply, price: price !== null && price > 0 ? price : null })
    }
    comics.sort((a, b) => TIER_ORDER.indexOf(a.tier) - TIER_ORDER.indexOf(b.tier) || b.supply - a.supply)
    const packs = Number(raw.packs)
    const pool = issuePool(packs, comics)
    if (pool) out.push({ setSlug: raw.set_slug, name: raw.name, address: raw.address, packs, ...pool })
  }
  return out
}
