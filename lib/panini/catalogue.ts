// lib/panini/catalogue.ts
//
// The Panini CATALOGUE as one browsable structure (2026-12-24): every league / brand and every product under it,
// for the browse sheet on each Panini page, the products gallery and the "more like this" links on product and
// league pages. Pure and client-safe (no server imports); the read is lib/panini/catalogue-read.ts.
//
// Three levels, the way collectors shop: league or brand → product → line (Prizm, Select …) across seasons.
// ⛔ The word "property" is for URLs and code only — it never renders (Trevor 11-26).
// Counts are cards RPC has SEEN; sales are those ON RECORD. No FMV tier anywhere.

import { paniniBrandLine } from "@/lib/panini/brand-line"
import { paniniSetIdOf } from "@/lib/panini/scope"
import { paniniSportLabel } from "@/lib/panini/sport-label"

export interface CatalogueProduct {
  slug: string
  /** Panini's own name, e.g. "2024-25 Panini NFT Prizm Basketball". */
  name: string
  /** The same name without the season and the "Panini NFT" every product shares: "Prizm Basketball". */
  short: string
  season: string | null
  line: string | null
  /** League / brand slug; null = no rule places it (shown under "Other", never guessed). */
  league: string | null
  editions: number
  sets: number
  listed: number
  fmv: number | null
  sales30: number
  volume30: number | null
  /** Panini's relative art path of the product's highest-FMV card; null when it has none. */
  cover: string | null
  setIds: number[]
}

export interface CatalogueLeague {
  slug: string
  name: string
  heading: "leagues" | "entertainment"
  category: string
  products: number
  editions: number
  sales30: number
  volume30: number | null
  seasons: string | null
}

export interface PaniniCatalogue {
  leagues: CatalogueLeague[]
  products: CatalogueProduct[]
}

/** "2024-25" / "2021" from the front of a Panini product name; null when it carries none. */
export function paniniSeasonOf(name: string): string | null {
  return /^\d{4}(?:-\d{2})?(?=\s)/.exec(name.trim())?.[0] ?? null
}

/**
 * The name without what every product repeats. "2021 Panini Blockchain NBA Packs Entertainment" → "NBA Packs".
 * A name that would be left empty is returned whole.
 */
export function paniniShortName(name: string): string {
  const full = name.trim().replace(/\s+/g, " ")
  const short = full
    .replace(/^\d{4}(?:-\d{2})?\s+/, "")
    .replace(/^Panini\s+/i, "")
    .replace(/^(?:NFT|Blockchain)\s+/i, "")
    .replace(/\s+Entertainment$/i, "")
    .replace(/^-\s*/, "")
    .trim()
  return short || full
}

/** Orders seasons: 2024 < 2024-25 < 2025; no season sorts oldest. */
export function seasonRank(season: string | null): number {
  const m = /^(\d{4})(-\d{2})?$/.exec(season ?? "")
  return m ? Number(m[1]) + (m[2] ? 0.5 : 0) : 0
}

export type CatalogueSort = "newest" | "sales" | "cards" | "value" | "name"
export const CATALOGUE_SORTS: ReadonlyArray<{ key: CatalogueSort; label: string }> = [
  { key: "newest", label: "Newest season" },
  { key: "sales", label: "Most sales, 30 days" },
  { key: "value", label: "FMV total" },
  { key: "cards", label: "Most cards" },
  { key: "name", label: "Name" },
]

export function sortProducts(list: readonly CatalogueProduct[], sort: CatalogueSort): CatalogueProduct[] {
  const tie = (a: CatalogueProduct, b: CatalogueProduct) => b.editions - a.editions || a.name.localeCompare(b.name)
  const by: Record<CatalogueSort, (a: CatalogueProduct, b: CatalogueProduct) => number> = {
    newest: (a, b) => seasonRank(b.season) - seasonRank(a.season) || tie(a, b),
    sales: (a, b) => b.sales30 - a.sales30 || tie(a, b),
    cards: tie,
    // An unpriced product (null) goes last; it is never ranked as $0.
    value: (a, b) => (b.fmv ?? -1) - (a.fmv ?? -1) || tie(a, b),
    name: (a, b) => a.short.localeCompare(b.short) || seasonRank(b.season) - seasonRank(a.season),
  }
  return [...list].sort(by[sort])
}

