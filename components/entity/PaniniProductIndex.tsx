// components/entity/PaniniProductIndex.tsx
//
// The Panini products index (/panini-blockchain/product, 2026-10-25) — every product page. Grouped by league / brand
// under two headings, Leagues and Entertainment, since 2026-11-26 (lib/panini/properties.ts; ⛔ the word "property"
// never renders), each group an anchor the overview links to. 2026-12-24: card-art shelves with search, league, line,
// season and sort (components/panini/PaniniProductGallery.tsx) in place of sixteen text tables. Without the board (the
// read failed, or an older caller) it groups by Panini's sport exactly as before. Data: listPaniniProducts()
// (panini_product_rollup, newest run). Pure props for testing.
// Counts are editions RPC has SEEN (listing-gated); sales are ON RECORD and lag; no FMV tier anywhere.

import Link from "next/link"
import Breadcrumbs from "@/components/entity/Breadcrumbs"
import PaniniCoverageNote from "@/components/collection/PaniniCoverageNote"
import PaniniProductGallery, { type GalleryGroup } from "@/components/panini/PaniniProductGallery"
import { PaniniProductTile } from "@/components/panini/PaniniTiles"
import Shelf from "@/components/ui/Shelf"
import { buildCatalogue, sortProducts, sportGroupTitle, type CatalogueProduct, type PaniniCatalogue } from "@/lib/panini/catalogue"
import { paniniProductHref } from "@/lib/panini/product-url"
import { PANINI_PROPERTY_HEADINGS, type PaniniPropertyBoard } from "@/lib/panini/properties"
import type { PaniniNewestProduct } from "@/lib/panini/product"

export interface PaniniProductIndexRow {
  name: string
  slug: string
  sport: string | null
  editions: number
  sets: number
  fmv_total_usd: number | null
  listed_editions: number
  sales_30d: number
  /** Optional so callers that only list products need not carry them. */
  sales_30d_volume_usd?: number | null
  sales_30d_median_usd?: number | null
  /** The highest-FMV card's art path and the Panini set ids under the name (2026-12-24). */
  cover_path?: string | null
  product_set_ids?: number[]
}

export default function PaniniProductIndex({
  collection,
  collectionLabel,
  rows,
  board = null,
  newest,
}: {
  collection: string
  collectionLabel: string
  /** null = the read failed. */
  rows: PaniniProductIndexRow[] | null
  /** League / brand grouping (2026-11-26); null or absent = group by Panini's sport, as before. */
  board?: PaniniPropertyBoard | null
  /** "Newest products" (2026-12-11): undefined = not read (no card); null = the read failed; [] = none recent. */
  newest?: PaniniNewestProduct[] | null
}) {
  const catalogue = rows ? buildCatalogue(rows, board && board.properties.length > 0 ? board : null) : null
  const groups = catalogue ? galleryGroups(catalogue, rows ?? []) : []
  return (
    <div data-testid="panini-product-index">
      <Breadcrumbs items={[{ name: collectionLabel, href: `/${collection}/overview` }, { name: "Products" }]} />
      <h1 style={{ fontFamily: "var(--font-display)", fontWeight: 900, fontSize: "clamp(24px, 5vw, 36px)", letterSpacing: "0.03em", textTransform: "uppercase", color: "var(--rpc-text-primary)", margin: "8px 0 6px" }}>
        Panini Products
      </h1>
      <div className="rpc-mono" style={{ fontSize: 12, color: "var(--rpc-text-secondary)", marginBottom: 12 }}>
        Every Panini product RPC has seen a card from — its sets, values, sales and packs.
      </div>
      {catalogue === null ? (
        <div data-testid="panini-product-index-failed" className="rpc-mono" style={{ marginTop: 16, padding: "12px 14px", border: "1px dashed var(--rpc-border)", borderRadius: 6, color: "var(--rpc-text-muted)", fontSize: 11 }}>
          Products couldn&apos;t be loaded — refresh to try again.
        </div>
      ) : catalogue.products.length === 0 ? (
        <div data-testid="panini-product-index-empty" className="rpc-mono" style={{ marginTop: 16, fontSize: 11, color: "var(--rpc-text-muted)" }}>
          No product has been counted yet — the list refreshes hourly.
        </div>
      ) : (
        <PaniniProductGallery collection={collection} catalogue={catalogue} groups={groups}>
          {newest !== undefined ? <NewestProducts collection={collection} newest={newest} catalogue={catalogue} /> : null}
        </PaniniProductGallery>
      )}
      <div className="rpc-mono" style={{ margin: "18px 0 10px", fontSize: 11, color: "var(--rpc-text-muted)" }}>
        The picture on each product is its highest-FMV card. Sales are those on record; Panini sales reach RPC hours to days after they happen.
      </div>
      <PaniniCoverageNote coverage={null} />
    </div>
  )
}

