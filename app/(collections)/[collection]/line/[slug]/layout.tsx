// app/(collections)/[collection]/line/[slug]/layout.tsx
//
// Existence gate for /panini-blockchain/line/<slug> (2026-12-24), in the layout for the same reason as the league and
// product gates: it is awaited before the first flush, so an unknown line commits a real 404. Only a collection with
// the registry's `productPages` switch has the route. Fails OPEN: a failed read renders the page, which says so.

import { notFound, permanentRedirect } from "next/navigation"
import { getCollectionByUrlSlug } from "@/lib/collection-slug"
import { getCollection } from "@/lib/collections"
import { decodeSlugOrNull } from "@/lib/entity-detail-gate"
import { fetchPaniniCatalogue } from "@/lib/panini/catalogue-read"
import { findPaniniLine } from "@/lib/panini/lines"

export default async function LineSegmentLayout({ children, params }: { children: React.ReactNode; params: Promise<{ collection: string; slug: string }> }) {
  const { collection, slug: rawSlug } = await params
  const coll = getCollectionByUrlSlug(collection)
  if (!coll || !getCollection(coll.urlSlug)?.productPages) notFound()
  const slug = decodeSlugOrNull(rawSlug)
  if (slug === null) notFound()
  if (slug !== slug.toLowerCase()) permanentRedirect(`/${collection}/line/${encodeURIComponent(slug.toLowerCase())}`)
  const read = await fetchPaniniCatalogue()
  if (read && !findPaniniLine(read.catalogue, slug)) notFound()
  return <>{children}</>
}
