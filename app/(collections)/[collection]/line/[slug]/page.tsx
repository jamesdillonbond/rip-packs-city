// app/(collections)/[collection]/line/[slug]/page.tsx
//
// One Panini line across every league and season: all Prizm, all Select (2026-12-24). The layout gates existence.
// Data: the catalogue behind the browse bar (lib/panini/catalogue-read.ts); a failed read says it couldn't load.

import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { getCollectionByUrlSlug } from "@/lib/collection-slug"
import { getCollection } from "@/lib/collections"
import { decodeSlugOrNull } from "@/lib/entity-detail-gate"
import { collectionDisplayName, collectionOgUrl, entityUrl, NOT_FOUND_METADATA, OG_INHERITED, TWITTER_INHERITED } from "@/lib/seo"
import { fetchPaniniCatalogue } from "@/lib/panini/catalogue-read"
import { findPaniniLine, lineByLeague, paniniLines } from "@/lib/panini/lines"
import PaniniLineBody from "@/components/entity/PaniniLineBody"
import { PaniniPropertyUnavailable } from "@/components/entity/PaniniPropertyBody"

export const revalidate = 1800

type Props = { params: Promise<{ collection: string; slug: string }> }

async function lineParams(props: Props) {
  const { collection, slug: raw } = await props.params
  const coll = getCollectionByUrlSlug(collection)
  const enabled = !!(coll && getCollection(coll.urlSlug)?.productPages)
  return { collection, slug: enabled ? decodeSlugOrNull(raw) : null }
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { collection, slug } = await lineParams(props)
  if (slug === null) return NOT_FOUND_METADATA
  const read = await fetchPaniniCatalogue()
  if (!read) return { title: "Panini cards", robots: { index: false, follow: true } }
  const line = findPaniniLine(read.catalogue, slug)
  if (!line) return NOT_FOUND_METADATA
  const url = entityUrl(collection, "line", line.slug)
  const title = `Panini ${line.name} Digital Cards — Every Product by League`
  const description = `All ${line.products.length} digital Panini ${line.name} products RPC has seen${line.seasons ? `, ${line.seasons}` : ""}: ${line.editions.toLocaleString("en-US")} cards by league and season, with values and recent sales.`
  const image = collectionOgUrl(collection)
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { ...OG_INHERITED, title, description, url, images: [{ url: image, width: 1200, height: 630, alt: `Panini ${line.name} cards` }] },
    twitter: { ...TWITTER_INHERITED, title, description, images: [image] },
  }
}

export default async function PaniniLinePage(props: Props) {
  const { collection, slug } = await lineParams(props)
  if (slug === null) notFound()
  const read = await fetchPaniniCatalogue()
  if (!read) return <PaniniPropertyUnavailable collection={collection} />
  const line = findPaniniLine(read.catalogue, slug)
  if (!line) notFound()
  return (
    <div style={{ maxWidth: 1100, margin: "0 auto", padding: "16px 16px 48px" }}>
      <PaniniLineBody collection={collection} collectionLabel={collectionDisplayName(collection)} line={line} groups={lineByLeague(read.catalogue, line)} lines={paniniLines(read.catalogue)} />
    </div>
  )
}
