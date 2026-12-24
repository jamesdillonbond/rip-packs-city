// app/(collections)/[collection]/product/[slug]/page.tsx
//
// Panini PRODUCT page — the counterpart of Top Shot's series page (parity pass 2026-10-25). The layout
// gates existence and the canonical slug; this page renders the product (PaniniProductBody) or, on a
// failed read, says it couldn't load. Data: lib/panini/product.ts (panini_product_rollup, hourly).

import { readPaniniProductSetCompletion } from "@/lib/insights/panini-set-completion-server"
import type { Metadata } from "next"
import { fetchPaniniPropertyBoard, paniniPropertyHref, subjectPlural } from "@/lib/panini/properties"
import { fetchPaniniCatalogue } from "@/lib/panini/catalogue-read"
import { productNeighbours } from "@/lib/panini/catalogue"
import { notFound } from "next/navigation"
import { getCollectionByUrlSlug } from "@/lib/collection-slug"
import { getCollection } from "@/lib/collections"
import { decodeSlugOrNull } from "@/lib/entity-detail-gate"
import { collectionDisplayName, collectionEntityJsonLd, entityUrl, NOT_FOUND_METADATA, OG_INHERITED, TWITTER_INHERITED, paniniProductOgUrl } from "@/lib/seo"
import { jsonLdScript } from "@/lib/seo/json-ld-script"
import { fetchPaniniProduct, readPaniniProductMarketCap, readPaniniProductTopPlayers } from "@/lib/panini/product"
import { fetchPaniniProductPacks } from "@/lib/panini/edition-extras"
import PaniniProductBody, { PaniniProductUnavailable } from "@/components/entity/PaniniProductBody"

export const revalidate = 1800

type Props = { params: Promise<{ collection: string; slug: string }> }

async function load(props: Props) {
  const { collection, slug: rawSlug } = await props.params
  const coll = getCollectionByUrlSlug(collection)
  const slug = decodeSlugOrNull(rawSlug)
  return { collection, coll, slug }
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { collection, coll, slug } = await load(props)
  if (!(coll && getCollection(coll.urlSlug)?.productPages) || slug === null) return NOT_FOUND_METADATA
  const res = await fetchPaniniProduct(slug)
  if (!res.ok) return { title: "Panini product", robots: { index: false, follow: true } }
  const p = res.product
  if (!p) return NOT_FOUND_METADATA
  const url = entityUrl(collection, "product", p.slug)
  const title = `${p.name} — Panini Card Values, Sets & Sales`
  const description = `${p.name}: ${p.editions.toLocaleString("en-US")} editions RPC has seen across ${p.sets.toLocaleString("en-US")} sets, with fair market values, live asks on Panini's marketplace, recent sales and packs.`
  return {
    title,
    description,
    alternates: { canonical: url },
    // 2026-10-26: a branded card like a series page's (/api/og/series), not the site default.
    openGraph: { ...OG_INHERITED, title, description, url, images: [{ url: paniniProductOgUrl(p.slug), width: 1200, height: 630, alt: p.name }] },
    twitter: { ...TWITTER_INHERITED, title, description, images: [paniniProductOgUrl(p.slug)] },
  }
}

export default async function PaniniProductPage(props: Props) {
  const { collection, coll, slug } = await load(props)
  if (!(coll && getCollection(coll.urlSlug)?.productPages) || slug === null) notFound()
  const res = await fetchPaniniProduct(slug)
  if (!res.ok) return <PaniniProductUnavailable collection={collection} />
  if (!res.product) notFound()
  const ids = res.product.product_set_ids.length ? res.product.product_set_ids : [res.product.product_set_id]
  const [packs, topPlayers, marketCap, properties, setCompletion, catalogue] = await Promise.all([
    fetchPaniniProductPacks(ids).catch(() => ({ packs: null, productName: null })),
    readPaniniProductTopPlayers(res.product.slug),
    readPaniniProductMarketCap(res.product.slug),
    fetchPaniniPropertyBoard(),
    // 2026-12-11 evening: "Set Completion" from panini_set_completers (bounded; null = failed, said so).
    readPaniniProductSetCompletion(res.product.name),
    // 2026-12-24: other seasons and the league's other products; a failed read only leaves those links out.
    fetchPaniniCatalogue(),
  ])
  // 2026-11-26: the league / brand breadcrumb step; a failed read or an unplaced product simply has none.
  const propertySlug = properties.ok ? properties.board.productProperty[res.product.slug] : undefined
  const propertyRow = properties.ok && propertySlug ? properties.board.properties.find((x) => x.slug === propertySlug) : undefined
  const property = propertyRow ? { name: propertyRow.name, href: paniniPropertyHref(collection, propertyRow.slug), subjects: subjectPlural(propertyRow.subject_word) } : null
  // CollectionPage + BreadcrumbList (+ ItemList of the top editions), the shape the
  // series pages publish (2026-11-06: the 68 product pages were the one indexable
  // entity route with no structured data). route_slug = external_id, as the body's
  // own tiles link (editionHref).
  const jsonLd = collectionEntityJsonLd({
    name: res.product.name,
    url: entityUrl(collection, "product", res.product.slug),
    collectionUrlSlug: collection,
    eds: res.product.top_editions.map((e) => ({ route_slug: e.external_id, player_name: e.player_name, thumbnail_url: e.thumbnail_url })),
    crumbName: res.product.name,
  })
  return (
    <div style={{ maxWidth: 1100, margin: "0 auto", padding: "16px 16px 48px" }}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(jsonLd) }} />
      <PaniniProductBody collection={collection} collectionLabel={collectionDisplayName(collection)} product={res.product} packs={packs} topPlayers={topPlayers} marketCap={marketCap} property={property} setCompletion={setCompletion} neighbours={catalogue ? productNeighbours(catalogue.catalogue.products, res.product.slug) : null} />
    </div>
  )
}
