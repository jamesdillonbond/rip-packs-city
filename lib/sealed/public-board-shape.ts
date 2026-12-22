// Client-safe shapes and labels for the public sealed board (lib/sealed/public-board.ts reads the database).
import { SEALED_GAMES, type SealedGame } from "@/lib/sealed/release-alert"

export const PUBLIC_PRODUCT_TYPES = ["booster_box", "etb", "booster_bundle", "collection", "tin", "booster_pack", "booster_box_case"] as const

export const PRODUCT_TYPE_LABEL: Record<string, string> = {
  booster_box: "Booster box",
  booster_box_case: "Box case",
  etb: "Elite Trainer Box",
  booster_bundle: "Booster bundle",
  collection: "Collection",
  tin: "Tin",
  blister: "Blister",
  build_battle: "Build & Battle",
  booster_pack: "Booster pack",
  deck: "Deck",
  vault_bundle: "Vault / bundle",
  other: "Other",
}

/** The board's views; `?sort=` on /sealed picks one (anything else is the default, "spread"). */
export type SealedSort = "spread" | "below" | "change7" | "market" | "change30"
export const SEALED_SORT_KEYS: readonly SealedSort[] = ["spread", "below", "change7", "market", "change30"]

export type SealedPublicRow = {
  product_id: string
  game: string
  set: string
  name: string
  product_type: string
  image_url: string | null
  tcgplayer_url: string | null
  msrp_usd: number | null
  market_usd: number
  priced_on: string | null
  spread_pct: number | null
  change_7d_pct: number | null
  change_30d_pct: number | null
  /** The set's release date (TCGplayer group publish date); null when unknown. */
  released_on: string | null
  /** Not yet released: its "market" is a pre-order price, so it carries no vs-MSRP figure (spread_pct null). */
  preorder: boolean
  /** The MSRP is a store-wide standard price, not read for this product (isStandardMsrpSource). */
  msrp_standard?: boolean
}

/** A product type the game has on the board, with how many products (for the type chips). */
export type SealedTypeCount = { type: string; n: number }

/** A board search term: trimmed, at most 60 characters, null when empty. PURE. */
export function cleanSealedQuery(raw: unknown): string | null {
  if (typeof raw !== "string") return null
  const q = raw.replace(/\s+/g, " ").trim().slice(0, 60)
  return q.length ? q : null
}

/** The term as an ILIKE fragment: %, _ and \\ are literal (the function wraps it in %…%). PURE. */
export function escapeLike(q: string): string {
  return q.replace(/[\\%_]/g, (c) => `\\${c}`)
}

/**
 * One game's board. `view`, `type` and `total` are set when the rows were read for ONE view (the public page,
 * 2026-12-21): `total` is how many products that view holds, so the page can say "first N of M".
 */
export type SealedPublicBoard =
  | { ok: true; game: SealedGame; rows: SealedPublicRow[]; pricedOn: string | null; view?: SealedSort; type?: string | null; total?: number; types?: SealedTypeCount[]; query?: string | null }
  | { ok: false; game: SealedGame }

export function sealedNum(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null
  const n = typeof v === "number" ? v : Number(v)
  return Number.isFinite(n) ? n : null
}

/** One board row; null for a row with no market price (it cannot be shown as a price). */
/**
 * An MSRP is shown publicly only when its recorded source starts with "verified" (the 12-13 seeding
 * wrote "verified …", "UNVERIFIED …" and "SINGLE SOURCE …" notes). Decided 2026-12-20 under
 * Trevor's delegation: an assumed launch price must not drive a public "x% above MSRP".
 */
export function isVerifiedMsrpSource(source: unknown): boolean {
  return typeof source === "string" && /^verified\b/i.test(source.trim())
}

/**
 * The launch bar, per game (decided 2026-12-20 under Trevor's delegation): a verified MSRP on at least
 * SEALED_LAUNCH_MSRP_SHARE of the game's core products (booster boxes, ETBs, bundles) released in the
 * last SEALED_LAUNCH_WINDOW_DAYS — counted over the CATALOGUE, not over the rows a board happens to
 * show (a board drops cheap and unpriced products and keeps old ones). The board's one claim beyond
 * TCGplayer's own page is "vs MSRP", so a game is shown publicly only once that claim exists for it.
 */
export const SEALED_LAUNCH_MSRP_SHARE = 0.75
export const SEALED_LAUNCH_WINDOW_DAYS = 730
export const SEALED_CORE_TYPES = ["booster_box", "etb", "booster_bundle"] as const

export type SealedLaunchCoverage = { core: number; verified: number; share: number | null; meetsBar: boolean }
/** A catalogue row: a core product released inside the window (the reader filters type and date). */
export type SealedCatalogueRow = { game: string; product_type: string; msrp_usd: unknown; msrp_source: unknown }

/**
 * A product with NO US launch price at all — tagged in the catalogue as msrp_source "NO US MSRP …" (2026-12-21:
 * UK-only half booster boxes, Costco / Sam's Club bundles, bundle "displays" no distributor sells). It is left out
 * of the bar's denominator: the bar measures MSRPs we are missing, not ones that do not exist. It is never shown
 * with an MSRP either (the source does not start with "verified").
 */
export function hasNoUsMsrp(source: unknown): boolean {
  return typeof source === "string" && /^no us msrp\b/i.test(source.trim())
}

export function sealedLaunchCoverage(rows: readonly SealedCatalogueRow[]): SealedLaunchCoverage {
  const core = rows.filter((r) => (SEALED_CORE_TYPES as readonly string[]).includes(r.product_type) && !hasNoUsMsrp(r.msrp_source))
  const verified = core.filter((r) => isVerifiedMsrpSource(r.msrp_source) && (sealedNum(r.msrp_usd) ?? 0) > 0).length
  const share = core.length ? verified / core.length : null
  return { core: core.length, verified, share, meetsBar: share != null && share >= SEALED_LAUNCH_MSRP_SHARE }
}