/** Leagues in the order every Panini surface lists them: 30-day dollars on record, then the registry's order. */
export function sortLeagues<T extends { volume30: number | null; slug: string }>(leagues: readonly T[]): T[] {
  return leagues
    .map((l, i) => ({ l, i }))
    .sort((a, b) => (b.l.volume30 ?? 0) - (a.l.volume30 ?? 0) || a.i - b.i)
    .map(({ l }) => l)
}

export interface CatalogueFilter {
  q: string
  league: string
  line: string
  season: string
  sort: CatalogueSort
}
export const NO_FILTER: CatalogueFilter = { q: "", league: "", line: "", season: "", sort: "newest" }

const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
const words = (s: string) => fold(s).split(/[^a-z0-9-]+/).filter(Boolean)

/**
 * Every typed word must START a word of the product's name, line, league or sport ("nba prizm 2024" finds 2024-25).
 * Starts, not contains: "nba" inside "WNBA" is a different league.
 */
export function productMatches(p: CatalogueProduct, q: string, league?: CatalogueLeague | null): boolean {
  const need = words(q)
  if (need.length === 0) return true
  const hay = words(`${p.name} ${p.line ?? ""} ${league?.name ?? ""} ${league?.category ?? ""}`)
  return need.every((w) => hay.some((h) => h.startsWith(w)))
}

/** The same rule for a league / brand on its own ("nb" → NBA, never WNBA). */
export function leagueMatches(l: CatalogueLeague, q: string): boolean {
  const need = words(q)
  const hay = words(`${l.name} ${l.category}`)
  return need.length > 0 && need.every((w) => hay.some((h) => h.startsWith(w)))
}

export function filterProducts(cat: PaniniCatalogue, f: CatalogueFilter): CatalogueProduct[] {
  const leagueOf = new Map(cat.leagues.map((l) => [l.slug, l]))
  return sortProducts(
    cat.products.filter(
      (p) =>
        (!f.league || p.league === f.league) &&
        (!f.line || p.line === f.line) &&
        (!f.season || p.season === f.season) &&
        productMatches(p, f.q, p.league ? leagueOf.get(p.league) : null),
    ),
    f.sort,
  )
}

export function isFiltered(f: CatalogueFilter): boolean {
  return !!(f.q.trim() || f.league || f.line || f.season || f.sort !== "newest")
}

/** The gallery's filters as a query string (league travels as `property`, the scope every Panini tab reads). */
export function parseFilter(search: string): CatalogueFilter {
  const p = new URLSearchParams(search)
  const sort = p.get("sort")
  return {
    q: (p.get("q") ?? "").slice(0, 80),
    league: (p.get("property") ?? "").toLowerCase().slice(0, 40),
    line: (p.get("line") ?? "").slice(0, 40),
    season: (p.get("season") ?? "").slice(0, 10),
    sort: CATALOGUE_SORTS.some((s) => s.key === sort) ? (sort as CatalogueSort) : "newest",
  }
}
export function filterQuery(f: CatalogueFilter): string {
  const p = new URLSearchParams()
  if (f.league) p.set("property", f.league)
  if (f.line) p.set("line", f.line)
  if (f.season) p.set("season", f.season)
  if (f.sort !== "newest") p.set("sort", f.sort)
  if (f.q.trim()) p.set("q", f.q)
  const s = p.toString()
  return s ? `?${s}` : ""
}

/** Lines / seasons that exist among the products, for the pickers. */
export function lineOptions(products: readonly CatalogueProduct[]): { value: string; count: number }[] {
  const by = new Map<string, number>()
  for (const p of products) if (p.line) by.set(p.line, (by.get(p.line) ?? 0) + 1)
  return [...by].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count || a.value.localeCompare(b.value))
}
export function seasonOptions(products: readonly CatalogueProduct[]): { value: string; count: number }[] {
  const by = new Map<string, number>()
  for (const p of products) if (p.season) by.set(p.season, (by.get(p.season) ?? 0) + 1)
  return [...by].map(([value, count]) => ({ value, count })).sort((a, b) => seasonRank(b.value) - seasonRank(a.value))
}

