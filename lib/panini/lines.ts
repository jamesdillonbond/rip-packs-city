// lib/panini/lines.ts — a Panini LINE across leagues (every Prizm, every Select), 2026-12-24. Pure sums over the
// catalogue the browse bar and gallery already read; no new query. Client-safe.
//
// A line has a page when it has two or more products: one product is its own page already. Counts are cards RPC has
// SEEN and sales ON RECORD, as everywhere on Panini; no FMV total (it would add up unpriced cards as nothing).

import { paniniBrandLine } from "@/lib/panini/brand-line"
import { seasonRank, sortLeagues, sortProducts, type CatalogueLeague, type CatalogueProduct, type PaniniCatalogue } from "@/lib/panini/catalogue"

export const LINE_MIN_PRODUCTS = 2

export function lineSlug(line: string): string {
  return line.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")
}
export const paniniLineHref = (collection: string, line: string): string => `/${collection}/line/${lineSlug(line)}`

export interface PaniniLine {
  slug: string
  name: string
  /** Newest season first. */
  products: CatalogueProduct[]
  editions: number
  sales30: number
  /** null when no product of the line carries a figure. */
  volume30: number | null
  /** "2021 to 2026"; one season alone; null when none is named. */
  seasons: string | null
}

/** Every line with a page, most products first. */
export function paniniLines(cat: PaniniCatalogue): PaniniLine[] {
  const by = new Map<string, CatalogueProduct[]>()
  for (const p of cat.products) if (p.line && lineSlug(p.line)) by.set(p.line, [...(by.get(p.line) ?? []), p])
  return [...by]
    .filter(([, ps]) => ps.length >= LINE_MIN_PRODUCTS)
    .map(([name, ps]) => {
      const seasons = [...new Set(ps.map((p) => p.season).filter((s): s is string => !!s))].sort((a, b) => seasonRank(a) - seasonRank(b))
      const volumes = ps.map((p) => p.volume30).filter((v): v is number => v !== null)
      return {
        slug: lineSlug(name), name, products: sortProducts(ps, "newest"),
        editions: ps.reduce((n, p) => n + p.editions, 0), sales30: ps.reduce((n, p) => n + p.sales30, 0),
        volume30: volumes.length ? volumes.reduce((n, v) => n + v, 0) : null,
        seasons: seasons.length > 1 ? `${seasons[0]} to ${seasons[seasons.length - 1]}` : seasons[0] ?? null,
      }
    })
    .sort((a, b) => b.products.length - a.products.length || a.name.localeCompare(b.name))
}

export const findPaniniLine = (cat: PaniniCatalogue, slug: string): PaniniLine | null => paniniLines(cat).find((l) => l.slug === slug) ?? null

/** The line's products under each league, busiest league first; a product with no league yet comes last, under null. */
export function lineByLeague(cat: PaniniCatalogue, line: PaniniLine): { league: CatalogueLeague | null; products: CatalogueProduct[] }[] {
  const groups = sortLeagues(cat.leagues)
    .map((league) => ({ league: league as CatalogueLeague | null, products: line.products.filter((p) => p.league === league.slug) }))
    .filter((g) => g.products.length > 0)
  const placed = new Set(groups.flatMap((g) => g.products.map((p) => p.slug)))
  const rest = line.products.filter((p) => !placed.has(p.slug))
  return rest.length ? [...groups, { league: null, products: rest }] : groups
}

/** The slugs of the lines with a page, from product rows alone (the sitemap's read): the page's own rule. */
export function paniniLineSlugsOf(rows: readonly { name?: unknown }[]): string[] {
  const by = new Map<string, number>()
  for (const r of rows) {
    const line = paniniBrandLine(typeof r.name === "string" ? r.name : null)
    if (line && lineSlug(line)) by.set(line, (by.get(line) ?? 0) + 1)
  }
  return [...by].filter(([, n]) => n >= LINE_MIN_PRODUCTS).map(([line]) => lineSlug(line)).sort()
}