/**
 * The shelves: leagues, then entertainment brands, each in the order every Panini surface lists them, newest season
 * first inside. A product no rule places goes under "Other", never a guessed league. Without the league board the
 * products group by Panini's own sport, biggest first, as they did before 11-26.
 */
export function galleryGroups(catalogue: PaniniCatalogue, rows: readonly PaniniProductIndexRow[]): GalleryGroup[] {
  const inOrder = (list: CatalogueProduct[]) => sortProducts(list, "newest")
  if (catalogue.leagues.length > 0) {
    const out: GalleryGroup[] = []
    for (const h of PANINI_PROPERTY_HEADINGS) {
      for (const l of catalogue.leagues.filter((x) => x.heading === h.key)) {
        out.push({ key: l.slug, id: l.slug, title: l.name, note: l.seasons, heading: h.label, products: inOrder(catalogue.products.filter((p) => p.league === l.slug)) })
      }
    }
    const other = catalogue.products.filter((p) => !p.league)
    if (other.length > 0) out.push({ key: "other", title: "Other", note: null, heading: null, products: inOrder(other) })
    return out
  }
  const sportOf = new Map(rows.map((r) => [r.slug, r.sport]))
  const bySport = new Map<string, CatalogueProduct[]>()
  for (const p of catalogue.products) {
    const title = sportGroupTitle(sportOf.get(p.slug))
    bySport.set(title, [...(bySport.get(title) ?? []), p])
  }
  const cards = (list: readonly CatalogueProduct[]) => list.reduce((n, p) => n + p.editions, 0)
  return [...bySport]
    .map(([title, list]) => ({ key: title, title, note: null, heading: null, products: inOrder(list) }))
    .sort((a, b) => cards(b.products) - cards(a.products))
}

/** "May 4, 2026" in PT. */
function ptDate(iso: string): string {
  const d = new Date(iso)
  return Number.isFinite(d.getTime())
    ? d.toLocaleDateString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", year: "numeric" })
    : "—"
}

function NewestProducts({ collection, newest, catalogue }: { collection: string; newest: PaniniNewestProduct[] | null; catalogue: PaniniCatalogue }) {
  const bySlug = new Map(catalogue.products.map((p) => [p.slug, p]))
  const leagueName = new Map(catalogue.leagues.map((l) => [l.slug, l.name]))
  return (
    <section data-testid="panini-newest-products" style={{ marginTop: 18 }}>
      <h2 style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 18, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--rpc-text-primary)", margin: "0 0 10px" }}>
        Newest products
      </h2>
      {newest === null ? (
        <div className="rpc-mono" style={{ fontSize: 11, color: "var(--rpc-text-muted)" }}>Newest products couldn&apos;t be loaded — the full list is below.</div>
      ) : newest.length === 0 ? (
        <div className="rpc-mono" style={{ fontSize: 11, color: "var(--rpc-text-muted)" }}>No product&apos;s first sale on record falls in the last four months.</div>
      ) : (
        <Shelf label="Newest products">
          {newest.map((n) => {
            const p = bySlug.get(n.slug)
            const note = `first sale ${ptDate(n.first_sale_at)}`
            // A product the daily first-sale table has and this hour's rollup does not: linked by name, no figures.
            return p ? (
              <PaniniProductTile key={n.slug} collection={collection} product={p} league={p.league ? leagueName.get(p.league) : null} note={note} dense />
            ) : (
              <Link key={n.slug} href={paniniProductHref(collection, n.slug)} prefetch={false} className="rpc-card rpc-ptile">
                <span className="rpc-ptile-title">{n.name}</span>
                <span className="rpc-mono rpc-ptile-meta">{note}</span>
              </Link>
            )
          })}
        </Shelf>
      )}
    </section>
  )
}