/** What a product page links sideways to. */
export interface ProductNeighbours {
  /** The same line in the same league, every season, oldest first, this product included; [] when it stands alone. */
  seasons: CatalogueProduct[]
  /** The league's other products, newest first. */
  league: CatalogueProduct[]
  /** This product's line and how many products it has in every league; null when it is the only one. */
  line: { name: string; products: number } | null
}
export function productNeighbours(products: readonly CatalogueProduct[], slug: string): ProductNeighbours {
  const me = products.find((p) => p.slug === slug)
  const inLine = me?.line ? products.filter((p) => p.line === me.line).length : 0
  const line = me?.line && inLine >= 2 ? { name: me.line, products: inLine } : null
  if (!me || !me.league) return { seasons: [], league: [], line }
  const mates = products.filter((p) => p.league === me.league)
  const run = me.line ? mates.filter((p) => p.line === me.line && p.season) : []
  return {
    seasons: run.length >= 2 && me.season ? sortProducts(run, "newest").reverse() : [],
    league: sortProducts(mates.filter((p) => p.slug !== slug), "newest"),
    line,
  }
}

/** The tabs a league / brand opens already filtered to it (they read `?property=`). */
export const SCOPED_TABS: ReadonlyArray<{ tab: string; label: string }> = [
  { tab: "market", label: "Market" },
  { tab: "packs", label: "Packs" },
  { tab: "sets", label: "Sets" },
  { tab: "sniper", label: "Sniper" },
]
export function scopedTabHref(collection: string, tab: string, league: string): string {
  return `/${collection}/${tab}${league ? `?property=${encodeURIComponent(league)}` : ""}`
}

/** A product slug from an address, or "" when it is not one. Products run longer than league slugs. */
export function cleanProductSlug(raw: string | null | undefined): string {
  const s = String(raw ?? "").trim().toLowerCase()
  return /^[a-z0-9]+(-[a-z0-9]+)*$/.test(s) && s.length <= 120 ? s : ""
}
/** One product on a tab that lists many ("market", "sniper", "packs"). */
export function productTabHref(collection: string, tab: "market" | "sniper" | "packs", slug: string): string {
  return `/${collection}/${tab}?product=${encodeURIComponent(slug)}`
}

export interface CatalogueLocation {
  league: string | null
  product: string | null
}
/**
 * Where a Panini path sits in the catalogue: a product or league page names itself; a card key
 * ("packcard-2120_…") and a product-scoped set slug ("p2120-base-prizms-gold") carry the Panini set id.
 * Anything else (a player, a shared set name) spans products, so it is nowhere in particular.
 */
export function locateInCatalogue(pathname: string, search: string, cat: PaniniCatalogue | null): CatalogueLocation {
  const none: CatalogueLocation = { league: null, product: null }
  const [, , kind, rawSlug] = pathname.split("/")
  let slug = ""
  try {
    slug = decodeURIComponent(rawSlug ?? "").toLowerCase()
  } catch {
    return none
  }
  const at = (p: CatalogueProduct | undefined): CatalogueLocation => (p ? { league: p.league, product: p.slug } : none)
  if (!cat) return none
  if (kind === "product" && slug) return at(cat.products.find((p) => p.slug === slug))
  if (kind === "property" && slug) return cat.leagues.some((l) => l.slug === slug) ? { league: slug, product: null } : none
  const setId = kind === "edition" ? paniniSetIdOf(slug) : kind === "set" ? Number(/^p(\d+)-/.exec(slug)?.[1] ?? NaN) : null
  if (setId !== null && Number.isSafeInteger(setId)) return at(cat.products.find((p) => p.setIds.includes(setId)))
  if (!slug) {
    // The Market tab names a product by slug, the Sets tab by its Panini set id.
    const asked = cleanProductSlug(new URLSearchParams(search).get("product"))
    const product = asked ? cat.products.find((p) => p.slug === asked || p.setIds.some((id) => String(id) === asked)) : undefined
    if (product) return at(product)
    const scope = parseFilter(search).league
    if (scope && cat.leagues.some((l) => l.slug === scope)) return { league: scope, product: null }
  }
  return none
}