/** Coverage for every game, in SEALED_GAMES order (a game with no rows has share null and is not ready). */
export function launchCoverageByGame(rows: readonly SealedCatalogueRow[]): Record<SealedGame, SealedLaunchCoverage> {
  const out = {} as Record<SealedGame, SealedLaunchCoverage>
  for (const g of SEALED_GAMES) out[g] = sealedLaunchCoverage(rows.filter((r) => r.game === g))
  return out
}

export type SealedRowMeta = { image_url: string | null; msrp_verified: boolean; released_on?: string | null; msrp_standard?: boolean }

/**
 * A launch price taken from a store-wide STANDARD price rather than read for this product (2026-12-21, Trevor's
 * OK: six Pokémon Center ETBs at the $59.99 every readable Pokémon Center ETB carries). Source "verified (pattern) …".
 * Shown, but labelled, so a reader can tell it from a per-product read. PURE.
 */
export function isStandardMsrpSource(source: unknown): boolean {
  return typeof source === "string" && /^verified\s*\(pattern\)/i.test(source.trim())
}

/** Today's date in PT (YYYY-MM-DD) — release dates are US calendar dates. */
export function todayPt(now: Date = new Date()): string {
  return now.toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" })
}

/**
 * One board row; null without a market price. A product missing from `meta` (its read failed) shows no MSRP — fail closed.
 * A product whose set releases after `today` is a PRE-ORDER (audit 2026-12-21: "Come In, World" read +82.5% vs MSRP
 * ten weeks before release): it keeps its price and MSRP but gets no vs-MSRP figure, so it never ranks as "above MSRP".
 */
export function shapeSealedRow(r: Record<string, unknown>, meta: Map<string, SealedRowMeta>, today: string = todayPt()): SealedPublicRow | null {
  const market = sealedNum(r.market_usd)
  const id = typeof r.product_id === "string" ? r.product_id : null
  if (market == null || market <= 0 || !id) return null
  const m = meta.get(id)
  const msrp = m?.msrp_verified ? sealedNum(r.msrp_usd) : null
  const released_on = typeof m?.released_on === "string" && /^\d{4}-\d{2}-\d{2}/.test(m.released_on) ? m.released_on.slice(0, 10) : null
  const preorder = released_on != null && released_on > today
  return {
    product_id: id,
    game: String(r.game ?? ""),
    set: String(r.group_name ?? ""),
    name: String(r.name ?? ""),
    product_type: String(r.product_type ?? "other"),
    image_url: m?.image_url ?? null,
    tcgplayer_url: typeof r.tcgplayer_url === "string" ? r.tcgplayer_url : null,
    msrp_usd: msrp != null && msrp > 0 ? msrp : null,
    market_usd: market,
    priced_on: typeof r.priced_on === "string" ? r.priced_on : null,
    spread_pct: msrp != null && msrp > 0 && !preorder ? sealedNum(r.spread_pct) : null,
    change_7d_pct: sealedNum(r.change_7d_pct),
    change_30d_pct: sealedNum(r.change_30d_pct),
    released_on,
    preorder,
    msrp_standard: msrp != null && msrp > 0 && m?.msrp_standard === true,
  }
}

/** A price this many days behind the board's newest is no longer shown (the feed stopped quoting it). */
export const SEALED_MAX_PRICE_LAG_DAYS = 3

/**
 * Drop rows whose price is more than SEALED_MAX_PRICE_LAG_DAYS older than the newest row's (audit 2026-12-21: rows up to
 * 11 days old were shown beside a footer reading "latest 2026-12-21"). A row with no date is dropped too. PURE.
 */
export function dropStalePrices(rows: SealedPublicRow[], maxLagDays = SEALED_MAX_PRICE_LAG_DAYS): { rows: SealedPublicRow[]; pricedOn: string | null } {
  const pricedOn = rows.reduce<string | null>((m, r) => (r.priced_on && (!m || r.priced_on > m) ? r.priced_on : m), null)
  if (!pricedOn) return { rows: [], pricedOn: null }
  const floor = new Date(`${pricedOn}T00:00:00Z`)
  floor.setUTCDate(floor.getUTCDate() - maxLagDays)
  const cut = floor.toISOString().slice(0, 10)
  return { rows: rows.filter((r) => r.priced_on != null && r.priced_on >= cut), pricedOn }
}

export type SealedTopRow = { game: SealedGame; row: SealedPublicRow }

/** The n products furthest above their launch price, across several games' boards (the /sealed share card). PURE. */
export function topAboveMsrp(boards: Array<{ game: SealedGame; rows: readonly SealedPublicRow[] }>, n = 3): SealedTopRow[] {
  const all: SealedTopRow[] = []
  for (const b of boards) for (const row of b.rows) if (row.spread_pct != null && row.spread_pct > 0) all.push({ game: b.game, row })
  return all.sort((a, b) => (b.row.spread_pct as number) - (a.row.spread_pct as number)).slice(0, n)
}

/**
 * Conflict-of-interest line for every /sealed page (Trevor, 2026-12-22, approving the 2026-12-13 plan's wording):
 * the LLC may hold sealed product, and the prices are computed the same way regardless. Keep the wording as approved.
 */
export const SEALED_DISCLOSURE =
  "Rip Packs City LLC sometimes buys and sells sealed product. Our prices and pack values are calculated the same way whether or not we hold a product."

