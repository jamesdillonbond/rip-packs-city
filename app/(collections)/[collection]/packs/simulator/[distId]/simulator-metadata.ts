// The pack simulator's own metadata. It lives in the simulator's directory, not in
// lib/seo.ts, because it builds this page's canonical URL and the rule is that only
// the pack detail page and the simulator itself ever build a /packs/simulator/ URL
// (__tests__/pack-clicks-open-the-detail-page-not-the-simulator.test.ts).

import type { Metadata } from "next"
import { getCollection } from "@/lib/collections"
import { OG_INHERITED, TWITTER_INHERITED } from "@/lib/seo"

// Same expression as lib/seo.ts, which does not export it.
const BASE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://www.rippackscity.com"

// One pack's "Simulate" tool: a client page that samples a drop's pool. It is a
// tool over a page that IS indexed (the pack page that links it), so it stays out
// of the index — `follow` kept, and a canonical naming ITSELF rather than the
// Packs tab, because noindex beside a canonical to another URL is a mixed signal.
export function packSimulatorMetadata(collectionId: string, distId: string): Metadata {
  const collection = getCollection(collectionId)
  const label = collection?.label ?? 'Flow'
  const title = `Pack Simulator — ${label}`
  const description = `Simulate opening a ${label} pack: draws from the drop's own pool, beside the pack's price, slots and expected value per slot.`
  const robots = { index: false, follow: true }
  if (!collection) return { title, description, robots, alternates: { canonical: null } }
  const canonical = `${BASE_URL}/${collection.id}/packs/simulator/${encodeURIComponent(distId)}`
  const ogImage = `${BASE_URL}/api/og/collection?id=${encodeURIComponent(collection.id)}`
  return {
    title,
    description,
    robots,
    alternates: { canonical },
    openGraph: {
      ...OG_INHERITED,
      title: `${title} | Rip Packs City`,
      description,
      url: canonical,
      images: [{ url: ogImage, width: 1200, height: 630, alt: label }],
    },
    twitter: { ...TWITTER_INHERITED, title, description, images: [ogImage] },
  }
}