// ── Building and parsing ───────────────────────────────────────────────────────────────────────────────

export interface CatalogueRow {
  name: string
  slug: string
  sport?: string | null
  editions: number
  sets: number
  fmv_total_usd: number | null
  listed_editions: number
  sales_30d: number
  sales_30d_volume_usd?: number | null
  cover_path?: string | null
  product_set_ids?: number[]
}
export interface CatalogueBoard {
  properties: ReadonlyArray<{
    slug: string
    name: string
    heading: "leagues" | "entertainment"
    category: string
    products: number
    editions: number
    sales_30d: number
    sales_30d_volume_usd: number | null
    first_season: string | null
    last_season: string | null
  }>
  productProperty: Record<string, string>
}

/**
 * Joins the hourly product rollup to the league board. Without the board (its read failed) products group by
 * Panini's own sport label, as the index always has: `leagues` is then empty and `league` is null everywhere.
 */
export function buildCatalogue(rows: readonly CatalogueRow[], board: CatalogueBoard | null): PaniniCatalogue {
  const known = new Set(board?.properties.map((p) => p.slug) ?? [])
  const products = rows.map((r): CatalogueProduct => {
    const league = board?.productProperty[r.slug]
    return {
      slug: r.slug,
      name: r.name,
      short: paniniShortName(r.name),
      season: paniniSeasonOf(r.name),
      line: paniniBrandLine(r.name),
      league: league && known.has(league) ? league : null,
      editions: r.editions,
      sets: r.sets,
      listed: r.listed_editions,
      fmv: r.fmv_total_usd,
      sales30: r.sales_30d,
      volume30: r.sales_30d_volume_usd ?? null,
      cover: r.cover_path ?? null,
      setIds: r.product_set_ids ?? [],
    }
  })
  const used = new Set(products.map((p) => p.league))
  const leagues = sortLeagues(
    (board?.properties ?? [])
      .filter((p) => used.has(p.slug))
      .map((p): CatalogueLeague => ({
        slug: p.slug,
        name: p.name,
        heading: p.heading,
        category: p.category,
        products: products.filter((x) => x.league === p.slug).length,
        editions: p.editions,
        sales30: p.sales_30d,
        volume30: p.sales_30d_volume_usd,
        seasons:
          p.first_season && p.last_season && p.first_season !== p.last_season
            ? `${p.first_season} to ${p.last_season}`
            : p.last_season ?? p.first_season,
      })),
  )
  return { leagues, products }
}

/** Shelf title for a product no league places, by Panini's own sport. */
export function sportGroupTitle(sport: string | null | undefined): string {
  return sport ? paniniSportLabel(sport) : "Other"
}

/** Pure parse of /api/panini-catalogue; null = not the expected shape (a failed read, never an empty catalogue). */
export function toCatalogue(json: unknown): PaniniCatalogue | null {
  if (!json || typeof json !== "object" || Array.isArray(json)) return null
  const d = json as { leagues?: unknown; products?: unknown }
  if (!Array.isArray(d.leagues) || !Array.isArray(d.products) || d.products.length === 0) return null
  const okLeague = (l: unknown): l is CatalogueLeague =>
    !!l && typeof (l as CatalogueLeague).slug === "string" && typeof (l as CatalogueLeague).name === "string"
  const okProduct = (p: unknown): p is CatalogueProduct =>
    !!p && typeof (p as CatalogueProduct).slug === "string" && typeof (p as CatalogueProduct).name === "string" && Array.isArray((p as CatalogueProduct).setIds)
  if (!d.leagues.every(okLeague) || !d.products.every(okProduct)) return null
  return { leagues: d.leagues, products: d.products }
}
